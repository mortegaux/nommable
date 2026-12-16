import crypto from 'node:crypto';
import { IsNull } from 'typeorm';
import { AppDataSource } from '../../db/data-source';
import { ApiToken, ApiTokenScope, User } from '../../db/entities';
import { logger } from '../../utils/logger';

const TOKEN_PREFIX = 'nom_';
const VALID_SCOPES: readonly ApiTokenScope[] = ['full', 'feed'];

export interface ApiTokenPublic {
  id: string;
  name: string;
  tokenPrefix: string;
  scope: ApiTokenScope;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function toPublic(record: ApiToken): ApiTokenPublic {
  return {
    id: record.id,
    name: record.name,
    tokenPrefix: record.tokenPrefix,
    scope: record.scope === 'feed' ? 'feed' : 'full',
    lastUsedAt: record.lastUsedAt ?? null,
    expiresAt: record.expiresAt ?? null,
    revokedAt: record.revokedAt ?? null,
    createdAt: record.createdAt,
  };
}

export class ApiTokenService {
  static isApiTokenFormat(rawToken: string): boolean {
    return rawToken.startsWith(TOKEN_PREFIX) && rawToken.length > TOKEN_PREFIX.length + 8;
  }

  static async createToken(
    userId: string,
    name: string,
    expiresInDays?: number | null,
    scope: ApiTokenScope = 'full'
  ): Promise<{ token: string; record: ApiTokenPublic }> {
    const trimmedName = name.trim();
    if (!trimmedName) {
      throw new Error('Token name is required');
    }
    if (!VALID_SCOPES.includes(scope)) {
      throw new Error('Token scope must be "full" or "feed"');
    }

    const rawToken = `${TOKEN_PREFIX}${crypto.randomBytes(32).toString('hex')}`;
    const tokenPrefix = rawToken.slice(0, 12);
    const tokenHash = hashToken(rawToken);

    let expiresAt: Date | null = null;
    if (typeof expiresInDays === 'number' && expiresInDays > 0) {
      expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
    }

    const repo = AppDataSource.getRepository(ApiToken);
    const entity = repo.create({
      userId,
      name: trimmedName,
      tokenPrefix,
      tokenHash,
      scope,
      expiresAt,
    });
    const saved = await repo.save(entity);

    return { token: rawToken, record: toPublic(saved) };
  }

  static async listTokens(userId: string): Promise<ApiTokenPublic[]> {
    const repo = AppDataSource.getRepository(ApiToken);
    const rows = await repo.find({
      where: { userId, revokedAt: IsNull() },
      order: { createdAt: 'DESC' },
    });
    return rows.map(toPublic);
  }

  static async revokeToken(userId: string, tokenId: string): Promise<boolean> {
    const repo = AppDataSource.getRepository(ApiToken);
    const existing = await repo.findOne({
      where: { id: tokenId, userId, revokedAt: IsNull() },
    });
    if (!existing) {
      return false;
    }
    existing.revokedAt = new Date();
    await repo.save(existing);
    return true;
  }

  /**
   * Verify a raw token. When `expectedScope` is provided, the token must
   * carry exactly that scope (audit finding M-4): full-scope tokens must
   * not be accepted by feed-only routes, and feed tokens must not unlock
   * the general API.
   */
  static async verifyToken(
    rawToken: string,
    expectedScope?: ApiTokenScope
  ): Promise<User | null> {
    if (!this.isApiTokenFormat(rawToken)) {
      return null;
    }
    const tokenHash = hashToken(rawToken);
    const repo = AppDataSource.getRepository(ApiToken);
    const record = await repo.findOne({
      where: { tokenHash },
      relations: ['user'],
    });

    if (!record || record.revokedAt) {
      return null;
    }
    if (record.expiresAt && record.expiresAt.getTime() <= Date.now()) {
      return null;
    }
    if (!record.user) {
      return null;
    }
    if (expectedScope) {
      const recordScope: ApiTokenScope = record.scope === 'feed' ? 'feed' : 'full';
      if (recordScope !== expectedScope) {
        return null;
      }
    }

    // Best-effort update of lastUsedAt without blocking the API response.
    repo
      .update({ id: record.id }, { lastUsedAt: new Date() })
      .catch((err) => logger.warn({ err, tokenId: record.id }, 'Failed to update token lastUsedAt'));

    return record.user;
  }
}
