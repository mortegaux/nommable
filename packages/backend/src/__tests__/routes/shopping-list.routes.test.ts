import request from 'supertest';
import { createApp } from '../../app';
import { createTestToken } from '../helpers/auth';
import { AppDataSource } from '../../db/data-source';
import { User, Recipe } from '../../db/entities';
import { UserRole } from '@nommable/shared';

const app = createApp();
const TEST_USER_ID = 'cccccccc-3333-3333-3333-000000000099';
const OTHER_USER_ID = 'dddddddd-4444-4444-4444-0000000000aa';

async function createTestUser(id: string): Promise<void> {
  const userRepo = AppDataSource.getRepository(User);
  await userRepo
    .createQueryBuilder()
    .insert()
    .into(User)
    .values({
      id,
      email: `shopping-test-${id.slice(0, 8)}@test.com`,
      username: `shopping-user-${id.slice(0, 8)}`,
      role: UserRole.USER,
    })
    .orIgnore()
    .execute();
}

describe('Shopping List API Routes', () => {
  let token: string;
  let otherToken: string;

  beforeEach(async () => {
    await createTestUser(TEST_USER_ID);
    await createTestUser(OTHER_USER_ID);
    token = createTestToken(TEST_USER_ID);
    otherToken = createTestToken(OTHER_USER_ID);
  });

  describe('Add item to an existing list (#82 one-tap actions)', () => {
    it('appends an item without disturbing existing ones', async () => {
      const createRes = await request(app)
        .post('/api/shopping-lists')
        .set('Authorization', `Bearer ${token}`)
        .send({
          name: 'Weekly Run',
          items: [{ name: 'Eggs', quantity: 1, unit: 'dozen', checked: false, order: 0 }],
        })
        .expect(201);

      const listId = createRes.body.id;

      const addRes = await request(app)
        .post(`/api/shopping-lists/${listId}/items`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Milk', quantity: 2, unit: 'gallon' })
        .expect(201);

      expect(addRes.body.items).toHaveLength(2);
      const milk = addRes.body.items.find((i: { name: string }) => i.name === 'Milk');
      expect(milk).toBeDefined();
      expect(milk.quantity).toBe(2);
      expect(milk.checked).toBe(false);
      // Existing item untouched
      const eggs = addRes.body.items.find((i: { name: string }) => i.name === 'Eggs');
      expect(eggs.quantity).toBe(1);
    });

    it('merges quantity when the same normalized name is already on the list', async () => {
      const createRes = await request(app)
        .post('/api/shopping-lists')
        .set('Authorization', `Bearer ${token}`)
        .send({
          name: 'Merge List',
          items: [{ name: 'Milk', quantity: 1, unit: 'gallon', checked: false, order: 0 }],
        })
        .expect(201);

      const addRes = await request(app)
        .post(`/api/shopping-lists/${createRes.body.id}/items`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'milk', quantity: 1, unit: 'gallon' })
        .expect(201);

      const milks = addRes.body.items.filter((i: { name: string }) => i.name.toLowerCase() === 'milk');
      expect(milks).toHaveLength(1);
      expect(milks[0].quantity).toBe(2);
    });

    it('allows another household member to add to a shared list', async () => {
      // Household app: shopping lists are shared across users by default
      // (sharedShoppingLists setting, on by default), so a second household
      // member may append items. Ownership still gates private mutations
      // elsewhere; this endpoint intentionally follows the shared-list model.
      const createRes = await request(app)
        .post('/api/shopping-lists')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Shared List', items: [] })
        .expect(201);

      await request(app)
        .post(`/api/shopping-lists/${createRes.body.id}/items`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ name: 'Butter', quantity: 1, unit: 'piece' })
        .expect(201);
    });

    it('requires authentication', async () => {
      await request(app)
        .post('/api/shopping-lists/whatever/items')
        .send({ name: 'Nope', quantity: 1, unit: 'piece' })
        .expect(401);
    });
  });

  describe('Recipe provenance (#22)', () => {
    async function seedRecipe(userId: string, title: string): Promise<Recipe> {
      const recipeRepo = AppDataSource.getRepository(Recipe);
      return recipeRepo.save(recipeRepo.create({ userId, title, isAiGenerated: false }));
    }

    it('records every source recipe on a merged item', async () => {
      const recipeA = await seedRecipe(TEST_USER_ID, 'Chili Night');
      const recipeB = await seedRecipe(TEST_USER_ID, 'Taco Tuesday');

      const createRes = await request(app)
        .post('/api/shopping-lists')
        .set('Authorization', `Bearer ${token}`)
        .send({
          name: 'Provenance List',
          items: [
            { name: 'Onion', quantity: 2, unit: 'piece', recipeId: recipeA.id, order: 0 },
            { name: 'onion', quantity: 3, unit: 'piece', recipeId: recipeB.id, order: 1 },
          ],
        })
        .expect(201);

      // Same normalized name + compatible units => one merged line
      expect(createRes.body.items).toHaveLength(1);
      const item = createRes.body.items[0];
      expect(item.quantity).toBe(5);
      expect(item.sources).toHaveLength(2);
      expect(
        item.sources.map((s: { recipeId: string }) => s.recipeId).sort()
      ).toEqual([recipeA.id, recipeB.id].sort());
      expect(
        item.sources.map((s: { name?: string }) => s.name).sort()
      ).toEqual(['Chili Night', 'Taco Tuesday']);
    });

    it('grows provenance when an item is added from another recipe', async () => {
      const recipeA = await seedRecipe(TEST_USER_ID, 'Chili Night');
      const recipeB = await seedRecipe(TEST_USER_ID, 'Taco Tuesday');

      const createRes = await request(app)
        .post('/api/shopping-lists')
        .set('Authorization', `Bearer ${token}`)
        .send({
          name: 'Provenance List 2',
          items: [{ name: 'Onion', quantity: 2, unit: 'piece', recipeId: recipeA.id, order: 0 }],
        })
        .expect(201);

      const addRes = await request(app)
        .post(`/api/shopping-lists/${createRes.body.id}/items`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'onion', quantity: 3, unit: 'piece', recipeId: recipeB.id })
        .expect(201);

      const onion = addRes.body.items.find((i: { name: string }) => i.name === 'Onion');
      expect(onion.quantity).toBe(5);
      expect(onion.sources).toHaveLength(2);
      expect(
        onion.sources.map((s: { recipeId: string }) => s.recipeId).sort()
      ).toEqual([recipeA.id, recipeB.id].sort());
    });
  });
});