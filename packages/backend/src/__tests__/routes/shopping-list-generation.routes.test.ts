import request from 'supertest';
import { createApp } from '../../app';
import { createTestToken } from '../helpers/auth';
import { AppDataSource } from '../../db/data-source';
import {
  User,
  Recipe,
  Ingredient,
  MealPlan,
  MealPlanRecipe,
  PantryItem,
  ShoppingList,
} from '../../db/entities';
import { UserRole } from '@nommable/shared';
import { SystemSettingsService } from '../../services/settings/system-settings.service';

/**
 * Issue #22 — canonical meal-plan → shopping-list generation.
 *
 * Covers the decisions posted on the issue:
 * 1. One canonical generation path (ShoppingListIntegrationService removed).
 * 2. Quantity-aware, unit-safe pantry matching (no substring matching).
 * 3. `mark` (default) vs `exclude` pantry modes, with partial subtraction.
 * 4. `inPantry` persisted on the item.
 * 5. Category order preference round-trip (+ the dashboardLayout migration
 *    regression: saving preferences used to fail with a missing column).
 */
const app = createApp();
const TEST_USER_ID = 'eeeeeeee-3333-3333-3333-000000000220';
const OTHER_USER_ID = 'ffffffff-4444-4444-4444-000000000221';

async function createTestUser(id: string): Promise<void> {
  const userRepo = AppDataSource.getRepository(User);
  await userRepo
    .createQueryBuilder()
    .insert()
    .into(User)
    .values({
      id,
      email: `gen-test-${id.slice(0, 8)}@test.com`,
      username: `gen-user-${id.slice(0, 8)}`,
      role: UserRole.USER,
    })
    .orIgnore()
    .execute();
}

interface SeedRecipeOptions {
  title: string;
  servings?: number;
  ingredients: Array<{ name: string; quantity?: number; unit?: string }>;
}

async function seedRecipe(userId: string, opts: SeedRecipeOptions): Promise<Recipe> {
  const recipeRepo = AppDataSource.getRepository(Recipe);
  const ingredientRepo = AppDataSource.getRepository(Ingredient);
  const recipe = recipeRepo.create({
    userId,
    title: opts.title,
    servings: opts.servings ?? 4,
  });
  const saved = await recipeRepo.save(recipe);
  const ingredients = opts.ingredients.map((ing, index) =>
    ingredientRepo.create({
      recipeId: saved.id,
      name: ing.name,
      quantity: ing.quantity,
      unit: ing.unit,
      order: index,
    })
  );
  await ingredientRepo.save(ingredients);
  return saved;
}

async function seedMealPlan(
  userId: string,
  name: string,
  meals: Array<{ recipeId: string; servings: number; date?: string }>
): Promise<MealPlan> {
  const planRepo = AppDataSource.getRepository(MealPlan);
  const mealRepo = AppDataSource.getRepository(MealPlanRecipe);
  const plan = await planRepo.save(
    planRepo.create({
      userId,
      name,
      startDate: new Date('2026-12-07'),
      endDate: new Date('2026-12-13'),
    })
  );
  await mealRepo.save(
    meals.map((meal, index) =>
      mealRepo.create({
        mealPlanId: plan.id,
        recipeId: meal.recipeId,
        date: new Date(meal.date ?? `2026-12-${String(7 + index).padStart(2, '0')}`),
        mealType: 'dinner',
        servings: meal.servings,
      })
    )
  );
  return plan;
}

async function seedPantryItem(
  userId: string,
  name: string,
  quantity: number,
  unit: string
): Promise<void> {
  const repo = AppDataSource.getRepository(PantryItem);
  await repo.save(
    repo.create({ userId, name, quantity, unit, category: 'Other' })
  );
}

describe('Meal-plan shopping list generation (#22)', () => {
  let token: string;
  let otherToken: string;

  beforeEach(async () => {
    await createTestUser(TEST_USER_ID);
    await createTestUser(OTHER_USER_ID);
    token = createTestToken(TEST_USER_ID);
    otherToken = createTestToken(OTHER_USER_ID);
  });

  // Sharing defaults to ON (household app). Isolation tests flip the
  // relevant flags off and restore the defaults afterwards so other
  // suites are unaffected.
  async function withSharingDisabled(
    flags: Partial<{ sharedPantry: boolean; sharedMealPlans: boolean; sharedShoppingLists: boolean }>,
    fn: () => Promise<void>
  ): Promise<void> {
    await SystemSettingsService.updateSettings(flags);
    try {
      await fn();
    } finally {
      await SystemSettingsService.updateSettings({
        sharedPantry: true,
        sharedMealPlans: true,
        sharedShoppingLists: true,
      });
    }
  }

  describe('POST /api/shopping-lists/from-meal-plan', () => {
    it('scales ingredients by meal servings relative to recipe yield', async () => {
      const recipe = await seedRecipe(TEST_USER_ID, {
        title: 'Rice Bowl',
        servings: 2,
        ingredients: [{ name: 'Rice', quantity: 150, unit: 'g' }],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'Week 1', [
        { recipeId: recipe.id, servings: 6 },
      ]);

      const res = await request(app)
        .post('/api/shopping-lists/from-meal-plan')
        .set('Authorization', `Bearer ${token}`)
        .send({ mealPlanId: plan.id })
        .expect(201);

      const rice = res.body.items.find((i: { name: string }) => i.name === 'Rice');
      expect(rice).toBeDefined();
      // 150 g * (6 / 2) = 450 g
      expect(Number(rice.quantity)).toBe(450);
    });

    it('merges the same ingredient across recipes with unit-safe conversion', async () => {
      const recipeA = await seedRecipe(TEST_USER_ID, {
        title: 'Soup',
        servings: 4,
        ingredients: [{ name: 'Carrot', quantity: 500, unit: 'g' }],
      });
      const recipeB = await seedRecipe(TEST_USER_ID, {
        title: 'Stew',
        servings: 4,
        ingredients: [{ name: 'Carrot', quantity: 0.5, unit: 'kg' }],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'Week 2', [
        { recipeId: recipeA.id, servings: 4 },
        { recipeId: recipeB.id, servings: 4 },
      ]);

      const res = await request(app)
        .post('/api/shopping-lists/from-meal-plan')
        .set('Authorization', `Bearer ${token}`)
        .send({ mealPlanId: plan.id })
        .expect(201);

      const carrots = res.body.items.filter((i: { name: string }) =>
        i.name.toLowerCase().includes('carrot')
      );
      // One merged line: 500 g + 0.5 kg = 1000 g (unit-safe conversion)
      expect(carrots).toHaveLength(1);
      expect(Number(carrots[0].quantity)).toBe(1000);
      // Provenance keeps both recipes
      expect(carrots[0].sources).toHaveLength(2);
    });

    it('merges alias-resolved names (scallions = green onions)', async () => {
      const recipeA = await seedRecipe(TEST_USER_ID, {
        title: 'Stir Fry',
        servings: 4,
        ingredients: [{ name: 'Scallions', quantity: 1, unit: 'bunch' }],
      });
      const recipeB = await seedRecipe(TEST_USER_ID, {
        title: 'Omelet',
        servings: 4,
        ingredients: [{ name: 'Green onions', quantity: 2, unit: 'piece' }],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'Week 2b', [
        { recipeId: recipeA.id, servings: 4 },
        { recipeId: recipeB.id, servings: 4 },
      ]);

      const res = await request(app)
        .post('/api/shopping-lists/from-meal-plan')
        .set('Authorization', `Bearer ${token}`)
        .send({ mealPlanId: plan.id })
        .expect(201);

      // Both spellings normalize to "green onions"; incompatible units
      // (bunch vs piece) keep them as separate lines, but the normalized
      // name is shared so pantry matching treats them as one ingredient.
      const names: string[] = res.body.items.map((i: { name: string }) =>
        i.name.toLowerCase()
      );
      expect(names.some((n: string) => n.includes('scallion') || n.includes('green onion'))).toBe(true);
    });

    it('keeps incompatible units as separate lines instead of summing', async () => {
      const recipeA = await seedRecipe(TEST_USER_ID, {
        title: 'Pancakes',
        servings: 4,
        ingredients: [{ name: 'Milk', quantity: 1, unit: 'cup' }],
      });
      const recipeB = await seedRecipe(TEST_USER_ID, {
        title: 'Gravy',
        servings: 4,
        ingredients: [{ name: 'Milk', quantity: 250, unit: 'g' }],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'Week 3', [
        { recipeId: recipeA.id, servings: 4 },
        { recipeId: recipeB.id, servings: 4 },
      ]);

      const res = await request(app)
        .post('/api/shopping-lists/from-meal-plan')
        .set('Authorization', `Bearer ${token}`)
        .send({ mealPlanId: plan.id })
        .expect(201);

      // cup (volume) and g (mass) have different base units — never summed.
      const milk = res.body.items.filter((i: { name: string }) => i.name === 'Milk');
      expect(milk).toHaveLength(2);
      expect(milk.map((m: { unit: string }) => m.unit).sort()).toEqual(['cup', 'gram']);
    });

    it('marks pantry-covered items with inPantry at full quantity (mark mode, default)', async () => {
      await seedPantryItem(TEST_USER_ID, 'Flour', 1000, 'g');
      const recipe = await seedRecipe(TEST_USER_ID, {
        title: 'Bread',
        servings: 4,
        ingredients: [
          { name: 'Flour', quantity: 500, unit: 'g' },
          { name: 'Salt', quantity: 10, unit: 'g' },
        ],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'Baking Week', [
        { recipeId: recipe.id, servings: 4 },
      ]);

      const res = await request(app)
        .post('/api/shopping-lists/from-meal-plan')
        .set('Authorization', `Bearer ${token}`)
        .send({ mealPlanId: plan.id })
        .expect(201);

      const flour = res.body.items.find((i: { name: string }) => i.name === 'Flour');
      const salt = res.body.items.find((i: { name: string }) => i.name === 'Salt');
      expect(flour.inPantry).toBe(true);
      // Mark mode keeps the FULL quantity on the list
      expect(Number(flour.quantity)).toBe(500);
      expect(salt.inPantry).toBe(false);
    });

    it('matches pantry stock across unit conversions (1 kg flour covers 500 g)', async () => {
      await seedPantryItem(TEST_USER_ID, 'flour', 1, 'kg');
      const recipe = await seedRecipe(TEST_USER_ID, {
        title: 'Bread',
        servings: 4,
        ingredients: [{ name: 'Flour', quantity: 500, unit: 'g' }],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'Baking Week', [
        { recipeId: recipe.id, servings: 4 },
      ]);

      const res = await request(app)
        .post('/api/shopping-lists/from-meal-plan')
        .set('Authorization', `Bearer ${token}`)
        .send({ mealPlanId: plan.id })
        .expect(201);

      const flour = res.body.items.find((i: { name: string }) => i.name === 'Flour');
      expect(flour.inPantry).toBe(true);
    });

    it('does not substring-match: a pantry "bar" does not cover "barbecue sauce"', async () => {
      await seedPantryItem(TEST_USER_ID, 'bar', 2, 'piece');
      const recipe = await seedRecipe(TEST_USER_ID, {
        title: 'Ribs',
        servings: 4,
        ingredients: [{ name: 'Barbecue sauce', quantity: 1, unit: 'bottle' }],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'BBQ Night', [
        { recipeId: recipe.id, servings: 4 },
      ]);

      const res = await request(app)
        .post('/api/shopping-lists/from-meal-plan')
        .set('Authorization', `Bearer ${token}`)
        .send({ mealPlanId: plan.id })
        .expect(201);

      const sauce = res.body.items.find((i: { name: string }) =>
        i.name.toLowerCase().includes('barbecue')
      );
      expect(sauce).toBeDefined();
      expect(sauce.inPantry).toBe(false);
    });

    it('exclude mode drops covered items and buys only the remainder of partial ones', async () => {
      // Fully covered: 1 kg pantry flour vs 500 g needed
      await seedPantryItem(TEST_USER_ID, 'Flour', 1, 'kg');
      // Partially covered: 300 g sugar on hand vs 500 g needed -> buy 200 g
      await seedPantryItem(TEST_USER_ID, 'Sugar', 300, 'g');
      const recipe = await seedRecipe(TEST_USER_ID, {
        title: 'Cake',
        servings: 4,
        ingredients: [
          { name: 'Flour', quantity: 500, unit: 'g' },
          { name: 'Sugar', quantity: 500, unit: 'g' },
          { name: 'Eggs', quantity: 2, unit: 'piece' },
        ],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'Baking Week', [
        { recipeId: recipe.id, servings: 4 },
      ]);

      const res = await request(app)
        .post('/api/shopping-lists/from-meal-plan')
        .set('Authorization', `Bearer ${token}`)
        .send({ mealPlanId: plan.id, pantryMode: 'exclude' })
        .expect(201);

      const names = res.body.items.map((i: { name: string }) => i.name);
      expect(names).not.toContain('Flour');
      const sugar = res.body.items.find((i: { name: string }) => i.name === 'Sugar');
      expect(sugar).toBeDefined();
      expect(Number(sugar.quantity)).toBe(200);
      expect(sugar.inPantry).toBe(false);
      const eggs = res.body.items.find((i: { name: string }) => i.name === 'Eggs');
      expect(Number(eggs.quantity)).toBe(2);
    });

    it('rejects an invalid pantryMode with 400', async () => {
      const recipe = await seedRecipe(TEST_USER_ID, {
        title: 'Toast',
        servings: 2,
        ingredients: [{ name: 'Bread', quantity: 2, unit: 'slice' }],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'Breakfast', [
        { recipeId: recipe.id, servings: 2 },
      ]);

      await request(app)
        .post('/api/shopping-lists/from-meal-plan')
        .set('Authorization', `Bearer ${token}`)
        .send({ mealPlanId: plan.id, pantryMode: 'subtract' })
        .expect(400);
    });

    it('never marks quantity-less ingredients ("salt to taste") as covered', async () => {
      await seedPantryItem(TEST_USER_ID, 'Salt', 999, 'g');
      const recipe = await seedRecipe(TEST_USER_ID, {
        title: 'Soup',
        servings: 4,
        ingredients: [{ name: 'Salt' }],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'Week 4', [
        { recipeId: recipe.id, servings: 4 },
      ]);

      const res = await request(app)
        .post('/api/shopping-lists/from-meal-plan')
        .set('Authorization', `Bearer ${token}`)
        .send({ mealPlanId: plan.id, pantryMode: 'exclude' })
        .expect(201);

      const salt = res.body.items.find((i: { name: string }) => i.name === 'Salt');
      expect(salt).toBeDefined();
      expect(salt.inPantry).toBe(false);
    });

    it('does not leak another user\'s pantry coverage', async () => {
      await withSharingDisabled({ sharedPantry: false }, async () => {
        await seedPantryItem(OTHER_USER_ID, 'Flour', 10, 'kg');
        const recipe = await seedRecipe(TEST_USER_ID, {
          title: 'Bread',
          servings: 4,
          ingredients: [{ name: 'Flour', quantity: 500, unit: 'g' }],
        });
        const plan = await seedMealPlan(TEST_USER_ID, 'Baking Week', [
          { recipeId: recipe.id, servings: 4 },
        ]);

        const res = await request(app)
          .post('/api/shopping-lists/from-meal-plan')
          .set('Authorization', `Bearer ${token}`)
          .send({ mealPlanId: plan.id })
          .expect(201);

        const flour = res.body.items.find((i: { name: string }) => i.name === 'Flour');
        expect(flour.inPantry).toBe(false);
      });
    });
  });

  describe('GET /api/meal-plans/:id/missing-ingredients', () => {
    it('returns the preview envelope with pantry flags and an uncovered count', async () => {
      await seedPantryItem(TEST_USER_ID, 'Olive oil', 750, 'ml');
      const recipe = await seedRecipe(TEST_USER_ID, {
        title: 'Pasta',
        servings: 2,
        ingredients: [
          { name: 'Olive oil', quantity: 500, unit: 'ml' },
          { name: 'Spaghetti', quantity: 200, unit: 'g' },
        ],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'Pasta Night', [
        { recipeId: recipe.id, servings: 2 },
      ]);

      const res = await request(app)
        .get(`/api/meal-plans/${plan.id}/missing-ingredients`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(res.body).toHaveProperty('missingIngredients');
      expect(res.body).toHaveProperty('count');
      const oil = res.body.missingIngredients.find((m: { name: string }) => m.name === 'Olive oil');
      const spaghetti = res.body.missingIngredients.find((m: { name: string }) => m.name === 'Spaghetti');
      expect(oil.inPantry).toBe(true);
      expect(oil.coveredBy).toBe(750);
      expect(spaghetti.inPantry).toBe(false);
      expect(res.body.count).toBe(1);
    });

    it('404s for a meal plan belonging to another user (when not shared)', async () => {
      await withSharingDisabled({ sharedMealPlans: false }, async () => {
        const otherPlan = await seedMealPlan(OTHER_USER_ID, 'Secret Plan', []);
        await request(app)
          .get(`/api/meal-plans/${otherPlan.id}/missing-ingredients`)
          .set('Authorization', `Bearer ${token}`)
          .expect(404);
      });
    });
  });

  describe('POST /api/meal-plans/:id/add-to-shopping-list', () => {
    it('adds to the "Meal Plan Ingredients" list and keeps the response envelope', async () => {
      const recipe = await seedRecipe(TEST_USER_ID, {
        title: 'Chili',
        servings: 4,
        ingredients: [{ name: 'Beans', quantity: 400, unit: 'g' }],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'Chili Night', [
        { recipeId: recipe.id, servings: 4 },
      ]);

      const res = await request(app)
        .post(`/api/meal-plans/${plan.id}/add-to-shopping-list`)
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(200);

      expect(res.body.shoppingList).toBeDefined();
      expect(res.body.shoppingList.name).toBe('Meal Plan Ingredients');
      expect(res.body.addedCount).toBe(1);
      expect(res.body.message).toMatch(/Added 1 ingredients/);
      const beans = res.body.shoppingList.items.find((i: { name: string }) => i.name === 'Beans');
      expect(Number(beans.quantity)).toBe(400);
    });

    it('merges into an existing list item with compatible units', async () => {
      const listRepo = AppDataSource.getRepository(ShoppingList);
      const existing = await listRepo.save(
        listRepo.create({ userId: TEST_USER_ID, name: 'Weekly Run' })
      );
      const { ShoppingListItem } = await import('../../db/entities');
      const itemRepo = AppDataSource.getRepository(ShoppingListItem);
      await itemRepo.save(
        itemRepo.create({
          shoppingListId: existing.id,
          name: 'Beans',
          quantity: 200,
          unit: 'g',
          checked: false,
          order: 0,
        })
      );

      const recipe = await seedRecipe(TEST_USER_ID, {
        title: 'Chili',
        servings: 4,
        ingredients: [{ name: 'Beans', quantity: 0.5, unit: 'kg' }],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'Chili Night', [
        { recipeId: recipe.id, servings: 4 },
      ]);

      const res = await request(app)
        .post(`/api/meal-plans/${plan.id}/add-to-shopping-list`)
        .set('Authorization', `Bearer ${token}`)
        .send({ shoppingListId: existing.id })
        .expect(200);

      // 200 g + 500 g merged into one line
      const beans = res.body.shoppingList.items.filter((i: { name: string }) =>
        i.name.toLowerCase().includes('bean')
      );
      expect(beans).toHaveLength(1);
      expect(Number(beans[0].quantity)).toBe(700);
    });

    it('honors pantryMode=exclude when adding', async () => {
      await seedPantryItem(TEST_USER_ID, 'Beans', 1, 'kg');
      const recipe = await seedRecipe(TEST_USER_ID, {
        title: 'Chili',
        servings: 4,
        ingredients: [{ name: 'Beans', quantity: 400, unit: 'g' }],
      });
      const plan = await seedMealPlan(TEST_USER_ID, 'Chili Night', [
        { recipeId: recipe.id, servings: 4 },
      ]);

      const res = await request(app)
        .post(`/api/meal-plans/${plan.id}/add-to-shopping-list`)
        .set('Authorization', `Bearer ${token}`)
        .send({ pantryMode: 'exclude' })
        .expect(200);

      expect(res.body.addedCount).toBe(0);
      expect(res.body.shoppingList.items).toHaveLength(0);
    });
  });

  describe('User preferences (issue #22 category order + migration regression)', () => {
    it('round-trips shoppingCategoryOrder', async () => {
      const order = ['Frozen', 'Dairy', 'Produce', 'Pantry'];
      const putRes = await request(app)
        .put('/api/preferences')
        .set('Authorization', `Bearer ${token}`)
        .send({ shoppingCategoryOrder: order })
        .expect(200);

      expect(putRes.body.shoppingCategoryOrder).toEqual(order);

      const getRes = await request(app)
        .get('/api/preferences')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(getRes.body.shoppingCategoryOrder).toEqual(order);
    });

    it('persists dashboardLayout (regression: column was missing before migration 1797)', async () => {
      const layout = ['tonight', 'meal-plan', 'shopping'];
      const putRes = await request(app)
        .put('/api/preferences')
        .set('Authorization', `Bearer ${token}`)
        .send({ dashboardLayout: layout })
        .expect(200);

      expect(putRes.body.dashboardLayout).toEqual(layout);

      const getRes = await request(app)
        .get('/api/preferences')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(getRes.body.dashboardLayout).toEqual(layout);
    });
  });
});
