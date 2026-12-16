import request from 'supertest';
import { createApp } from '../../app';
import { createTestToken } from '../helpers/auth';
import { buildRecipeDto } from '../helpers/fixtures';
import { AppDataSource } from '../../db/data-source';
import { User, Recipe, FailedImport } from '../../db/entities';
import { UserRole, RecipeImportStatus } from '@nommable/shared';

const app = createApp();

const TEST_USER_ID = 'aaaaaaaa-1111-1111-1111-0000000000a0';
const OTHER_USER_ID = 'bbbbbbbb-2222-2222-2222-0000000000a0';

async function createTestUser(id: string, suffix: string): Promise<void> {
  const userRepo = AppDataSource.getRepository(User);
  await userRepo
    .createQueryBuilder()
    .insert()
    .into(User)
    .values({
      id,
      email: `import-review-${suffix}-${id.slice(0, 8)}@test.com`,
      username: `import-review-${suffix}-${id.slice(0, 8)}`,
      role: UserRole.USER,
    })
    .orIgnore()
    .execute();
}

async function createRecipe(
  userId: string,
  token: string,
  overrides: Partial<ReturnType<typeof buildRecipeDto>> = {}
): Promise<string> {
  const res = await request(app)
    .post('/api/recipes')
    .set('Authorization', `Bearer ${token}`)
    .send(buildRecipeDto(overrides))
    .expect(201);
  return res.body.id;
}

describe('Import review & repair queue (issue #20)', () => {
  let token: string;
  let otherToken: string;

  beforeEach(async () => {
    await createTestUser(TEST_USER_ID, 'main');
    await createTestUser(OTHER_USER_ID, 'other');
    token = createTestToken(TEST_USER_ID);
    otherToken = createTestToken(OTHER_USER_ID);
    // Clean slate for this user's recipes/failed imports
    await AppDataSource.getRepository(FailedImport).delete({ userId: TEST_USER_ID });
    await AppDataSource.getRepository(Recipe).delete({ userId: TEST_USER_ID });
    await AppDataSource.getRepository(Recipe).delete({ userId: OTHER_USER_ID });
  });

  describe('POST /api/recipes/check-duplicate', () => {
    it('reports no duplicate for an unseen URL and title', async () => {
      const res = await request(app)
        .post('/api/recipes/check-duplicate')
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Unique Dish', sourceUrl: 'https://example.com/unique' })
        .expect(200);

      expect(res.body.duplicate).toBe(false);
    });

    it('matches by exact source URL', async () => {
      await createRecipe(TEST_USER_ID, token, {
        sourceUrl: 'https://example.com/cookies',
        title: 'Chocolate Chip Cookies',
      });

      const res = await request(app)
        .post('/api/recipes/check-duplicate')
        .set('Authorization', `Bearer ${token}`)
        .send({ sourceUrl: 'https://example.com/cookies' })
        .expect(200);

      expect(res.body.duplicate).toBe(true);
      expect(res.body.matchedBy).toBe('sourceUrl');
      expect(res.body.recipe.title).toBe('Chocolate Chip Cookies');
    });

    it('matches by normalized title (case/whitespace insensitive)', async () => {
      await createRecipe(TEST_USER_ID, token, { title: 'Grilled Salmon Salad' });

      const res = await request(app)
        .post('/api/recipes/check-duplicate')
        .set('Authorization', `Bearer ${token}`)
        .send({ title: '  grilled   SALMON salad ' })
        .expect(200);

      expect(res.body.duplicate).toBe(true);
      expect(res.body.matchedBy).toBe('title');
    });

    it('does not leak other users\' recipes', async () => {
      await createRecipe(OTHER_USER_ID, otherToken, {
        title: 'Private Casserole',
        sourceUrl: 'https://example.com/private',
      });

      const res = await request(app)
        .post('/api/recipes/check-duplicate')
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Private Casserole', sourceUrl: 'https://example.com/private' })
        .expect(200);

      expect(res.body.duplicate).toBe(false);
    });
  });

  describe('PUT /api/recipes/:id/repair', () => {
    it('repairs fields in place without re-importing', async () => {
      const id = await createRecipe(TEST_USER_ID, token, {
        title: 'Broken Import',
        sourceSnapshot: 'raw source text',
      });

      const res = await request(app)
        .put(`/api/recipes/${id}/repair`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Fixed Title',
          servings: 6,
          ingredients: [{ name: 'Flour', quantity: 2, unit: 'cups', order: 0 }],
          instructions: ['Mix', 'Bake'],
        })
        .expect(200);

      expect(res.body.title).toBe('Fixed Title');
      expect(res.body.servings).toBe(6);
      expect(res.body.ingredients).toHaveLength(1);
      expect(res.body.ingredients[0].name).toBe('Flour');
      expect(res.body.instructions).toEqual(['Mix', 'Bake']);
    });

    it('rejects an empty title', async () => {
      const id = await createRecipe(TEST_USER_ID, token, { title: 'Some Title' });

      const res = await request(app)
        .put(`/api/recipes/${id}/repair`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: '   ' })
        .expect(400);

      expect(res.body.error).toMatch(/title/i);
    });

    it('keeps the source snapshot for side-by-side review', async () => {
      const id = await createRecipe(TEST_USER_ID, token, {
        title: 'Snapshot Test',
        sourceSnapshot: '1 cup flour\n2 eggs\nMix well.',
      });

      const res = await request(app)
        .get(`/api/recipes/${id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(res.body.sourceSnapshot).toBe('1 cup flour\n2 eggs\nMix well.');
    });

    it('cannot repair another user\'s recipe', async () => {
      const id = await createRecipe(OTHER_USER_ID, otherToken, { title: 'Not Yours' });

      await request(app)
        .put(`/api/recipes/${id}/repair`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Hijacked' })
        .expect(404);
    });
  });

  describe('Failed-import retry queue', () => {
    it("lists the user's failed imports with clear error messages", async () => {
      const repo = AppDataSource.getRepository(FailedImport);
      await repo.save(
        repo.create({
          userId: TEST_USER_ID,
          sourceType: 'url',
          sourceRef: 'https://example.com/fail1',
          errorMessage: 'Could not read page',
          retryCount: 0,
        })
      );
      await repo.save(
        repo.create({
          userId: TEST_USER_ID,
          sourceType: 'text',
          sourceRef: 'some pasted text',
          errorMessage: 'Extraction failed',
          retryCount: 2,
        })
      );

      const res = await request(app)
        .get('/api/recipes/failed-imports')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(res.body).toHaveLength(2);
      // Order within the same second is not deterministic; assert content.
      const urlEntry = (res.body as FailedImport[]).find((e) => e.sourceType === 'url');
      const textEntry = (res.body as FailedImport[]).find((e) => e.sourceType === 'text');
      expect(urlEntry?.errorMessage).toBe('Could not read page');
      expect(urlEntry?.sourceRef).toBe('https://example.com/fail1');
      expect(textEntry?.errorMessage).toBe('Extraction failed');
      expect(textEntry?.retryCount).toBe(2);
    });

    it('does not list other users\' failed imports', async () => {
      const repo = AppDataSource.getRepository(FailedImport);
      await repo.save(
        repo.create({
          userId: OTHER_USER_ID,
          sourceType: 'url',
          sourceRef: 'https://example.com/other',
          errorMessage: 'Nope',
          retryCount: 0,
        })
      );

      const res = await request(app)
        .get('/api/recipes/failed-imports')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(res.body).toHaveLength(0);
    });

    it('dismisses a failed import', async () => {
      const repo = AppDataSource.getRepository(FailedImport);
      const entry = await repo.save(
        repo.create({
          userId: TEST_USER_ID,
          sourceType: 'url',
          sourceRef: 'https://example.com/dismiss',
          errorMessage: 'Gone soon',
          retryCount: 0,
        })
      );

      await request(app)
        .delete(`/api/recipes/failed-imports/${entry.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(204);

      const remaining = await repo.findOne({ where: { id: entry.id } });
      expect(remaining).toBeNull();
    });

    it('refuses to retry an image import (binary not stored)', async () => {
      const repo = AppDataSource.getRepository(FailedImport);
      const entry = await repo.save(
        repo.create({
          userId: TEST_USER_ID,
          sourceType: 'image',
          sourceRef: null,
          errorMessage: 'Vision failed',
          retryCount: 0,
        })
      );

      const res = await request(app)
        .post(`/api/recipes/failed-imports/${entry.id}/retry`)
        .set('Authorization', `Bearer ${token}`)
        .expect(400);

      expect(res.body.error).toMatch(/re-upload/i);
    });

    it('404s when retrying another user\'s failed import', async () => {
      const repo = AppDataSource.getRepository(FailedImport);
      const entry = await repo.save(
        repo.create({
          userId: OTHER_USER_ID,
          sourceType: 'url',
          sourceRef: 'https://example.com/theirs',
          errorMessage: 'Theirs',
          retryCount: 0,
        })
      );

      await request(app)
        .post(`/api/recipes/failed-imports/${entry.id}/retry`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });
  });

  describe('Review queue integration', () => {
    it('persists the confidence report for AI-generated imports', async () => {
      // Create a recipe flagged as AI-generated via the service path used by
      // imports (isAiGenerated), then confirm the report is persisted.
      const recipeRepo = AppDataSource.getRepository(Recipe);
      const recipe = recipeRepo.create({
        userId: TEST_USER_ID,
        title: 'AI Import',
        importStatus: RecipeImportStatus.REVIEW_REQUIRED,
        importConfidence: {
          status: RecipeImportStatus.REVIEW_REQUIRED,
          confidenceScore: 0.4,
          issues: [{ field: 'ingredients', reason: 'No ingredients extracted', severity: 'critical' }],
        },
        instructions: [],
      });
      const saved = await recipeRepo.save(recipe);

      const res = await request(app)
        .get('/api/recipes/review-queue')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const queued = (res.body as Recipe[]).find((r) => r.id === saved.id);
      expect(queued).toBeDefined();
      expect(queued?.importConfidence).toBeDefined();
      expect(queued?.importConfidence?.confidenceScore).toBe(0.4);
      expect(queued?.importConfidence?.issues[0].field).toBe('ingredients');
    });
  });
});