import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RecipeController } from '../controllers/recipe.controller';
import { RecipeShareController } from '../controllers/recipe-share.controller';
import { authMiddleware, AuthRequest } from '../middleware';
import {
  recipeImageUpload,
  recipeExtractionUpload,
  validateImageContent,
} from '../middleware/upload';

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req as AuthRequest).userId ?? ipKeyGenerator(req.ip ?? '127.0.0.1'),
  message: { error: 'Too many AI requests, please try again later' },
});

// Recipe import triggers server-side fetches (scraper + image download), so it
// gets its own limiter: an authenticated user probing internal addresses via
// crafted URLs is rate-limited well below the 100/min global API cap.
const importLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req as AuthRequest).userId ?? ipKeyGenerator(req.ip ?? '127.0.0.1'),
  message: { error: 'Too many import requests, please try again later' },
});

const router: Router = Router();
const controller = new RecipeController();
const shareController = new RecipeShareController();

// Public guest view for recipe share links (issue #29). Registered BEFORE
// authMiddleware: tokens are 256-bit random so enumeration is infeasible,
// and the global API limiter still applies per IP. Invalid/expired/revoked/
// exhausted links all return the same 404.
router.get('/share/:token', shareController.getGuestRecipe.bind(shareController));

router.use(authMiddleware);

router.get('/', controller.findAll.bind(controller));
router.post('/', controller.create.bind(controller));
router.post('/bulk-delete', controller.bulkDelete.bind(controller));
router.post('/bulk-update', controller.bulkUpdate.bind(controller));
router.get('/categories', controller.getCategories.bind(controller));
router.get('/recent', controller.getRecentlyViewed.bind(controller));
router.get('/review-queue', controller.getReviewQueue.bind(controller));
router.get('/suggestions', controller.getSuggestions.bind(controller));
// Static paths must precede the /:id catch-alls below, or /failed-imports
// would match /:id with id="failed-imports".
router.get('/failed-imports', controller.getFailedImports.bind(controller));
router.post('/check-duplicate', controller.checkDuplicate.bind(controller));
// Recipe share links (issue #29). Registered before the /:id catch-alls,
// following the static-path convention above.
router.post('/:id/shares', shareController.create.bind(shareController));
router.get('/:id/shares', shareController.list.bind(shareController));
router.delete('/shares/:shareId', shareController.revoke.bind(shareController));
router.get('/:id', controller.findById.bind(controller));
router.put('/:id', controller.update.bind(controller));
router.delete('/:id', controller.delete.bind(controller));
router.put('/:id/rate', controller.rate.bind(controller));
router.delete('/:id/rate', controller.unrate.bind(controller));
router.post('/:id/confirm-import', controller.confirmImport.bind(controller));
router.put('/:id/repair', controller.repairImport.bind(controller));
router.delete('/failed-imports/:id', controller.deleteFailedImport.bind(controller));
router.post('/failed-imports/:id/retry', controller.retryFailedImport.bind(controller));

// Special endpoints
router.post('/import', importLimiter, controller.importFromUrl.bind(controller));
router.post('/generate', aiLimiter, controller.generateWithAI.bind(controller));
router.post('/:id/enhance', aiLimiter, controller.enhanceWithAI.bind(controller));
router.post(
  '/extract-from-images',
  aiLimiter,
  recipeExtractionUpload.array('files', 5),
  validateImageContent,
  controller.extractFromImages.bind(controller)
);
router.post('/extract-from-text', aiLimiter, controller.extractFromText.bind(controller));
router.post(
  '/detect-ingredients',
  aiLimiter,
  recipeExtractionUpload.single('image'),
  validateImageContent,
  controller.detectIngredientsFromImage.bind(controller)
);

// Image upload
router.post(
  '/upload-image',
  recipeImageUpload.single('image'),
  validateImageContent,
  controller.uploadImage.bind(controller)
);
router.post(
  '/:id/upload-image',
  recipeImageUpload.single('image'),
  validateImageContent,
  controller.uploadImage.bind(controller)
);

// AI Image Generation
router.post('/generate-image', aiLimiter, controller.generateImage.bind(controller));
router.post('/:id/generate-image', aiLimiter, controller.generateImage.bind(controller));

export default router;
