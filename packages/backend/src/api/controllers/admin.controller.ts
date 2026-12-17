import { Response } from 'express';
import { AuthRequest } from '../middleware';
import { logger } from '../../utils/logger';
import { IngredientRepairService } from '../../services/admin/ingredient-repair.service';
import { TagCleanupService } from '../../services/recipe/tag-normalization.service';

export const adminController = {
  /** Dry-run report of ingredients corrupted by the pre-fix scraper parser (#174). */
  async scanIngredientRepair(_req: AuthRequest, res: Response) {
    try {
      const report = await IngredientRepairService.scan();
      res.json(report);
    } catch (error: unknown) {
      logger.error({ err: error }, 'Failed to scan ingredients for repair');
      res.status(500).json({ error: 'Internal server error' });
    }
  },

  /** Applies the repair: re-parses originalText through the fixed parser in one transaction. */
  async repairIngredients(_req: AuthRequest, res: Response) {
    try {
      const report = await IngredientRepairService.repair();
      res.json(report);
    } catch (error: unknown) {
      logger.error({ err: error }, 'Failed to repair ingredients');
      res.status(500).json({ error: 'Internal server error' });
    }
  },

  /** Dry-run report of pre-#170 tag junk: "<X> Cuisine" noise, duplicates, over-cap tags. */
  async scanTagCleanup(_req: AuthRequest, res: Response) {
    try {
      const report = await TagCleanupService.scan();
      res.json(report);
    } catch (error: unknown) {
      logger.error({ err: error }, 'Failed to scan tags for cleanup');
      res.status(500).json({ error: 'Internal server error' });
    }
  },

  /** Applies the tag cleanup: dedupe + drop cuisine junk + cap, in one transaction. */
  async repairTags(_req: AuthRequest, res: Response) {
    try {
      const report = await TagCleanupService.repair();
      res.json(report);
    } catch (error: unknown) {
      logger.error({ err: error }, 'Failed to repair tags');
      res.status(500).json({ error: 'Internal server error' });
    }
  },
};