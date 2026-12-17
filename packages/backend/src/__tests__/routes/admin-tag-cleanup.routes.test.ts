/**
 * Tests for the admin tag-cleanup endpoints (issue #170): admin-only
 * dry-run report (GET) and apply (POST) for pre-#170 tag junk —
 * "<X> Cuisine" noise, case/whitespace duplicates, over-cap tags.
 */
import request from 'supertest';
import { createApp } from '../../app';
import { createTestToken } from '../helpers/auth';
import { AppDataSource } from '../../db/data-source';
import { Recipe, User } from '../../db/entities';
import { UserRole } from '@nommable/shared';
import { MAX_TAGS_PER_RECIPE } from '../../services/recipe/tag-normalization.service';

const app = createApp();

const ADMIN_ID = 'aaaaaaaa-1111-1111-1111-000000000170';
const USER_ID = 'bbbbbbbb-2222-2222-2222-000000000170';
const DIRTY_ID = 'cccccccc-3333-3333-3333-000000000170';

async function createTestUser(id: string, role: UserRole): Promise<void> {
  const userRepo = AppDataSource.getRepository(User);
  await userRepo
    .createQueryBuilder()
    .insert()
    .into(User)
    .values({
      id,
      email: `tag-cleanup-${id.slice(0, 8)}@test.com`,
      username: `tag-cleanup-user-${id.slice(0, 8)}`,
      role,
    })
    .orIgnore()
    .execute();
}

async function seedDirtyRecipe(): Promise<void> {
  await createTestUser(USER_ID, UserRole.USER);
  const recipeRepo = AppDataSource.getRepository(Recipe);
  await recipeRepo.save(
    recipeRepo.create({
      id: DIRTY_ID,
      userId: USER_ID,
      title: 'Tag Cleanup Fixture',
      tags: [
        'Olive Oil Cuisine',
        'vegetarian',
        'Vegetarian',
        ...Array.from({ length: 11 }, (_, i) => `extra-${i}`),
      ],
    })
  );
}

describe('admin tag-cleanup routes (issue #170)', () => {
  beforeEach(seedDirtyRecipe);

  it('GET requires a session and admin role', async () => {
    await request(app).get('/api/admin/tag-cleanup').expect(401);
    const userToken = createTestToken(USER_ID);
    await request(app)
      .get('/api/admin/tag-cleanup')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
  });

  it('POST requires a session and admin role', async () => {
    await request(app).post('/api/admin/tag-cleanup').expect(401);
    const userToken = createTestToken(USER_ID);
    await request(app)
      .post('/api/admin/tag-cleanup')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
  });

  it('GET returns the dry-run report without modifying rows', async () => {
    await createTestUser(ADMIN_ID, UserRole.ADMIN);
    const adminToken = createTestToken(ADMIN_ID);

    const res = await request(app)
      .get('/api/admin/tag-cleanup')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(res.body.recipesChanged).toBe(1);
    // 14 in, 12 out: junk "Olive Oil Cuisine" + duplicate "Vegetarian"
    expect(res.body.tagsRemoved).toBe(2);
    expect(res.body.candidates[0].recipeId).toBe(DIRTY_ID);
    expect(res.body.candidates[0].after).toHaveLength(MAX_TAGS_PER_RECIPE);

    // dry run: row unchanged
    const row = await AppDataSource.getRepository(Recipe).findOneByOrFail({ id: DIRTY_ID });
    expect(row.tags).toHaveLength(14);
  });

  it('POST cleans tags and is idempotent', async () => {
    await createTestUser(ADMIN_ID, UserRole.ADMIN);
    const adminToken = createTestToken(ADMIN_ID);

    const res = await request(app)
      .post('/api/admin/tag-cleanup')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(res.body.recipesChanged).toBe(1);
    expect(res.body.repaired).toBe(1);

    const row = await AppDataSource.getRepository(Recipe).findOneByOrFail({ id: DIRTY_ID });
    expect(row.tags).toHaveLength(MAX_TAGS_PER_RECIPE);
    expect(row.tags!.some((t: string) => /\bcuisine$/i.test(t))).toBe(false);

    const again = await request(app)
      .post('/api/admin/tag-cleanup')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(again.body.recipesChanged).toBe(0);
    expect(again.body.repaired).toBe(0);
  });
});