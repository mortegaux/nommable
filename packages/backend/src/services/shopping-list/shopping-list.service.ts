import { Repository, In } from 'typeorm';
import { AppDataSource } from '../../db/data-source';
import { ShoppingList, ShoppingListItem, MealPlan, Recipe } from '../../db/entities';
import {
  ShoppingListCreateDto,
  ShoppingListItemCreateDto,
  ShoppingListUpdateDto,
  ShoppingListSearchQuery,
  PaginatedResponse,
  PAGINATION_DEFAULTS,
  ShoppingItemSource,
} from '@nommable/shared';
import { AppError } from '../../api/middleware';
import { SystemSettingsService } from '../settings/system-settings.service';
import { ingredientNormalizationService } from '../pantry/ingredient-normalization.service';

export class ShoppingListService {
  private shoppingListRepo: Repository<ShoppingList>;
  private shoppingListItemRepo: Repository<ShoppingListItem>;
  private mealPlanRepo: Repository<MealPlan>;
  private recipeRepo: Repository<Recipe>;

  constructor() {
    this.shoppingListRepo = AppDataSource.getRepository(ShoppingList);
    this.shoppingListItemRepo = AppDataSource.getRepository(ShoppingListItem);
    this.mealPlanRepo = AppDataSource.getRepository(MealPlan);
    this.recipeRepo = AppDataSource.getRepository(Recipe);
  }

  /**
   * Resolve recipe titles for provenance (issue #22). Single batch query so
   * merging many items does not cause N+1 lookups. Unknown recipe ids are
   * simply omitted from the map.
   */
  private async resolveRecipeNames(
    recipeIds: (string | undefined)[]
  ): Promise<Map<string, string>> {
    const unique = [...new Set(recipeIds.filter((id): id is string => Boolean(id)))];
    const map = new Map<string, string>();
    if (!unique.length) return map;
    const recipes = await this.recipeRepo.find({
      where: unique.map((id) => ({ id })),
      select: ['id', 'title'],
    });
    for (const recipe of recipes) map.set(recipe.id, recipe.title);
    return map;
  }

  /**
   * Record that an item came from a recipe, deduplicating by recipeId so the
   * same recipe contributing two ingredients is only listed once.
   */
  private pushSource(
    item: { sources?: ShoppingItemSource[] },
    recipeId: string | undefined,
    recipeName: string | undefined
  ): void {
    if (!recipeId) return;
    if (!item.sources) item.sources = [];
    if (!item.sources.some((s) => s.recipeId === recipeId)) {
      item.sources.push({ recipeId, name: recipeName });
    }
  }

  async create(userId: string, dto: ShoppingListCreateDto): Promise<ShoppingList> {
    const shoppingList = this.shoppingListRepo.create({
      userId,
      name: dto.name,
      mealPlanId: dto.mealPlanId,
    });

    await this.shoppingListRepo.save(shoppingList);

    if (dto.items?.length) {
      const recipeNames = await this.resolveRecipeNames(dto.items.map((i) => i.recipeId));
      const finalItems: ShoppingListItem[] = [];
      
      for (const itemDto of dto.items) {
        const normalizedName = ingredientNormalizationService.normalizeName(itemDto.name);
        const normalizedUnit = ingredientNormalizationService.normalizeUnit(itemDto.unit || 'piece');

        const existingItem = finalItems.find(i => 
          ingredientNormalizationService.normalizeName(i.name) === normalizedName
        );

        if (existingItem) {
          const mergedQty = ingredientNormalizationService.calculateMergedQuantity(
            existingItem.quantity ?? 1,
            existingItem.unit || 'piece',
            itemDto.quantity ?? 1,
            itemDto.unit || 'piece'
          );

          if (mergedQty !== null) {
            existingItem.quantity = mergedQty;
            this.pushSource(existingItem, itemDto.recipeId, recipeNames.get(itemDto.recipeId ?? ''));
            continue;
          }
        }

        const newItem = this.shoppingListItemRepo.create({
          shoppingListId: shoppingList.id,
          name: itemDto.name,
          quantity: itemDto.quantity ?? 1,
          unit: itemDto.unit || 'piece',
          category: itemDto.category,
          checked: itemDto.checked || false,
          notes: itemDto.notes,
          recipeId: itemDto.recipeId,
          order: itemDto.order,
          sources: [],
        });
        this.pushSource(newItem, itemDto.recipeId, recipeNames.get(itemDto.recipeId ?? ''));
        finalItems.push(newItem);
      }
      await this.shoppingListItemRepo.save(finalItems);
    }

    return this.findById(shoppingList.id, userId);
  }

  async createFromMealPlan(userId: string, mealPlanId: string): Promise<ShoppingList> {
    const sharedMealPlans = await SystemSettingsService.isSharedMealPlansEnabled();
    const mealPlan = await this.mealPlanRepo.findOne({
      where: sharedMealPlans ? { id: mealPlanId } : { id: mealPlanId, userId },
      relations: ['meals', 'meals.recipe', 'meals.recipe.ingredients'],
    });

    if (!mealPlan) {
      throw new AppError(404, 'Meal plan not found');
    }

    const shoppingList = this.shoppingListRepo.create({
      userId,
      name: `Shopping List for ${mealPlan.name}`,
      mealPlanId,
    });

    await this.shoppingListRepo.save(shoppingList);

    const ingredientMap = new Map<string, { quantity: number; unit: string; sources: ShoppingItemSource[] }>();

    for (const meal of mealPlan.meals) {
      if (!meal.recipe?.ingredients) continue;

      const servingMultiplier = meal.servings / (meal.recipe.servings || 1);

      for (const ing of meal.recipe.ingredients) {
        const normalizedName = ingredientNormalizationService.normalizeName(ing.name);
        const normalizedUnit = ingredientNormalizationService.normalizeUnit(ing.unit || 'piece');
        const key = `${normalizedName}-${normalizedUnit}`;

        const existing = ingredientMap.get(key);

        if (existing) {
          existing.quantity += ((ing.quantity || 0) * servingMultiplier);
          this.pushSource(existing, meal.recipe.id, meal.recipe.title);
        } else {
          const entry = {
            quantity: (ing.quantity || 0) * servingMultiplier,
            unit: normalizedUnit,
            sources: [] as ShoppingItemSource[],
          };
          this.pushSource(entry, meal.recipe.id, meal.recipe.title);
          ingredientMap.set(key, entry);
        }
      }
    }

    const items: ShoppingListItem[] = [];
    let order = 0;

    for (const [key, data] of ingredientMap.entries()) {
      const name = key.split('-')[0];
      items.push(
        this.shoppingListItemRepo.create({
          shoppingListId: shoppingList.id,
          name,
          quantity: Math.round(data.quantity * 100) / 100,
          unit: data.unit,
          checked: false,
          recipeId: data.sources[0]?.recipeId,
          sources: data.sources,
          order: order++,
        })
      );
    }

    if (items.length) {
      await this.shoppingListItemRepo.save(items);
    }

    return this.findById(shoppingList.id, userId);
  }

  async findAll(
    userId: string,
    query: ShoppingListSearchQuery = {}
  ): Promise<PaginatedResponse<ShoppingList>> {
    const page = Math.max(1, query.page ?? PAGINATION_DEFAULTS.page);
    const pageSize = Math.min(
      query.pageSize ?? PAGINATION_DEFAULTS.pageSize,
      PAGINATION_DEFAULTS.maxPageSize
    );
    const skip = (page - 1) * pageSize;
    const sharedShoppingLists = await SystemSettingsService.isSharedShoppingListsEnabled();

    const qb = this.shoppingListRepo
      .createQueryBuilder('shoppingList')
      .select('shoppingList.id')
      .orderBy('shoppingList.createdAt', 'DESC');

    if (!sharedShoppingLists) {
      qb.where('shoppingList.userId = :userId', { userId });
    }

    if (query.query) {
      qb.andWhere('LOWER(shoppingList.name) LIKE LOWER(:search)', { search: `%${query.query}%` });
    }

    const [idResults, total] = await qb.skip(skip).take(pageSize).getManyAndCount();
    const ids = idResults.map((sl) => sl.id);

    if (ids.length === 0) {
      return { data: [], total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }

    const data = await this.shoppingListRepo.find({
      where: { id: In(ids) },
      relations: ['items', 'mealPlan'],
      order: { createdAt: 'DESC' },
    });

    return {
      data,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async findById(id: string, userId: string): Promise<ShoppingList> {
    const sharedShoppingLists = await SystemSettingsService.isSharedShoppingListsEnabled();
    const shoppingList = await this.shoppingListRepo.findOne({
      where: sharedShoppingLists ? { id } : { id, userId },
      relations: ['items', 'mealPlan'],
      order: { items: { order: 'ASC' } },
    });

    if (!shoppingList) {
      throw new AppError(404, 'Shopping list not found');
    }

    return shoppingList;
  }

  async update(id: string, userId: string, dto: ShoppingListUpdateDto): Promise<ShoppingList> {
    const shoppingList = await this.findById(id, userId);

    if (dto.name !== undefined) shoppingList.name = dto.name;
    if (dto.mealPlanId !== undefined) shoppingList.mealPlanId = dto.mealPlanId;

    await this.shoppingListRepo.save(shoppingList);

    if (dto.items !== undefined) {
      await this.shoppingListItemRepo.delete({ shoppingListId: id });

      if (dto.items.length) {
        const recipeNames = await this.resolveRecipeNames(dto.items.map((i) => i.recipeId));
        const finalItems: ShoppingListItem[] = [];
        for (const itemDto of dto.items) {
          const normalizedName = ingredientNormalizationService.normalizeName(itemDto.name);
          const normalizedUnit = ingredientNormalizationService.normalizeUnit(itemDto.unit || 'piece');

          const existingItem = finalItems.find(i => 
            ingredientNormalizationService.normalizeName(i.name) === normalizedName
          );

          if (existingItem) {
            const mergedQty = ingredientNormalizationService.calculateMergedQuantity(
              existingItem.quantity ?? 1,
              existingItem.unit || 'piece',
              itemDto.quantity ?? 1,
              itemDto.unit || 'piece'
            );

            if (mergedQty !== null) {
              existingItem.quantity = mergedQty;
              this.pushSource(existingItem, itemDto.recipeId, recipeNames.get(itemDto.recipeId ?? ''));
              continue;
            }
          }

          const newItem = this.shoppingListItemRepo.create({
            shoppingListId: id,
            name: itemDto.name,
            quantity: itemDto.quantity ?? 1,
            unit: itemDto.unit || 'piece',
            category: itemDto.category,
            checked: itemDto.checked || false,
            notes: itemDto.notes,
            recipeId: itemDto.recipeId,
            order: itemDto.order,
            sources: [],
          });
          this.pushSource(newItem, itemDto.recipeId, recipeNames.get(itemDto.recipeId ?? ''));
          finalItems.push(newItem);
        }
        await this.shoppingListItemRepo.save(finalItems);
      }
    }

    return this.findById(id, userId);
  }

  async delete(id: string, userId: string): Promise<void> {
    const shoppingList = await this.findById(id, userId);
    await this.shoppingListRepo.remove(shoppingList);
  }

  async toggleItem(listId: string, userId: string, itemId: string): Promise<ShoppingList> {
    await this.findById(listId, userId);

    const item = await this.shoppingListItemRepo.findOne({
      where: { id: itemId, shoppingListId: listId },
    });

    if (!item) {
      throw new AppError(404, 'Item not found');
    }

    item.checked = !item.checked;
    await this.shoppingListItemRepo.save(item);

    return this.findById(listId, userId);
  }

  /**
   * Append a single item to an existing list (#82 dashboard one-tap actions).
   * Uses the same normalization/merge rules as create(): an item with the same
   * normalized name merges its quantity when units are compatible, otherwise
   * it is appended as a separate line. Deliberately not a PUT-replace: that
   * would race with concurrent edits from the shopping list page.
   */
  async addItem(
    listId: string,
    userId: string,
    itemDto: ShoppingListItemCreateDto
  ): Promise<ShoppingList> {
    const shoppingList = await this.findById(listId, userId);

    const existingItems = await this.shoppingListItemRepo.find({
      where: { shoppingListId: listId },
      order: { order: 'ASC' },
    });

    const normalizedName = ingredientNormalizationService.normalizeName(itemDto.name);
    const recipeName = (await this.resolveRecipeNames([itemDto.recipeId])).get(itemDto.recipeId ?? '');

    const mergeTarget = existingItems.find(
      (i) =>
        !i.checked &&
        ingredientNormalizationService.normalizeName(i.name) === normalizedName
    );

    if (mergeTarget) {
      const mergedQty = ingredientNormalizationService.calculateMergedQuantity(
        mergeTarget.quantity ?? 1,
        mergeTarget.unit || 'piece',
        itemDto.quantity ?? 1,
        itemDto.unit || 'piece'
      );
      if (mergedQty !== null) {
        mergeTarget.quantity = mergedQty;
        this.pushSource(mergeTarget, itemDto.recipeId, recipeName);
        await this.shoppingListItemRepo.save(mergeTarget);
        return this.findById(listId, userId);
      }
    }

    const maxOrder = existingItems.reduce((max, i) => Math.max(max, i.order), -1);

    const newItem = this.shoppingListItemRepo.create({
      shoppingListId: listId,
      name: itemDto.name,
      quantity: itemDto.quantity ?? 1,
      unit: itemDto.unit || 'piece',
      category: itemDto.category,
      checked: false,
      notes: itemDto.notes,
      recipeId: itemDto.recipeId,
      order: maxOrder + 1,
      sources: [],
    });
    this.pushSource(newItem, itemDto.recipeId, recipeName);
    await this.shoppingListItemRepo.save(newItem);

    return this.findById(listId, userId);
  }
}
