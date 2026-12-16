import { Response, NextFunction } from 'express';
import { AuthRequest } from '../middleware';
import { InvitationService } from '../../services/invitation/invitation.service';
import { EmailService } from '../../services/email/email.service';
import { AppError } from '../middleware';
import { config } from '../../config';

/**
 * Frontend base URL for invitation links (audit M-8). Derived strictly from
 * server config (CORS_ORIGIN, which DEPLOYMENT.md instructs operators to
 * set to the instance's public URL) — never from request headers, which a
 * client can spoof to have invitation tokens emailed to an attacker domain.
 */
function getFrontendBaseUrl(): string {
  const candidates =
    typeof config.cors.origin === 'string'
      ? [config.cors.origin]
      : Array.isArray(config.cors.origin)
        ? config.cors.origin
        : [];
  for (const candidate of candidates) {
    try {
      return new URL(candidate).origin;
    } catch {
      // Skip misconfigured entries; fall through to the next candidate.
    }
  }
  return 'http://localhost:5173';
}

export class InvitationController {
  static async create(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { email, role } = req.body;
      const adminId = req.userId!;

      const invitation = await InvitationService.createInvitation(adminId, email, role);

      const frontendBase = getFrontendBaseUrl();
      const inviteUrl = `${frontendBase}/register?token=${invitation.token}`;

      // Send invitation email via SMTP (gracefully falls back if not configured)
      const emailResult = await EmailService.sendInvitation(invitation, inviteUrl);

      res.status(201).json({
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        token: invitation.token,
        inviteUrl,
        expiresAt: invitation.expiresAt,
        createdAt: invitation.createdAt,
        emailSent: emailResult.success,
        emailStatus: emailResult.message,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('already exists') || message.includes('already sent')) {
        next(new AppError(409, message));
      } else {
        next(err);
      }
    }
  }

  static async getAll(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const adminId = req.userId!;
      const invitations = await InvitationService.getPendingInvitations(adminId);
      const frontendBase = getFrontendBaseUrl();

      res.json(
        invitations.map((inv) => ({
          id: inv.id,
          email: inv.email,
          role: inv.role,
          token: inv.token,
          inviteUrl: `${frontendBase}/register?token=${inv.token}`,
          expiresAt: inv.expiresAt,
          createdAt: inv.createdAt,
          isExpired: new Date() > new Date(inv.expiresAt),
        }))
      );
    } catch (error) {
      next(error);
    }
  }

  static async validate(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { token } = req.params;

      const invitation = await InvitationService.validateInvitation(token);

      if (!invitation) {
        throw new AppError(400, 'Invalid or expired invitation');
      }

      res.json({
        email: invitation.email,
        role: invitation.role,
        valid: true,
      });
    } catch (error) {
      next(error);
    }
  }

  static async resend(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const adminId = req.userId!;

      const invitation = await InvitationService.resendInvitation(id, adminId);
      const frontendBase = getFrontendBaseUrl();
      const inviteUrl = `${frontendBase}/register?token=${invitation.token}`;
      const emailResult = await EmailService.sendInvitation(invitation, inviteUrl);

      res.json({
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        token: invitation.token,
        inviteUrl,
        expiresAt: invitation.expiresAt,
        createdAt: invitation.createdAt,
        emailSent: emailResult.success,
        emailStatus: emailResult.message,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('not found')) {
        next(new AppError(404, message));
      } else {
        next(new AppError(400, message));
      }
    }
  }

  static async revoke(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const adminId = req.userId!;

      await InvitationService.revokeInvitation(id, adminId);

      res.status(204).send();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('not found')) {
        next(new AppError(404, message));
      } else if (message.includes('Cannot revoke')) {
        next(new AppError(400, message));
      } else {
        next(err);
      }
    }
  }
}
