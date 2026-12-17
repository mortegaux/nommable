import { Router } from 'express';
import { adminController } from '../controllers/admin.controller';
import { authMiddleware, requireAdmin } from '../middleware';

const router = Router();

router.use(authMiddleware, requireAdmin);

// One-time data repair for ingredients corrupted by the pre-fix scraper
// parser (issue #174, follow-up to #171). GET is the dry-run report;
// POST applies it.
router.get('/ingredient-repair', adminController.scanIngredientRepair);
router.post('/ingredient-repair', adminController.repairIngredients);

// One-time cleanup of pre-#170 tag data: "<X> Cuisine" junk, case/whitespace
// duplicates, and tags over the 12-per-recipe cap. Same GET/POST pattern.
router.get('/tag-cleanup', adminController.scanTagCleanup);
router.post('/tag-cleanup', adminController.repairTags);

export default router;