import { Response } from 'express';
import { AuthRequest } from '../middleware';
import { AppDataSource } from '../../db/data-source';
import { User } from '../../db/entities/User';
import { coordinatorClient, CoordinatorError } from '../../services/coordinator/coordinator.client';
import { logger } from '../../utils/logger';

export class BillingController {
  async getStatus(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.userId;
      if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      if (!coordinatorClient.isConfigured()) {
        res.json({
          coordinatorConfigured: false,
          account: null,
          plans: [],
        });
        return;
      }

      const [account, plans] = await Promise.all([
        coordinatorClient.getAccount(userId),
        coordinatorClient.getPlans(),
      ]);

      res.json({
        coordinatorConfigured: true,
        account,
        plans,
      });
    } catch (err) {
      this.handleError(res, err, 'Failed to fetch billing status');
    }
  }

  async getLedger(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.userId;
      if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      if (!coordinatorClient.isConfigured()) {
        res.json({ entries: [] });
        return;
      }

      const limit = Math.min(Math.max(parseInt(String(req.query.limit || '25'), 10) || 25, 1), 100);
      const entries = await coordinatorClient.getLedger(userId, limit);
      res.json({ entries });
    } catch (err) {
      this.handleError(res, err, 'Failed to fetch credit ledger');
    }
  }

  async createCheckout(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.userId;
      if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      const { planId, successUrl, cancelUrl } = req.body as {
        planId?: string;
        successUrl?: string;
        cancelUrl?: string;
      };

      if (!planId || !successUrl || !cancelUrl) {
        res.status(400).json({ error: 'planId, successUrl, and cancelUrl are required' });
        return;
      }

      const userRepo = AppDataSource.getRepository(User);
      const user = await userRepo.findOne({ where: { id: userId } });

      const session = await coordinatorClient.createCheckoutSession({
        externalUserId: userId,
        email: user?.email || undefined,
        planId,
        successUrl,
        cancelUrl,
      });

      res.status(201).json(session);
    } catch (err) {
      this.handleError(res, err, 'Failed to create checkout session');
    }
  }

  async createPortal(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.userId;
      if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      const { returnUrl } = req.body as { returnUrl?: string };
      if (!returnUrl) {
        res.status(400).json({ error: 'returnUrl is required' });
        return;
      }

      const portal = await coordinatorClient.createPortalSession({
        externalUserId: userId,
        returnUrl,
      });

      res.json(portal);
    } catch (err) {
      this.handleError(res, err, 'Failed to create billing portal session');
    }
  }

  private handleError(res: Response, err: unknown, fallbackMessage: string): void {
    if (err instanceof CoordinatorError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    logger.error({ err }, fallbackMessage);
    res.status(500).json({ error: fallbackMessage });
  }
}
