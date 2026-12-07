import { Router } from 'express';
import { InvitationController } from '../controllers/invitation.controller';
import { authMiddleware, requireAdmin } from '../middleware';

const router = Router();

// Validate invitation token (public — the registration page calls this
// before the visitor has any session). Express applies router.use()
// middleware in order, so this MUST be mounted before authMiddleware
// below; a route registered after it can never opt out. Token is a
// uuidv4 (122 bits of entropy) and the global /api rate limiter covers
// guessing.
router.get('/validate/:token', InvitationController.validate);

// All remaining routes require authentication
router.use(authMiddleware);

// Create invitation (admin only)
router.post('/', requireAdmin, InvitationController.create);

// Get pending invitations (admin only)
router.get('/', requireAdmin, InvitationController.getAll);

// Resend invitation (admin only)
router.post('/:id/resend', requireAdmin, InvitationController.resend);

// Revoke invitation (admin only)
router.delete('/:id', requireAdmin, InvitationController.revoke);

export default router;
