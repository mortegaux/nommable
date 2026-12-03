import { Router } from 'express';
import { BillingController } from '../controllers/billing.controller';
import { authMiddleware } from '../middleware';

const router = Router();
const controller = new BillingController();

router.use(authMiddleware);

router.get('/status', controller.getStatus.bind(controller));
router.get('/ledger', controller.getLedger.bind(controller));
router.post('/checkout', controller.createCheckout.bind(controller));
router.post('/portal', controller.createPortal.bind(controller));

export default router;
