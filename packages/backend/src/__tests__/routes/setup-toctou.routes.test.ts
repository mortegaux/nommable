import request from 'supertest';
import { createApp } from '../../app';
import { AppDataSource } from '../../db/data-source';
import { User } from '../../db/entities';
import { UserRole } from '@nommable/shared';

/**
 * Issue #130: the setup endpoint's admin-count check and admin creation must
 * be atomic — two concurrent first-boot requests could both pass the check
 * and create duplicate admins.
 *
 * The natural race window is tiny in a single-threaded test environment, so
 * it is reproduced deterministically: the first request's admin-count query
 * is held open until the second request has run its own check too (or a
 * timeout fires, which is what happens when the setup lock is working —
 * the second request cannot check until the first finishes). Without the
 * lock both requests proceed with a stale zero count and two admins are
 * created; with it, the second request waits, re-checks, sees the admin,
 * and gets a 403.
 */
const app = createApp();

describe('Setup completion is atomic under concurrency (#130)', () => {
  it('creates exactly one admin when two first-boot requests race', async () => {
    // Sanity: the instance still needs setup.
    const statusBefore = await request(app).get('/api/setup/status');
    expect(statusBefore.status).toBe(200);
    expect(statusBefore.body.needsSetup).toBe(true);

    const userRepo = AppDataSource.getRepository(User);
    const originalCount = userRepo.count.bind(userRepo);
    let countCalls = 0;
    let releaseFirstCount!: () => void;
    const firstCountGate = new Promise<void>((resolve) => {
      releaseFirstCount = resolve;
    });

    const countSpy = jest
      .spyOn(userRepo, 'count')
      .mockImplementation(async (options?: Parameters<typeof userRepo.count>[0]) => {
        countCalls += 1;
        if (countCalls === 1) {
          // Hold request A's check until request B has checked too (the
          // TOCTOU window), or until the timeout proves B never will
          // (because the setup lock is holding it back).
          await Promise.race([
            firstCountGate,
            new Promise((resolve) => setTimeout(resolve, 300)),
          ]);
        }
        if (countCalls === 2) {
          releaseFirstCount();
        }
        return originalCount(options);
      });

    const bodyA = {
      admin: { username: 'firstadmin', password: 'password-one-123' },
      smtp: { skipped: true },
      ai: { enabled: false },
    };
    const bodyB = {
      admin: { username: 'secondadmin', password: 'password-two-123' },
      smtp: { skipped: true },
      ai: { enabled: false },
    };

    const [resA, resB] = await Promise.all([
      request(app).post('/api/setup/complete').send(bodyA),
      request(app).post('/api/setup/complete').send(bodyB),
    ]);

    countSpy.mockRestore();

    // One wins with 201, the other is refused with 403 — never two admins.
    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([201, 403]);

    const adminCount = await originalCount({ where: { role: UserRole.ADMIN } });
    expect(adminCount).toBe(1);

    const loser = resA.status === 403 ? resA : resB;
    expect(loser.body.error).toMatch(/already been completed/i);
  });
});
