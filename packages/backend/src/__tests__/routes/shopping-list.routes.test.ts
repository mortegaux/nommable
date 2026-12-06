import request from 'supertest';
import { createApp } from '../../app';
import { createTestToken } from '../helpers/auth';
import { AppDataSource } from '../../db/data-source';
import { User } from '../../db/entities';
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
});