/**
 * Route-level tests for the default-landing-page preference (issue #178):
 * PUT persists allowlisted values, rejects others with 400, GET returns
 * the stored value.
 */
import request from 'supertest';
import { createApp } from '../../app';
import { createTestToken } from '../helpers/auth';
import { AppDataSource } from '../../db/data-source';
import { User } from '../../db/entities';
import { UserRole } from '@nommable/shared';

const app = createApp();

const USER_ID = 'eeeeeeee-5555-5555-5555-000000000178';

async function seedUser(): Promise<void> {
  const userRepo = AppDataSource.getRepository(User);
  await userRepo
    .createQueryBuilder()
    .insert()
    .into(User)
    .values({
      id: USER_ID,
      email: `landing-routes-${USER_ID.slice(0, 8)}@test.com`,
      username: 'landing-routes-user',
      role: UserRole.USER,
    })
    .orIgnore()
    .execute();
}

describe('preferences landing-page routes (issue #178)', () => {
  beforeEach(seedUser);

  it('PUT persists an allowlisted landing page; GET returns it', async () => {
    const token = createTestToken(USER_ID);

    const put = await request(app)
      .put('/api/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ defaultLandingPage: 'shopping-lists' })
      .expect(200);
    expect(put.body.defaultLandingPage).toBe('shopping-lists');

    const get = await request(app)
      .get('/api/preferences')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(get.body.defaultLandingPage).toBe('shopping-lists');
  });

  it('PUT rejects a non-allowlisted landing page with 400', async () => {
    const token = createTestToken(USER_ID);

    const res = await request(app)
      .put('/api/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ defaultLandingPage: 'not-a-route' })
      .expect(400);
    expect(res.body.error).toMatch(/Invalid defaultLandingPage/);
  });

  it('PUT clears the landing page with null', async () => {
    const token = createTestToken(USER_ID);

    await request(app)
      .put('/api/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ defaultLandingPage: 'pantry' })
      .expect(200);

    const cleared = await request(app)
      .put('/api/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ defaultLandingPage: null })
      .expect(200);
    expect(cleared.body.defaultLandingPage).toBeNull();
  });
});