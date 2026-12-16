import { Response } from 'express';
import { TaxonomyService } from '../../services/taxonomy/taxonomy.service';
import { AuthRequest } from '../middleware/auth';
import { logger } from '../../utils/logger';
import type { TaxonomyType } from '@nommable/shared';

const taxonomyService = new TaxonomyService();

/** Error message that works for any thrown value (catch variables are `unknown`). */
function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Error shape carried by wrapped database / provider errors. */
type StatusCodedError = Error & { statusCode?: number; code?: string };

export const taxonomyController = {
  async getAll(req: AuthRequest, res: Response) {
    try {
      const type = req.query.type as TaxonomyType | undefined;
      const items = await taxonomyService.getAll(req.userId!, type);
      res.json(items);
    } catch (error: unknown) {
      // Issue #130: never echo raw error internals to clients; log server-side.
      logger.error({ err: error }, 'Taxonomy operation failed');
      res.status(500).json({ error: 'Internal server error' });
    }
  },

  async create(req: AuthRequest, res: Response) {
    try {
      const item = await taxonomyService.create(req.userId!, req.body);
      res.status(201).json(item);
    } catch (err: unknown) {
      const error = err instanceof Error ? (err as StatusCodedError) : undefined;
      if (error?.message?.includes('duplicate') || error?.code === '23505') {
        return res.status(409).json({ error: 'A taxonomy with that name and type already exists' });
      }
      res.status(400).json({ error: errorMessage(err) });
    }
  },

  async update(req: AuthRequest, res: Response) {
    try {
      const item = await taxonomyService.update(req.userId!, req.params.id, req.body);
      res.json(item);
    } catch (err: unknown) {
      const message = errorMessage(err);
      if (message === 'Taxonomy not found') {
        return res.status(404).json({ error: message });
      }
      res.status(400).json({ error: message });
    }
  },

  async delete(req: AuthRequest, res: Response) {
    try {
      await taxonomyService.delete(req.userId!, req.params.id);
      res.status(204).send();
    } catch (err: unknown) {
      const message = errorMessage(err);
      if (message === 'Taxonomy not found') {
        return res.status(404).json({ error: message });
      }
      const error = err;
      // Issue #130: never echo raw error internals to clients; log server-side.
      logger.error({ err: error }, 'Taxonomy delete failed');
      res.status(500).json({ error: 'Internal server error' });
    }
  },

  async reorder(req: AuthRequest, res: Response) {
    try {
      await taxonomyService.reorder(req.userId!, req.body.ids);
      res.json({ success: true });
    } catch (err: unknown) {
      res.status(400).json({ error: errorMessage(err) });
    }
  },
};
