/**
 * Tests for the admin ingredient-repair endpoints (issue #174): admin-only
 * dry-run report (GET) and apply (POST) for ingredients corrupted by the
 * pre-fix scraper parser (#171).
 */
import request from 'supertest';
import { createApp } from '../../app';
import { createTestToken } from '../helpers/auth';
import { AppDataSource } from '../../db/data-source';
import { Ingredient, Recipe, User } from '../../db/entities';
import { UserRole } from '@nommable/shared';

const app = createApp();

const ADMIN_ID = 'aaaaaaaa-1111-1111-1111-000000000174';
const USER_ID = 'bbbbbbbb-2222-2222-2222-000000000174';
const RECIPE_ID = 'cccccccc-3333-3333-3333-000000000174';
const CORRUPT_ID = 'dddddddd-4444-4444-4444-000000000174';

async function createTestUser(id: string, role: UserRole): Promise<void> {
  const userRepo = AppDataSource.getRepository(User);
  await userRepo
    .createQueryBuilder()
    .insert()
    .into(User)
    .values({
      id,
      email: `repair-routes-${id.slice(0, 8)}@test.com`,
      username: `repair-routes-user-${id.slice(0, 8)}`,
      role,
    })
    .orIgnore()
    .execute();
}

async function seedCorruptedIngredient(): Promise<void> {
  await createTestUser(USER_ID, UserRole.USER);
  const recipeRepo = AppDataSource.getRepository(Recipe);
  await recipeRepo.save(
    recipeRepo.create({ id: RECIPE_ID, userId: USER_ID, title: 'Repair Routes Fixture' })
  );
  const ingredientRepo = AppDataSource.getRepository(Ingredient);
  await ingredientRepo.save(
    ingredientRepo.create({
      id: CORRUPT_ID,
      recipeId: RECIPE_ID,
      quantity: 2,
      unit: 'clove',
      name: 's garlic',
      originalText: '2 cloves garlic, minced',
      order: 0,
    })
  );
}

describe('admin ingredient-repair routes (issue #174)', () => {
  beforeEach(seedCorruptedIngredient);

  it('GET requires a session and admin role', async () => {
    await request(app).get('/api/admin/ingredient-repair').expect(401);
    const userToken = createTestToken(USER_ID);
    await request(app)
      .get('/api/admin/ingredient-repair')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
  });

  it('POST requires a session and admin role', async () => {
    await request(app).post('/api/admin/ingredient-repair').expect(401);
    const userToken = createTestToken(USER_ID);
    await request(app)
      .post('/api/admin/ingredient-repair')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
  });

  it('GET returns the dry-run report without modifying rows', async () => {
    await createTestUser(ADMIN_ID, UserRole.ADMIN);
    const adminToken = createTestToken(ADMIN_ID);

    const res = await request(app)
      .get('/api/admin/ingredient-repair')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(res.body.scanned).toBe(1);
    expect(res.body.corrupted).toBe(1);
    expect(res.body.candidates[0]).toMatchObject({
      id: CORRUPT_ID,
      unit: 'clove',
      name: 's garlic',
      proposed: { unit: 'cloves', name: 'garlic', notes: 'minced' },
    });

    // dry run: row unchanged
    const ingredientRepo = AppDataSource.getRepository(Ingredient);
    const row = await ingredientRepo.findOneByOrFail({ id: CORRUPT_ID });
    expect(row.unit).toBe('clove');
    expect(row.name).toBe('s garlic');
  });

  it('POST repairs the corrupted rows and is idempotent', async () => {
    await createTestUser(ADMIN_ID, UserRole.ADMIN);
    const adminToken = createTestToken(ADMIN_ID);

    const res = await request(app)
      .post('/api/admin/ingredient-repair')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(res.body.corrupted).toBe(1);
    expect(res.body.repaired).toBe(1);

    const ingredientRepo = AppDataSource.getRepository(Ingredient);
    const row = await ingredientRepo.findOneByOrFail({ id: CORRUPT_ID });
    expect(row.unit).toBe('cloves');
    expect(row.name).toBe('garlic');
    expect(row.notes).toBe('minced');
    expect(row.originalText).toBe('2 cloves garlic, minced');

    const again = await request(app)
      .post('/api/admin/ingredient-repair')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(again.body.corrupted).toBe(0);
    expect(again.body.repaired).toBe(0);
  });
});