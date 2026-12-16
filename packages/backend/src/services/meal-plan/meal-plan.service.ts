import { Repository, In } from 'typeorm';
import { AppDataSource } from '../../db/data-source';
import { MealPlan, MealPlanRecipe, Recipe } from '../../db/entities';
import {
  MealPlanCreateDto,
  MealPlanUpdateDto,
  MealPlanSearchQuery,
  PaginatedResponse,
  PAGINATION_DEFAULTS,
} from '@nommable/shared';
import { AppError } from '../../api/middleware';
import { SystemSettingsService } from '../settings/system-settings.service';

export class MealPlanService {
  private mealPlanRepo: Repository<MealPlan>;
  private mealPlanRecipeRepo: Repository<MealPlanRecipe>;

  constructor() {
    this.mealPlanRepo = AppDataSource.getRepository(MealPlan);
    this.mealPlanRecipeRepo = AppDataSource.getRepository(MealPlanRecipe);
  }

  /**
   * Every meal in a plan must reference a recipe owned by the caller. The
   * shared-recipe/meal-plan read settings never authorize referencing (and
   * thereby reading) another user's recipe through a meal plan.
   */
  private async assertRecipesOwnedBy(userId: string, recipeIds: string[]): Promise<void> {
    if (recipeIds.length === 0) return;
    const recipeRepo = AppDataSource.getRepository(Recipe);
    const count = await recipeRepo.count({
      where: { id: In([...new Set(recipeIds)]), userId },
    });
    const uniqueIds = new Set(recipeIds).size;
    if (count !== uniqueIds) {
      // Same 404 shape as a missing plan/recipe so the endpoint reveals
      // nothing about which ids exist for other users.
      throw new AppError(404, 'One or more recipes not found');
    }
  }

  async create(
    userId: string,
    dto: MealPlanCreateDto,
    isAiGenerated = false
  ): Promise<MealPlan> {
    if (dto.meals?.length) {
      await this.assertRecipesOwnedBy(
        userId,
        dto.meals.map((meal) => meal.recipeId)
      );
    }

    const mealPlan = this.mealPlanRepo.create({
      userId,
      name: dto.name,
      description: dto.description,
      startDate: dto.startDate,
      endDate: dto.endDate,
      isAiGenerated,
    });

    await this.mealPlanRepo.save(mealPlan);

    // Create meal plan recipes
    if (dto.meals?.length) {
      const meals = dto.meals.map((meal) =>
        this.mealPlanRecipeRepo.create({
          mealPlanId: mealPlan.id,
          recipeId: meal.recipeId,
          date: meal.date,
          mealType: meal.mealType,
          servings: meal.servings,
          notes: meal.notes,
        })
      );
      await this.mealPlanRecipeRepo.save(meals);
    }

    return this.findById(mealPlan.id, userId);
  }

  async findAll(userId: string, query: MealPlanSearchQuery = {}): Promise<PaginatedResponse<MealPlan>> {
    const page = Math.max(1, query.page ?? PAGINATION_DEFAULTS.page);
    const pageSize = Math.min(
      query.pageSize ?? PAGINATION_DEFAULTS.pageSize,
      PAGINATION_DEFAULTS.maxPageSize
    );
    const skip = (page - 1) * pageSize;
    const sharedMealPlans = await SystemSettingsService.isSharedMealPlansEnabled();

    const qb = this.mealPlanRepo
      .createQueryBuilder('mealPlan')
      .select('mealPlan.id')
      .orderBy('mealPlan.startDate', 'DESC');

    if (!sharedMealPlans) {
      qb.where('mealPlan.userId = :userId', { userId });
    }

    if (query.query) {
      qb.andWhere(
        "(LOWER(mealPlan.name) LIKE LOWER(:search) OR LOWER(COALESCE(mealPlan.description, '')) LIKE LOWER(:search))",
        { search: `%${query.query}%` }
      );
    }

    const [idResults, total] = await qb.skip(skip).take(pageSize).getManyAndCount();
    const ids = idResults.map((mp) => mp.id);

    if (ids.length === 0) {
      return { data: [], total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }

    const data = await this.mealPlanRepo.find({
      where: { id: In(ids) },
      relations: ['meals', 'meals.recipe'],
      order: { startDate: 'DESC' },
    });

    return {
      data,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async findById(id: string, userId: string): Promise<MealPlan> {
    const sharedMealPlans = await SystemSettingsService.isSharedMealPlansEnabled();
    const mealPlan = await this.mealPlanRepo.findOne({
      where: sharedMealPlans ? { id } : { id, userId },
      relations: ['meals', 'meals.recipe', 'meals.recipe.ingredients'],
      order: { meals: { date: 'ASC' } },
    });

    if (!mealPlan) {
      throw new AppError(404, 'Meal plan not found');
    }

    return mealPlan;
  }

  async update(id: string, userId: string, dto: MealPlanUpdateDto): Promise<MealPlan> {
    // Mutations are strictly owner-scoped: shared-recipe/meal-plan read
    // settings must never allow updating another user's meal plan.
    const mealPlan = await this.findOwnedMealPlanById(id, userId);

    if (dto.meals !== undefined) {
      await this.assertRecipesOwnedBy(
        userId,
        dto.meals.map((meal) => meal.recipeId)
      );
    }

    if (dto.name !== undefined) mealPlan.name = dto.name;
    if (dto.description !== undefined) mealPlan.description = dto.description;
    if (dto.startDate !== undefined) mealPlan.startDate = dto.startDate;
    if (dto.endDate !== undefined) mealPlan.endDate = dto.endDate;

    await this.mealPlanRepo.save(mealPlan);

    // Update meals if provided
    if (dto.meals !== undefined) {
      // Delete old meals
      await this.mealPlanRecipeRepo.delete({ mealPlanId: id });

      // Create new meals
      if (dto.meals.length) {
        const meals = dto.meals.map((meal) =>
          this.mealPlanRecipeRepo.create({
            mealPlanId: id,
            recipeId: meal.recipeId,
            date: meal.date,
            mealType: meal.mealType,
            servings: meal.servings,
            notes: meal.notes,
          })
        );
        await this.mealPlanRecipeRepo.save(meals);
      }
    }

    return this.findById(id, userId);
  }

  async delete(id: string, userId: string): Promise<void> {
    // Owner-scoped: shared-recipe/meal-plan read settings must never allow
    // deleting another user's meal plan.
    const mealPlan = await this.findOwnedMealPlanById(id, userId);
    await this.mealPlanRepo.remove(mealPlan);
  }

  async bulkDelete(ids: string[], userId: string): Promise<number> {
    // Owner-scoped: shared-recipe/meal-plan read settings must never allow
    // deleting another user's meal plans.
    const mealPlans = await this.mealPlanRepo.find({
      where: { id: In(ids), userId },
    });

    if (mealPlans.length === 0) {
      return 0;
    }

    await this.mealPlanRepo.remove(mealPlans);
    return mealPlans.length;
  }

  async addMeal(
    mealPlanId: string,
    userId: string,
    meal: {
      recipeId: string;
      date: Date;
      mealType: string;
      servings: number;
      notes?: string;
    }
  ): Promise<MealPlan> {
    // Verify meal plan exists and belongs to user
    await this.findOwnedMealPlanById(mealPlanId, userId);
    await this.assertRecipesOwnedBy(userId, [meal.recipeId]);

    // Destructure explicitly: never spread the request body into the entity,
    // which would let client-supplied keys (e.g. id) reach the row.
    const mealPlanRecipe = this.mealPlanRecipeRepo.create({
      mealPlanId,
      recipeId: meal.recipeId,
      date: meal.date,
      mealType: meal.mealType,
      servings: meal.servings,
      notes: meal.notes,
    });

    await this.mealPlanRecipeRepo.save(mealPlanRecipe);

    return this.findById(mealPlanId, userId);
  }

  /**
   * Owner-scoped lookup for mutations. The shared-meal-plan setting is a read
   * relaxation only: update/delete/bulk operations must never reach another
   * user's meal plan.
   */
  private async findOwnedMealPlanById(id: string, userId: string): Promise<MealPlan> {
    const mealPlan = await this.mealPlanRepo.findOne({
      where: { id, userId },
    });

    if (!mealPlan) {
      throw new AppError(404, 'Meal plan not found');
    }

    return mealPlan;
  }

  async removeMeal(mealPlanId: string, userId: string, mealId: string): Promise<MealPlan> {
    // Verify meal plan exists and belongs to user
    await this.findOwnedMealPlanById(mealPlanId, userId);

    await this.mealPlanRecipeRepo.delete({ id: mealId, mealPlanId });

    return this.findById(mealPlanId, userId);
  }
}
