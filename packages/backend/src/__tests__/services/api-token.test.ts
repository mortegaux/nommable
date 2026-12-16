import * as entities from '../../db/entities';
import { AppDataSource } from '../../db/data-source';
import { ApiTokenService } from '../../services/auth/api-token.service';
import { authMiddleware, AuthRequest } from '../../api/middleware/auth';
import { UserRole } from '@nommable/shared';
import type { ApiTokenScope } from '../../db/entities';
import type { Response } from 'express';

describe('ApiTokenService & authMiddleware (#109)', () => {
  async function createTestUser(): Promise<string> {
    const userRepo = AppDataSource.getRepository(entities.User);
    const user = userRepo.create({
      email: `token-user-${Date.now()}-${Math.random()}@example.com`,
      username: `tokenuser_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      role: UserRole.USER,
    });
    const saved = await userRepo.save(user);
    return saved.id;
  }

  it('creates a prefixed token, stores only its SHA-256 hash, and verifies it', async () => {
    const userId = await createTestUser();
    const { token, record } = await ApiTokenService.createToken(userId, 'Home Assistant', 30);
    expect(token.startsWith('nom_')).toBe(true);
    expect(record.name).toBe('Home Assistant');
    expect(record.tokenPrefix).toBe(token.slice(0, 12));
    expect((record as unknown as Record<string, unknown>).tokenHash).toBeUndefined();

    const verifiedUser = await ApiTokenService.verifyToken(token);
    expect(verifiedUser?.id).toBe(userId);
  });

  it('authenticates requests via Authorization: Bearer nom_... and rejects revoked tokens', async () => {
    const userId = await createTestUser();
    const { token, record } = await ApiTokenService.createToken(userId, 'CLI Script');

    const req = {
      headers: { authorization: `Bearer ${token}` },
      get: () => undefined,
      // denyRequest drains the request stream before answering 401s; a
      // bodiless request is fully received, so it can respond immediately.
      resume: jest.fn(),
      complete: true,
    } as unknown as AuthRequest;
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    } as unknown as Response;
    const next = jest.fn();

    await authMiddleware(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.userId).toBe(userId);

    const revoked = await ApiTokenService.revokeToken(userId, record.id);
    expect(revoked).toBe(true);

    const next2 = jest.fn();
    await authMiddleware(req, res, next2);
    expect(next2).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('rejects expired tokens', async () => {
    const userId = await createTestUser();
    const { token, record } = await ApiTokenService.createToken(userId, 'Expired');
    const repo = AppDataSource.getRepository(entities.ApiToken);
    await repo.update({ id: record.id }, { expiresAt: new Date(Date.now() - 10_000) });

    const verified = await ApiTokenService.verifyToken(token);
    expect(verified).toBeNull();
  });

  it('defaults new tokens to full scope and exposes scope publicly', async () => {
    const userId = await createTestUser();
    const { record } = await ApiTokenService.createToken(userId, 'Default scope');
    expect(record.scope).toBe('full');
  });

  // M-4 regression: scopes are enforced at verification time — a feed token
  // must not unlock the general API, and a full token must not be accepted
  // where a feed token is required.
  it('enforces scope on verifyToken', async () => {
    const userId = await createTestUser();
    const { token: fullToken } = await ApiTokenService.createToken(userId, 'Full');
    const { token: feedToken, record: feedRecord } = await ApiTokenService.createToken(
      userId,
      'Feed',
      undefined,
      'feed'
    );
    expect(feedRecord.scope).toBe('feed');

    expect((await ApiTokenService.verifyToken(fullToken, 'full'))?.id).toBe(userId);
    expect(await ApiTokenService.verifyToken(fullToken, 'feed')).toBeNull();

    expect((await ApiTokenService.verifyToken(feedToken, 'feed'))?.id).toBe(userId);
    expect(await ApiTokenService.verifyToken(feedToken, 'full')).toBeNull();

    // No expected scope → any valid token verifies (backward compatible).
    expect((await ApiTokenService.verifyToken(feedToken))?.id).toBe(userId);
  });

  it('rejects invalid scopes at creation', async () => {
    const userId = await createTestUser();
    await expect(
      ApiTokenService.createToken(userId, 'Bad', undefined, 'admin' as ApiTokenScope)
    ).rejects.toThrow(/scope/i);
  });

  it('authMiddleware rejects feed-scoped tokens', async () => {
    const userId = await createTestUser();
    const { token } = await ApiTokenService.createToken(userId, 'Feed', undefined, 'feed');

    const req = {
      headers: { authorization: `Bearer ${token}` },
      get: () => undefined,
      resume: jest.fn(),
      complete: true,
    } as unknown as AuthRequest;
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    } as unknown as Response;
    const next = jest.fn();

    await authMiddleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });
});
