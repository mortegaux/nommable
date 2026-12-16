/**
 * Shared-library access-control regression tests.
 *
 * Shared-library toggles (sharedRecipes / sharedMealPlans / sharedCollections)
 * are READ relaxations only. Mutations must stay owner-scoped regardless of
 * the toggle, and meal plans must only reference recipes owned by the caller.
 * Wiring toggles into mutation queries was a cross-user write vulnerability
 * (audit findings H-1/H-2) — these tests fail if that pattern returns.
 */
import request from 'supertest';
import { createApp } from '../../app';
import { createTestToken } from '../helpers/auth';
import { buildRecipeDto } from '../helpers/fixtures';
import { AppDataSource } from '../../db/data-source';
import { User } from '../../db/entities';
import { UserRole } from '@nommable/shared';
import { SystemSettingsService } from '../../services/settings/system-settings.service';
import { RecipeService } from '../../services/recipe/recipe.service';
import { MealPlanService } from '../../services/meal-plan/meal-plan.service';

const app = createApp();

const OWNER_ID = 'aaaaaaaa-3333-3333-3333-000000000091';
const OTHER_ID = 'bbbbbbbb-3333-3333-3333-000000000092';

async function ensureUser(id: string, username: string): Promise<void> {
  const userRepo = AppDataSource.getRepository(User);
  await userRepo
    .createQueryBuilder()
    .insert()
    .into(User)
    .values({
      id,
      email: `${username}@test.com`,
      username,
      role: UserRole.USER,
    })
    .orIgnore()
    .execute();
}

describe('Shared-library ownership semantics (H-1/H-2 regression)', () => {
  const recipeService = new RecipeService();
  const mealPlanService = new MealPlanService();

  let ownerToken: string;
  let otherToken: string;
  let ownerRecipeId: string;

  beforeEach(async () => {
    await ensureUser(OWNER_ID, 'shared-lib-owner');
    await ensureUser(OTHER_ID, 'shared-lib-other');
    ownerToken = createTestToken(OWNER_ID);
    otherToken = createTestToken(OTHER_ID);

    // Shared mode ON is the dangerous configuration: reads are relaxed but
    // writes must remain owner-scoped.
    await SystemSettingsService.updateSettings({
      sharedRecipes: true,
      sharedMealPlans: true,
      sharedCollections: true,
    });

    const res = await request(app)
      .post('/api/recipes')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send(buildRecipeDto({ title: 'Owner Secret Lasagna' }));
    expect(res.status).toBe(201);
    ownerRecipeId = res.body.id;
  });

  describe('recipes', () => {
    it('lets any user READ a shared recipe', async () => {
      const res = await request(app)
        .get(`/api/recipes/${ownerRecipeId}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(200);
      expect(res.body.title).toBe('Owner Secret Lasagna');
    });

    it('rejects UPDATE of another user recipe with shared mode on', async () => {
      const res = await request(app)
        .put(`/api/recipes/${ownerRecipeId}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ title: 'Hijacked' });
      expect(res.status).toBe(404);

      const check = await recipeService.findById(ownerRecipeId, OWNER_ID);
      expect(check.title).toBe('Owner Secret Lasagna');
    });

    it('rejects DELETE of another user recipe with shared mode on', async () => {
      const res = await request(app)
        .delete(`/api/recipes/${ownerRecipeId}`)
        .set('Authorization', `Bearer ${otherToken}`);
      expect(res.status).toBe(404);

      const check = await recipeService.findById(ownerRecipeId, OWNER_ID);
      expect(check.id).toBe(ownerRecipeId);
    });

    it('rejects bulk-delete of another user recipe with shared mode on', async () => {
      const res = await request(app)
        .post('/api/recipes/bulk-delete')
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ ids: [ownerRecipeId] });
      expect(res.status).toBe(200);
      expect(res.body.deletedCount).toBe(0);

      const check = await recipeService.findById(ownerRecipeId, OWNER_ID);
      expect(check.id).toBe(ownerRecipeId);
    });

    it('rejects bulk-update of another user recipe with shared mode on', async () => {
      const res = await request(app)
        .post('/api/recipes/bulk-update')
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ ids: [ownerRecipeId], tags: ['tampered'] });
      expect(res.status).toBe(200);
      expect(res.body.updatedCount).toBe(0);
    });
  });

  describe('meal plans', () => {
    it('rejects creating a plan that references another user recipe', async () => {
      const res = await request(app)
        .post('/api/meal-plans')
        .set('Authorization', `Bearer ${otherToken}`)
        .send({
          name: 'Stolen Plan',
          startDate: '2026-12-01',
          endDate: '2026-12-07',
          meals: [
            {
              recipeId: ownerRecipeId,
              date: '2026-12-01',
              mealType: 'dinner',
              servings: 2,
            },
          ],
        });
      expect(res.status).toBe(404);
    });

    it('rejects addMeal referencing another user recipe', async () => {
      // Create a plan owned by OTHER with one of their own recipes.
      const ownRes = await request(app)
        .post('/api/recipes')
        .set('Authorization', `Bearer ${otherToken}`)
        .send(buildRecipeDto({ title: 'Other Own Recipe' }));
      expect(ownRes.status).toBe(201);

      const planRes = await request(app)
        .post('/api/meal-plans')
        .set('Authorization', `Bearer ${otherToken}`)
        .send({
          name: 'Other Plan',
          startDate: '2026-12-01',
          endDate: '2026-12-07',
          meals: [
            {
              recipeId: ownRes.body.id,
              date: '2026-12-01',
              mealType: 'dinner',
              servings: 2,
            },
          ],
        });
      expect(planRes.status).toBe(201);

      const addRes = await request(app)
        .post(`/api/meal-plans/${planRes.body.id}/meals`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({
          recipeId: ownerRecipeId,
          date: '2026-12-02',
          mealType: 'lunch',
          servings: 2,
        });
      expect(addRes.status).toBe(404);
    });

    it('rejects UPDATE of another user meal plan with shared mode on', async () => {
      const planRes = await request(app)
        .post('/api/meal-plans')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          name: 'Owner Plan',
          startDate: '2026-12-01',
          endDate: '2026-12-07',
        });
      expect(planRes.status).toBe(201);
      const planId = planRes.body.id;

      const res = await request(app)
        .put(`/api/meal-plans/${planId}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ name: 'Hijacked Plan' });
      expect(res.status).toBe(404);

      const check = await mealPlanService.findById(planId, OWNER_ID);
      expect(check.name).toBe('Owner Plan');
    });

    it('rejects DELETE of another user meal plan with shared mode on', async () => {
      const planRes = await request(app)
        .post('/api/meal-plans')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          name: 'Owner Plan 2',
          startDate: '2026-12-01',
          endDate: '2026-12-07',
        });
      expect(planRes.status).toBe(201);
      const planId = planRes.body.id;

      const res = await request(app)
        .delete(`/api/meal-plans/${planId}`)
        .set('Authorization', `Bearer ${otherToken}`);
      expect(res.status).toBe(404);

      const check = await mealPlanService.findById(planId, OWNER_ID);
      expect(check.id).toBe(planId);
    });

    it('rejects bulk-delete of another user meal plan with shared mode on', async () => {
      const planRes = await request(app)
        .post('/api/meal-plans')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          name: 'Owner Plan 3',
          startDate: '2026-12-01',
          endDate: '2026-12-07',
        });
      expect(planRes.status).toBe(201);
      const planId = planRes.body.id;

      const res = await request(app)
        .post('/api/meal-plans/bulk-delete')
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ ids: [planId] });
      expect(res.status).toBe(200);
      expect(res.body.deletedCount).toBe(0);

      const check = await mealPlanService.findById(planId, OWNER_ID);
      expect(check.id).toBe(planId);
    });
  });
});