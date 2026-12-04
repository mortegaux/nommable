import { Router } from 'express';
import { authMiddleware } from '../middleware/auth';
import { ApiTokenController } from '../controllers/api-token.controller';

const router = Router();

router.use(authMiddleware);

router.get('/', ApiTokenController.list);
router.post('/', ApiTokenController.create);
router.delete('/:id', ApiTokenController.revoke);

export default router;
