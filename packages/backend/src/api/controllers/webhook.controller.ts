import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { WEBHOOK_EVENTS, WebhookService } from '../../services/webhook/webhook.service';
import { logger } from '../../utils/logger';

export class WebhookController {
  static async list(req: AuthRequest, res: Response) {
    try {
      const webhooks = await WebhookService.listWebhooks(req.userId!);
      return res.json({ webhooks, availableEvents: WEBHOOK_EVENTS });
    } catch (error) {
      logger.error({ err: error, userId: req.userId }, 'Failed to list webhooks');
      return res.status(500).json({ error: 'Failed to list webhooks' });
    }
  }

  static async create(req: AuthRequest, res: Response) {
    try {
      const { name, url, events } = req.body ?? {};
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Webhook name is required' });
      }
      if (typeof url !== 'string' || !url.trim()) {
        return res.status(400).json({ error: 'Webhook URL is required' });
      }
      if (!Array.isArray(events) || events.length === 0) {
        return res.status(400).json({ error: 'At least one event is required' });
      }

      const result = await WebhookService.createWebhook(req.userId!, { name, url, events });
      return res.status(201).json(result);
    } catch (error) {
      if (error instanceof Error && error.message.includes('Webhook')) {
        return res.status(400).json({ error: error.message });
      }
      logger.error({ err: error, userId: req.userId }, 'Failed to create webhook');
      return res.status(500).json({ error: 'Failed to create webhook' });
    }
  }

  static async update(req: AuthRequest, res: Response) {
    try {
      const updated = await WebhookService.updateWebhook(req.userId!, req.params.id, req.body ?? {});
      if (!updated) {
        return res.status(404).json({ error: 'Webhook not found' });
      }
      return res.json({ webhook: updated });
    } catch (error) {
      if (error instanceof Error && (error.message.includes('Webhook') || error.message.includes('event'))) {
        return res.status(400).json({ error: error.message });
      }
      logger.error({ err: error, userId: req.userId }, 'Failed to update webhook');
      return res.status(500).json({ error: 'Failed to update webhook' });
    }
  }

  static async remove(req: AuthRequest, res: Response) {
    try {
      const deleted = await WebhookService.deleteWebhook(req.userId!, req.params.id);
      if (!deleted) {
        return res.status(404).json({ error: 'Webhook not found' });
      }
      return res.json({ message: 'Webhook deleted' });
    } catch (error) {
      logger.error({ err: error, userId: req.userId }, 'Failed to delete webhook');
      return res.status(500).json({ error: 'Failed to delete webhook' });
    }
  }

  static async deliveries(req: AuthRequest, res: Response) {
    try {
      const limit = req.query.limit ? parseInt(String(req.query.limit), 10) : 25;
      const deliveries = await WebhookService.listDeliveries(req.userId!, req.params.id, limit);
      if (deliveries === null) {
        return res.status(404).json({ error: 'Webhook not found' });
      }
      return res.json({ deliveries });
    } catch (error) {
      logger.error({ err: error, userId: req.userId }, 'Failed to list webhook deliveries');
      return res.status(500).json({ error: 'Failed to list webhook deliveries' });
    }
  }

  static async test(req: AuthRequest, res: Response) {
    try {
      const delivery = await WebhookService.testWebhook(req.userId!, req.params.id);
      if (!delivery) {
        return res.status(404).json({ error: 'Webhook not found' });
      }
      return res.json({ delivery });
    } catch (error) {
      logger.error({ err: error, userId: req.userId }, 'Failed to test webhook');
      return res.status(500).json({ error: 'Failed to test webhook' });
    }
  }
}
