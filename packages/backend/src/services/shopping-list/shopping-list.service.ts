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
  ShoppingPantryMode,
  MissingIngredient,
} from '@nommable/shared';
import { AppError } from '../../api/middleware';
import { SystemSettingsService } from '../settings/system-settings.service';
import { ingredientNormalizationService } from '../pantry/ingredient-normalization.service';
import { pantryCoverageService, PantryIndex } from './pantry-coverage.service';
import { categorizeAisle } from './aisle-categorizer';

/** One aggregated ingredient line from a meal plan (issue #22 canonical path). */
interface AggregatedIngredient {
  /** Display name — the original ingredient text of the first occurrence. */
  name: string;
  normalizedName: string;
  quantity: number;
  unit: string;
  category?: string;
  sources: ShoppingItemSource[];
}

/** An aggregated line after pantry evaluation. */
interface CoveredIngredient extends AggregatedIngredient {
  inPantry: boolean;
  /** On-hand amount in this line's unit when the pantry has a match (0 = none). */
  coveredBy: number;
  /** Amount still needed after pantry subtraction, in this line's unit. */
  remaining: number;
}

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

  /**
   * Canonical meal-plan → shopping-list aggregation (issue #22).
   *
   * Scales every ingredient by the meal's serving count relative to the
   * recipe's yield, merges duplicates by normalized ingredient name with
   * unit-safe conversion (500 g + 0.5 kg → one 1 kg line; 1 cup + 240 ml →
   * one 2 cup line), and keeps recipe provenance on every line. Ingredients
   * whose units are incompatible (a cup of flour vs grams of flour) stay as
   * separate lines rather than being wrongly summed.
   */
  private aggregateMealPlanIngredients(mealPlan: MealPlan): AggregatedIngredient[] {
    // Group lines by normalized name; within a group, lines with compatible
    // base units merge, incompatible ones (volume vs mass) stay separate.
    const groups = new Map<string, AggregatedIngredient[]>();

    for (const meal of mealPlan.meals) {
      if (!meal.recipe?.ingredients) continue;
      const multiplier = (meal.servings || 1) / (meal.recipe.servings || 1);

      for (const ing of meal.recipe.ingredients) {
        const normalizedName = ingredientNormalizationService.normalizeName(ing.name);
        if (!normalizedName) continue;
        const scaledQuantity = (ing.quantity ?? 0) * multiplier;
        const unit = ingredientNormalizationService.normalizeUnit(ing.unit || 'piece');

        const group = groups.get(normalizedName) ?? [];
        let line = group.find((l) =>
          ingredientNormalizationService.calculateMergedQuantity(
            l.quantity,
            l.unit,
            scaledQuantity,
            unit
          ) !== null
        );

        if (line) {
          line.quantity = ingredientNormalizationService.calculateMergedQuantity(
            line.quantity,
            line.unit,
            scaledQuantity,
            unit
          )!;
        } else {
          line = {
            name: ing.name,
            normalizedName,
            quantity: scaledQuantity,
            unit,
            category: categorizeAisle(ing.name),
            sources: [],
          };
          group.push(line);
          groups.set(normalizedName, group);
        }
        this.pushSource(line, meal.recipe.id, meal.recipe.title);
      }
    }

    return [...groups.values()].flat();
  }

  /**
   * Evaluate pantry coverage for aggregated lines (issue #22). Matching is
   * quantity-aware and unit-safe via PantryCoverageService — a pantry "bar"
   * no longer marks "barbecue sauce" as covered.
   */
  private async evaluatePantryCoverage(
    userId: string,
    lines: AggregatedIngredient[]
  ): Promise<CoveredIngredient[]> {
    if (!lines.length) return [];
    const index: PantryIndex = await pantryCoverageService.buildIndex(userId);
    return lines.map((line) => {
      const coverage = pantryCoverageService.evaluate(index, line.name, line.quantity, line.unit);
      return {
        ...line,
        inPantry: coverage.covered,
        coveredBy: coverage.onHand,
        remaining: coverage.remaining,
      };
    });
  }

  /**
   * Apply the pantry mode to evaluated lines (issue #22, decision 3):
   * - `mark`: every line stays, covered lines keep full quantity and carry
   *   the `inPantry` flag.
   * - `exclude`: fully covered lines are dropped; partially covered lines
   *   are reduced to the amount still needed.
   */
  private applyPantryMode(
    lines: CoveredIngredient[],
    mode: ShoppingPantryMode
  ): (CoveredIngredient & { quantity: number })[] {
    if (mode === 'mark') return lines;
    return lines
      .filter((line) => !line.inPantry)
      .map((line) => ({
        ...line,
        inPantry: false,
        // Partially covered lines buy only the remainder; uncovered lines
        // keep their full quantity (remaining === quantity when on-hand is 0).
        quantity: line.remaining,
      }));
  }

  private async loadMealPlanForGeneration(userId: string, mealPlanId: string): Promise<MealPlan> {
    const sharedMealPlans = await SystemSettingsService.isSharedMealPlansEnabled();
    const mealPlan = await this.mealPlanRepo.findOne({
      where: sharedMealPlans ? { id: mealPlanId } : { id: mealPlanId, userId },
      relations: ['meals', 'meals.recipe', 'meals.recipe.ingredients'],
      order: { meals: { date: 'ASC' } },
    });
    if (!mealPlan) {
      throw new AppError(404, 'Meal plan not found');
    }
    return mealPlan;
  }

  private static parsePantryMode(value: unknown): ShoppingPantryMode {
    if (value === undefined || value === null || value === '') return 'mark';
    if (value === 'mark' || value === 'exclude') return value;
    throw new AppError(400, "pantryMode must be 'mark' or 'exclude'");
  }

  /**
   * Create a shopping list from a meal plan. This is the canonical
   * generation path (issue #22, decision 1): serving-scaled, unit-safe
   * merging, recipe provenance, and pantry mark/exclude handling.
   */
  async createFromMealPlan(
    userId: string,
    mealPlanId: string,
    options: { pantryMode?: unknown; name?: string } = {}
  ): Promise<ShoppingList> {
    const pantryMode = ShoppingListService.parsePantryMode(options.pantryMode);
    const mealPlan = await this.loadMealPlanForGeneration(userId, mealPlanId);
    const lines = await this.evaluatePantryCoverage(
      userId,
      this.aggregateMealPlanIngredients(mealPlan)
    );
    const finalLines = this.applyPantryMode(lines, pantryMode);

    const shoppingList = this.shoppingListRepo.create({
      userId,
      name: options.name || `Shopping List for ${mealPlan.name}`,
      mealPlanId,
    });
    await this.shoppingListRepo.save(shoppingList);

    const items: ShoppingListItem[] = finalLines.map((line, index) =>
      this.shoppingListItemRepo.create({
        shoppingListId: shoppingList.id,
        name: line.name,
        quantity: Math.round(line.quantity * 100) / 100,
        unit: line.unit,
        category: line.category,
        checked: false,
        recipeId: line.sources[0]?.recipeId,
        sources: line.sources,
        inPantry: line.inPantry,
        order: index,
      })
    );

    if (items.length) {
      await this.shoppingListItemRepo.save(items);
    }

    return this.findById(shoppingList.id, userId);
  }

  /**
   * Missing-ingredients preview for the meal-plan modal (issue #22).
   * Returns EVERY aggregated ingredient line with pantry flags — the modal
   * shows which items the pantry already covers and lets the user pick the
   * pantry mode before adding. `count` is the number of lines that still
   * need to be bought. The response envelope matches the pre-#22 route:
   * `{ missingIngredients, count }`.
   */
  async getMissingIngredients(
    userId: string,
    mealPlanId: string
  ): Promise<{ missingIngredients: MissingIngredient[]; count: number }> {
    const mealPlan = await this.loadMealPlanForGeneration(userId, mealPlanId);
    const lines = await this.evaluatePantryCoverage(
      userId,
      this.aggregateMealPlanIngredients(mealPlan)
    );

    const missingIngredients: MissingIngredient[] = lines.map((line) => ({
      name: line.name,
      quantity: line.quantity > 0 ? Math.round(line.quantity * 100) / 100 : undefined,
      unit: line.unit,
      recipeTitle: line.sources[0]?.name ?? '',
      recipeId: line.sources[0]?.recipeId ?? '',
      inPantry: line.inPantry,
      coveredBy: line.coveredBy > 0 ? line.coveredBy : undefined,
      category: line.category,
    }));

    return {
      missingIngredients,
      count: missingIngredients.filter((m) => !m.inPantry).length,
    };
  }

  /**
   * Add meal-plan ingredients to a shopping list (issue #22, decision 1 —
   * replaces ShoppingListIntegrationService). Uses the canonical generation
   * path, then merges each line into the target list: an existing unchecked
   * item with the same normalized name and compatible units absorbs the
   * quantity; otherwise a new line is appended.
   *
   * Target list: `shoppingListId` when provided (ownership-checked), else
   * find-or-create the user's "Meal Plan Ingredients" list.
   */
  async addMissingIngredientsToList(
    userId: string,
    mealPlanId: string,
    options: { shoppingListId?: string; pantryMode?: unknown } = {}
  ): Promise<{ shoppingList: ShoppingList; addedCount: number }> {
    const pantryMode = ShoppingListService.parsePantryMode(options.pantryMode);
    const mealPlan = await this.loadMealPlanForGeneration(userId, mealPlanId);
    const lines = await this.evaluatePantryCoverage(
      userId,
      this.aggregateMealPlanIngredients(mealPlan)
    );
    const finalLines = this.applyPantryMode(lines, pantryMode);

    let shoppingList: ShoppingList;
    if (options.shoppingListId) {
      shoppingList = await this.findById(options.shoppingListId, userId);
    } else {
      let existing = await this.shoppingListRepo.findOne({
        where: { name: 'Meal Plan Ingredients', userId },
      });
      if (!existing) {
        existing = this.shoppingListRepo.create({ userId, name: 'Meal Plan Ingredients' });
        await this.shoppingListRepo.save(existing);
      }
      shoppingList = existing;
    }

    const existingItems = await this.shoppingListItemRepo.find({
      where: { shoppingListId: shoppingList.id },
      order: { order: 'ASC' },
    });
    let maxOrder = existingItems.reduce((max, i) => Math.max(max, i.order), -1);

    let addedCount = 0;
    for (const line of finalLines) {
      const mergeTarget = existingItems.find(
        (i) =>
          !i.checked &&
          ingredientNormalizationService.normalizeName(i.name) === line.normalizedName &&
          ingredientNormalizationService.calculateMergedQuantity(
            i.quantity ?? 0,
            i.unit || 'piece',
            line.quantity,
            line.unit
          ) !== null
      );

      if (mergeTarget) {
        mergeTarget.quantity = Math.round(
          ingredientNormalizationService.calculateMergedQuantity(
            mergeTarget.quantity ?? 0,
            mergeTarget.unit || 'piece',
            line.quantity,
            line.unit
          )! * 100
        ) / 100;
        for (const source of line.sources) {
          this.pushSource(mergeTarget, source.recipeId, source.name);
        }
        mergeTarget.inPantry = mergeTarget.inPantry || line.inPantry;
        mergeTarget.category = mergeTarget.category || line.category;
        await this.shoppingListItemRepo.save(mergeTarget);
        addedCount++;
        continue;
      }

      const item = this.shoppingListItemRepo.create({
        shoppingListId: shoppingList.id,
        name: line.name,
        quantity: Math.round(line.quantity * 100) / 100,
        unit: line.unit,
        category: line.category,
        checked: false,
        recipeId: line.sources[0]?.recipeId,
        sources: line.sources,
        inPantry: line.inPantry,
        order: ++maxOrder,
      });
      await this.shoppingListItemRepo.save(item);
      addedCount++;
    }

    return { shoppingList: await this.findById(shoppingList.id, userId), addedCount };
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
