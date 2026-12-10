import { Response, NextFunction } from 'express';
import { AuthRequest, AppError } from '../middleware';
import { RecipeShareService } from '../../services/recipe/recipe-share.service';

export class RecipeShareController {
  private shareService = new RecipeShareService();

  /** POST /api/recipes/:id/shares - create a public share link (owner only). */
  async create(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const body = req.body ?? {};
      const { maxAccesses, expiresAt } = body;

      if (maxAccesses !== undefined && maxAccesses !== null) {
        if (
          typeof maxAccesses !== 'number' ||
          !Number.isInteger(maxAccesses) ||
          maxAccesses < 1
        ) {
          throw new AppError(400, 'maxAccesses must be a positive integer');
        }
      }

      let expiration: Date | undefined;
      if (expiresAt !== undefined && expiresAt !== null && expiresAt !== '') {
        expiration = new Date(expiresAt);
        if (Number.isNaN(expiration.getTime())) {
          throw new AppError(400, 'expiresAt must be a valid date');
        }
      }

      const share = await this.shareService.createShareLink(req.params.id, req.userId!, {
        maxAccesses: maxAccesses ?? undefined,
        expiresAt: expiration,
      });

      res.status(201).json({
        id: share.id,
        token: share.token,
        // Relative SPA path; the client builds the absolute URL so the
        // response never depends on a spoofable Host header.
        shareUrl: `/recipes/share/${share.token}`,
        maxAccesses: share.maxAccesses ?? null,
        expiresAt: share.expiresAt ? share.expiresAt.toISOString() : null,
        accessCount: share.accessCount,
        createdAt: share.createdAt.toISOString(),
      });
    } catch (error) {
      next(error);
    }
  }

  /** GET /api/recipes/:id/shares - list links with view counts (owner only). */
  async list(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const shares = await this.shareService.listSharesForRecipe(req.params.id, req.userId!);
      res.json({ shares });
    } catch (error) {
      next(error);
    }
  }

  /** DELETE /api/recipes/shares/:shareId - soft-revoke a link (owner only). */
  async revoke(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      await this.shareService.revokeShare(req.params.shareId, req.userId!);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/recipes/share/:token - public read-only guest view (issue #29).
   *
   * Invalid, expired, revoked, and exhausted links all return the same 404
   * so the route reveals nothing about which links exist. Tokens are 256-bit
   * random, so enumeration is infeasible; the global API limiter still
   * applies per IP.
   */
  async getGuestRecipe(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const view = await this.shareService.redeemShare(req.params.token);
      if (!view) {
        throw new AppError(404, 'This share link is no longer available');
      }
      res.json(view);
    } catch (error) {
      next(error);
    }
  }
}