import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { ApiTokenService } from '../../services/auth/api-token.service';
import { logger } from '../../utils/logger';

export class ApiTokenController {
  static async list(req: AuthRequest, res: Response) {
    try {
      const tokens = await ApiTokenService.listTokens(req.userId!);
      return res.json({ tokens });
    } catch (error) {
      logger.error({ err: error, userId: req.userId }, 'Failed to list API tokens');
      return res.status(500).json({ error: 'Failed to list API tokens' });
    }
  }

  static async create(req: AuthRequest, res: Response) {
    try {
      const { name, expiresInDays, scope } = req.body ?? {};
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Token name is required' });
      }
      if (name.trim().length > 100) {
        return res.status(400).json({ error: 'Token name must be 100 characters or less' });
      }
      if (
        expiresInDays !== undefined &&
        expiresInDays !== null &&
        (typeof expiresInDays !== 'number' || !Number.isFinite(expiresInDays) || expiresInDays <= 0)
      ) {
        return res.status(400).json({ error: 'expiresInDays must be a positive number' });
      }
      if (scope !== undefined && scope !== null && scope !== 'full' && scope !== 'feed') {
        return res.status(400).json({ error: 'Token scope must be "full" or "feed"' });
      }

      const result = await ApiTokenService.createToken(
        req.userId!,
        name,
        expiresInDays,
        scope === 'feed' ? 'feed' : 'full'
      );
      return res.status(201).json(result);
    } catch (error) {
      logger.error({ err: error, userId: req.userId }, 'Failed to create API token');
      return res.status(500).json({ error: 'Failed to create API token' });
    }
  }

  static async revoke(req: AuthRequest, res: Response) {
    try {
      const { id } = req.params;
      if (!id) {
        return res.status(400).json({ error: 'Token ID is required' });
      }
      const revoked = await ApiTokenService.revokeToken(req.userId!, id);
      if (!revoked) {
        return res.status(404).json({ error: 'API token not found' });
      }
      return res.json({ message: 'API token revoked' });
    } catch (error) {
      logger.error({ err: error, userId: req.userId, tokenId: req.params.id }, 'Failed to revoke API token');
      return res.status(500).json({ error: 'Failed to revoke API token' });
    }
  }
}
