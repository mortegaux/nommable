import request from 'supertest';
import type { Response } from 'supertest';
import { createApp } from '../../app';
import { createTestToken } from '../helpers/auth';
import { AppDataSource } from '../../db/data-source';
import { User, Recipe, Ingredient } from '../../db/entities';
import { UserRole } from '@nommable/shared';

const app = createApp();

const OWNER_ID = 'bbbbbbbb-1111-1111-1111-000000000029';
const OTHER_ID = 'cccccccc-1111-1111-1111-000000000029';

async function createTestUser(id: string): Promise<void> {
  const userRepo = AppDataSource.getRepository(User);
  await userRepo
    .createQueryBuilder()
    .insert()
    .into(User)
    .values({
      id,
      email: `share-test-${id.slice(0, 8)}@test.com`,
      username: `share-user-${id.slice(0, 8)}`,
      role: UserRole.USER,
    })
    .orIgnore()
    .execute();
}

/**
 * Seed a recipe directly via the repository (not HTTP) so the share tests
 * control every field, including sensitive ones the guest view must strip.
 */
async function seedRecipe(userId: string): Promise<Recipe> {
  const recipeRepo = AppDataSource.getRepository(Recipe);
  const recipe = await recipeRepo.save(
    recipeRepo.create({
      userId,
      title: 'Share Test Recipe',
      description: 'A recipe for share-link testing',
      servings: 4,
      prepTime: 15,
      cookTime: 30,
      totalTime: 45,
      difficulty: 'easy',
      instructions: ['Step 1', 'Step 2'],
      categories: ['Test'],
      tags: ['test'],
      nutrition: { calories: 100, protein: 5, carbohydrates: 10, fat: 3 },
      // Sensitive fields that must never reach the public guest view:
      notes: 'PRIVATE OWNER NOTES',
      sourceUrl: 'https://example.com/private-source?token=***',
      sourceSnapshot: 'RAW PRIVATE SNAPSHOT',
    })
  );

  const ingredientRepo = AppDataSource.getRepository(Ingredient);
  await ingredientRepo.save([
    ingredientRepo.create({
      recipeId: recipe.id,
      name: 'Salt',
      quantity: 1,
      unit: 'tsp',
      order: 0,
      originalText: '1 tsp PRIVATE SOURCE TEXT',
    }),
    ingredientRepo.create({
      recipeId: recipe.id,
      name: 'Pepper',
      quantity: 0.5,
      unit: 'tsp',
      order: 1,
    }),
  ]);

  return recipe;
}

async function createShare(
  recipeId: string,
  token: string,
  body: Record<string, unknown> = {}
): Promise<Response> {
  const res = await request(app)
    .post(`/api/recipes/${recipeId}/shares`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
  return res;
}

describe('Recipe share links (issue #29)', () => {
  let ownerToken: string;
  let otherToken: string;

  beforeEach(async () => {
    await createTestUser(OWNER_ID);
    await createTestUser(OTHER_ID);
    ownerToken = createTestToken(OWNER_ID);
    otherToken = createTestToken(OTHER_ID);
  });

  describe('POST /api/recipes/:id/shares', () => {
    it('requires authentication', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      await request(app).post(`/api/recipes/${recipe.id}/shares`).send({}).expect(401);
    });

    it('creates a share link with limits for the owner', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const res = await createShare(recipe.id, ownerToken, { maxAccesses: 3, expiresAt });

      expect(res.status).toBe(201);
      expect(res.body.token).toMatch(/^[a-f0-9]{64}$/);
      expect(res.body.shareUrl).toBe(`/recipes/share/${res.body.token}`);
      expect(res.body.maxAccesses).toBe(3);
      expect(res.body.expiresAt).toBeTruthy();
      expect(res.body.accessCount).toBe(0);
    });

    it('creates an unlimited link when no options are given', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      const res = await createShare(recipe.id, ownerToken);

      expect(res.status).toBe(201);
      expect(res.body.maxAccesses).toBeNull();
      expect(res.body.expiresAt).toBeNull();
    });

    it('rejects sharing another user recipe (ownership check)', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      const res = await createShare(recipe.id, otherToken);
      expect(res.status).toBe(404);
    });

    it('rejects a nonexistent recipe', async () => {
      const res = await createShare('dddddddd-1111-1111-1111-000000000029', ownerToken);
      expect(res.status).toBe(404);
    });

    it('rejects invalid maxAccesses values', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      for (const bad of [0, -1, 1.5, 'abc']) {
        const res = await createShare(recipe.id, ownerToken, { maxAccesses: bad });
        expect(res.status).toBe(400);
      }
    });

    it('rejects an invalid expiresAt', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      const res = await createShare(recipe.id, ownerToken, { expiresAt: 'not-a-date' });
      expect(res.status).toBe(400);
    });
  });

  describe('GET /api/recipes/share/:token (public guest view)', () => {
    it('serves the whitelisted view without authentication', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      const created = await createShare(recipe.id, ownerToken);
      const token = created.body.token;

      const res = await request(app).get(`/api/recipes/share/${token}`).expect(200);

      expect(res.body.title).toBe('Share Test Recipe');
      expect(res.body.description).toBe('A recipe for share-link testing');
      expect(res.body.servings).toBe(4);
      expect(res.body.instructions).toHaveLength(2);
      expect(res.body.ingredients).toHaveLength(2);
      expect(res.body.ingredients[0].name).toBe('Salt');
      expect(res.body.nutrition).toMatchObject({ calories: 100 });

      // Whitelist: no account data, private notes, source URLs, import
      // traceability, or internal ids anywhere in the payload.
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('PRIVATE');
      expect(serialized).not.toContain('private-source');
      expect(serialized).not.toContain('SNAPSHOT');
      expect(res.body).not.toHaveProperty('userId');
      expect(res.body).not.toHaveProperty('sourceUrl');
      expect(res.body).not.toHaveProperty('notes');
      expect(res.body).not.toHaveProperty('sourceSnapshot');
      expect(res.body).not.toHaveProperty('isAiGenerated');
      for (const ing of res.body.ingredients) {
        expect(ing).not.toHaveProperty('originalText');
        expect(ing).not.toHaveProperty('id');
        expect(ing).not.toHaveProperty('recipeId');
      }
    });

    it('counts views against maxAccesses and stops at the limit', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      const created = await createShare(recipe.id, ownerToken, { maxAccesses: 2 });
      const token = created.body.token;

      await request(app).get(`/api/recipes/share/${token}`).expect(200);
      await request(app).get(`/api/recipes/share/${token}`).expect(200);
      await request(app).get(`/api/recipes/share/${token}`).expect(404);

      // The owner still sees the link, with the view count preserved.
      const list = await request(app)
        .get(`/api/recipes/${recipe.id}/shares`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(list.body.shares[0].accessCount).toBe(2);
      expect(list.body.shares[0].maxAccesses).toBe(2);
    });

    it('serves unlimited views when no cap is set', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      const created = await createShare(recipe.id, ownerToken);
      const token = created.body.token;

      for (let i = 0; i < 3; i++) {
        await request(app).get(`/api/recipes/share/${token}`).expect(200);
      }
    });

    it('rejects an expired link', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      const past = new Date(Date.now() - 60 * 1000).toISOString();
      const created = await createShare(recipe.id, ownerToken, { expiresAt: past });

      await request(app).get(`/api/recipes/share/${created.body.token}`).expect(404);
    });

    it('rejects a revoked link immediately', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      const created = await createShare(recipe.id, ownerToken);
      const token = created.body.token;

      await request(app).get(`/api/recipes/share/${token}`).expect(200);
      await request(app)
        .delete(`/api/recipes/shares/${created.body.id}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(204);
      await request(app).get(`/api/recipes/share/${token}`).expect(404);
    });

    it('returns the same 404 for unknown tokens', async () => {
      const res = await request(app).get('/api/recipes/share/deadbeef').expect(404);
      expect(res.body.error).toBe('This share link is no longer available');
    });
  });

  describe('GET /api/recipes/:id/shares', () => {
    it('lists links with view counts for the owner', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      await createShare(recipe.id, ownerToken, { maxAccesses: 5 });
      await createShare(recipe.id, ownerToken);

      const res = await request(app)
        .get(`/api/recipes/${recipe.id}/shares`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);

      expect(res.body.shares).toHaveLength(2);
      for (const share of res.body.shares) {
        expect(share).toHaveProperty('id');
        expect(share).toHaveProperty('token');
        expect(share).toHaveProperty('accessCount', 0);
        expect(share).toHaveProperty('createdAt');
      }
    });

    it('requires ownership', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      await createShare(recipe.id, ownerToken);

      const res = await request(app)
        .get(`/api/recipes/${recipe.id}/shares`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(404);
      expect(res.body.error).toBe('Recipe not found');
    });

    it('requires authentication', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      await request(app).get(`/api/recipes/${recipe.id}/shares`).expect(401);
    });
  });

  describe('DELETE /api/recipes/shares/:shareId', () => {
    it('revokes a link for the owner and preserves view history', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      const created = await createShare(recipe.id, ownerToken);
      const token = created.body.token;

      await request(app).get(`/api/recipes/share/${token}`).expect(200);
      await request(app)
        .delete(`/api/recipes/shares/${created.body.id}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(204);

      const list = await request(app)
        .get(`/api/recipes/${recipe.id}/shares`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(list.body.shares[0].revokedAt).toBeTruthy();
      expect(list.body.shares[0].accessCount).toBe(1);
    });

    it('is idempotent for an already-revoked link', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      const created = await createShare(recipe.id, ownerToken);

      await request(app)
        .delete(`/api/recipes/shares/${created.body.id}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(204);
      await request(app)
        .delete(`/api/recipes/shares/${created.body.id}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(204);
    });

    it('rejects revoking another user share', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      const created = await createShare(recipe.id, ownerToken);

      const res = await request(app)
        .delete(`/api/recipes/shares/${created.body.id}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(404);
      expect(res.body.error).toBe('Share link not found');
    });

    it('requires authentication', async () => {
      const recipe = await seedRecipe(OWNER_ID);
      const created = await createShare(recipe.id, ownerToken);
      await request(app).delete(`/api/recipes/shares/${created.body.id}`).expect(401);
    });
  });
});