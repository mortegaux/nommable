import { Router } from 'express';
import { authMiddleware } from '../middleware/auth';
import { WebhookController } from '../controllers/webhook.controller';

const router = Router();

router.use(authMiddleware);

router.get('/', WebhookController.list);
router.post('/', WebhookController.create);
router.patch('/:id', WebhookController.update);
router.delete('/:id', WebhookController.remove);
router.get('/:id/deliveries', WebhookController.deliveries);
router.post('/:id/test', WebhookController.test);

export default router;
