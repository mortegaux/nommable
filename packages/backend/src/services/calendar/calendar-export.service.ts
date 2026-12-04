import { createEvents, EventAttributes, DateArray } from 'ics';
import { AppDataSource } from '../../db/data-source';
import { MealPlan, MealPlanRecipe } from '../../db/entities';

export class CalendarExportService {
  private static buildEvents(
    mealPlanRecipes: MealPlanRecipe[],
    baseUrl?: string
  ): EventAttributes[] {
    return mealPlanRecipes
      .filter((mpr) => Boolean(mpr.recipe))
      .map((mpr) => {
        const recipe = mpr.recipe;
        const date = new Date(mpr.date);

        let hour: number;
        switch (mpr.mealType) {
          case 'breakfast':
            hour = 8;
            break;
          case 'lunch':
            hour = 12;
            break;
          case 'dinner':
            hour = 18;
            break;
          case 'snack':
            hour = 15;
            break;
          default:
            hour = 12;
        }

        const startDate = new Date(date);
        startDate.setHours(hour, 0, 0, 0);

        const durationMinutes = (recipe.prepTime || 0) + (recipe.cookTime || 0) || 30;

        const start: DateArray = [
          startDate.getFullYear(),
          startDate.getMonth() + 1,
          startDate.getDate(),
          startDate.getHours(),
          startDate.getMinutes(),
        ];

        const recipeUrl = baseUrl ? `${baseUrl.replace(/\/$/, '')}/recipes/${recipe.id}` : undefined;

        let description = recipe.description || '';
        if (recipeUrl) {
          description = description ? `${description}\n\nRecipe: ${recipeUrl}` : `Recipe: ${recipeUrl}`;
        }
        if (recipe.ingredients && recipe.ingredients.length > 0) {
          description += '\n\nIngredients:\n';
          description += recipe.ingredients
            .map((ing) => `- ${ing.quantity} ${ing.unit} ${ing.name}`)
            .join('\n');
        }

        return {
          uid: `nommable-meal-${mpr.id}@nommable`,
          start,
          duration: { minutes: durationMinutes },
          title: `${this.capitalize(mpr.mealType)}: ${recipe.title}`,
          description,
          ...(recipeUrl ? { url: recipeUrl } : {}),
          location: 'Kitchen',
          calName: 'Nommable Meal Plan',
          categories: recipe.tags || [],
          status: 'CONFIRMED' as const,
          busyStatus: 'FREE' as const,
        };
      });
  }

  static async exportUserFeedToICS(
    userId: string,
    options: { mealPlanId?: string; baseUrl?: string } = {}
  ): Promise<string> {
    const mealPlanRecipeRepo = AppDataSource.getRepository(MealPlanRecipe);
    const qb = mealPlanRecipeRepo
      .createQueryBuilder('mpr')
      .innerJoinAndSelect('mpr.mealPlan', 'mp', 'mp.userId = :userId', { userId })
      .innerJoinAndSelect('mpr.recipe', 'recipe')
      .leftJoinAndSelect('recipe.ingredients', 'ingredients')
      .orderBy('mpr.date', 'ASC');

    if (options.mealPlanId) {
      qb.andWhere('mpr.mealPlanId = :mealPlanId', { mealPlanId: options.mealPlanId });
    }

    const mealPlanRecipes = await qb.getMany();
    const events = this.buildEvents(mealPlanRecipes, options.baseUrl);

    if (events.length === 0) {
      return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Nommable//Meal Plan Feed//EN',
        'X-WR-CALNAME:Nommable Meal Plan',
        'END:VCALENDAR',
      ].join('\r\n');
    }

    const { error, value } = createEvents(events);
    if (error) {
      throw new Error(`Failed to create calendar feed: ${error.message}`);
    }
    return value!;
  }

  static async exportMealPlanToICS(mealPlanId: string, userId: string): Promise<string> {
    const mealPlanRepo = AppDataSource.getRepository(MealPlan);
    const mealPlanRecipeRepo = AppDataSource.getRepository(MealPlanRecipe);

    // Get meal plan
    const mealPlan = await mealPlanRepo.findOne({
      where: { id: mealPlanId, userId },
    });

    if (!mealPlan) {
      throw new Error('Meal plan not found');
    }

    // Get all meal plan recipes with recipe details
    const mealPlanRecipes = await mealPlanRecipeRepo.find({
      where: { mealPlanId },
      relations: ['recipe', 'recipe.ingredients'],
      order: { date: 'ASC' },
    });

    const events = this.buildEvents(mealPlanRecipes);

    if (events.length === 0) {
      return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Nommable//Meal Plan//EN',
        'END:VCALENDAR',
      ].join('\r\n');
    }

    // Create ICS file
    const { error, value } = createEvents(events);

    if (error) {
      throw new Error(`Failed to create calendar: ${error.message}`);
    }

    return value!;
  }

  private static capitalize(str: string): string {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }
}
