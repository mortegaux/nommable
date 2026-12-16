import { NextFunction, Response, Router } from 'express';
import { MealPlanController } from '../controllers/meal-plan.controller';
import { authMiddleware, AuthRequest } from '../middleware';
import { ApiTokenService } from '../../services/auth/api-token.service';

const router = Router();
const controller = new MealPlanController();

// Subscribable iCal feed supports `?token=nom_...` for calendar clients that
// cannot send headers. Query-string tokens must be FEED-scoped (read-only,
// accepted only by these two routes) so a URL leaking into logs, browser
// history, or calendar-server storage cannot be replayed against the rest
// of the API (audit finding M-4). Full-scope tokens remain available via
// the Authorization header through authMiddleware.
const feedAuthMiddleware = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (queryToken) {
    if (!ApiTokenService.isApiTokenFormat(queryToken)) {
      return res.status(401).json({ error: 'Invalid or expired API token' });
    }
    const feedUser = await ApiTokenService.verifyToken(queryToken, 'feed');
    if (feedUser) {
      req.userId = feedUser.id;
      req.userRole = feedUser.role;
      return next();
    }
    // Distinguish a valid-but-full-scope token from an invalid one so
    // operators get an actionable error instead of a mystery 401.
    const fullUser = await ApiTokenService.verifyToken(queryToken, 'full');
    if (fullUser) {
      return res.status(403).json({
        error:
          'Calendar feeds require a feed-scoped token. Create a "Calendar feed" token in Settings → API Tokens and subscribe with its feed URL.',
      });
    }
    return res.status(401).json({ error: 'Invalid or expired API token' });
  }
  return authMiddleware(req, res, next);
};

router.get('/feed.ics', feedAuthMiddleware, controller.calendarFeed.bind(controller));
router.get('/:id/feed.ics', feedAuthMiddleware, controller.calendarFeed.bind(controller));

router.use(authMiddleware);

router.get('/', controller.findAll.bind(controller));
router.post('/', controller.create.bind(controller));
router.post('/bulk-delete', controller.bulkDelete.bind(controller));
router.get('/:id', controller.findById.bind(controller));
router.put('/:id', controller.update.bind(controller));
router.delete('/:id', controller.delete.bind(controller));

// Calendar export
router.get('/:id/export/ics', controller.exportToCalendar.bind(controller));

// Shopping list integration
router.get('/:id/missing-ingredients', controller.getMissingIngredients.bind(controller));
router.post('/:id/add-to-shopping-list', controller.addToShoppingList.bind(controller));

// Meal management
router.post('/:id/meals', controller.addMeal.bind(controller));
router.delete('/:id/meals/:mealId', controller.removeMeal.bind(controller));

// AI generation (legacy)
router.post('/generate', controller.generateWithAI.bind(controller));

// Intelligent meal plan generation
router.post('/preview', controller.generatePreview.bind(controller));
router.post('/preview/replace-meal', controller.replaceMeal.bind(controller));
router.post('/commit', controller.commitPreview.bind(controller));

export default router;
