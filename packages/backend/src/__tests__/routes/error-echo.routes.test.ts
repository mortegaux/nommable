import request from 'supertest';
import { createApp } from '../../app';
import { createTestToken } from '../helpers/auth';
import { AppDataSource } from '../../db/data-source';
import { User, FeedbackReport } from '../../db/entities';
import { UserRole } from '@nommable/shared';
import { HomeAssistantService } from '../../services/home-assistant/home-assistant.service';

/**
 * Issue #130: controllers must never echo raw `error.message` to clients on
 * 500s — a generic message goes out, details are logged server-side.
 */
const app = createApp();
const USER_ID = 'bbbbbbbb-4444-4444-4444-000000000130';
// A marker that must never appear in any client response.
const SENTINEL = 'SENTIN…0130';

describe('500 responses never echo internal error text (#130)', () => {
  let token: string;

  beforeEach(async () => {
    // The per-test cleanup truncates BOTH the TypeORM tables and the auth
    // tables (session/user), so token and app-side user are recreated for
    // every test. The app-user row carries the role requireAdmin checks.
    token = createTestToken(USER_ID);
    const userRepo = AppDataSource.getRepository(User);
    const existing = await userRepo.findOne({ where: { id: USER_ID } });
    if (!existing) {
      await userRepo.save(
        userRepo.create({
          id: USER_ID,
          email: `echo-test-${USER_ID.slice(0, 8)}@test.com`,
          username: `echo-test-${USER_ID.slice(0, 8)}`,
          role: UserRole.ADMIN,
        })
      );
    } else {
      existing.role = UserRole.ADMIN;
      await userRepo.save(existing);
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('home-assistant endpoints return a generic error when the service throws', async () => {
    for (const method of [
      'getTonightsDinner',
      'getLowStock',
      'getExpiring',
      'getShoppingLists',
    ] as const) {
      jest
        .spyOn(HomeAssistantService.prototype, method)
        .mockRejectedValue(new Error(SENTINEL));
    }

    for (const path of ['tonights-dinner', 'low-stock', 'expiring', 'shopping-lists']) {
      const res = await request(app)
        .get(`/api/home-assistant/${path}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(500);
      expect(res.body.error).toBe('Internal server error');
      expect(JSON.stringify(res.body)).not.toContain(SENTINEL);
    }
  });

  it('feedback list returns a generic error when the repository throws', async () => {
    jest
      .spyOn(AppDataSource.getRepository(FeedbackReport), 'find')
      .mockRejectedValue(new Error(SENTINEL));

    const res = await request(app)
      .get('/api/feedback')
      .set('Authorization', `Bearer ${token}`)
      .expect(500);
    expect(res.body.error).toBe('Internal server error');
    expect(JSON.stringify(res.body)).not.toContain(SENTINEL);
  });

  it('taxonomy and pantry endpoints return a generic error when they throw', async () => {
    const { TaxonomyService } = await import(
      '../../services/taxonomy/taxonomy.service'
    );
    const { PantryService } = await import('../../services/pantry/pantry.service');
    jest
      .spyOn(TaxonomyService.prototype, 'getAll')
      .mockRejectedValue(new Error(SENTINEL));
    jest
      .spyOn(PantryService.prototype, 'getLowStockItems')
      .mockRejectedValue(new Error(SENTINEL));

    const taxonomyRes = await request(app)
      .get('/api/taxonomies')
      .set('Authorization', `Bearer ${token}`)
      .expect(500);
    expect(taxonomyRes.body.error).toBe('Internal server error');
    expect(JSON.stringify(taxonomyRes.body)).not.toContain(SENTINEL);

    const pantryRes = await request(app)
      .get('/api/pantry/low-stock')
      .set('Authorization', `Bearer ${token}`)
      .expect(500);
    expect(pantryRes.body.error).toBe('Internal server error');
    expect(JSON.stringify(pantryRes.body)).not.toContain(SENTINEL);
  });
});
