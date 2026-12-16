import { Request, Response, NextFunction } from 'express';
import { auth } from '../../lib/auth';
import { AppDataSource } from '../../db/data-source';
import { User } from '../../db/entities';
import { UserRole } from '@nommable/shared';
import { ApiTokenService } from '../../services/auth/api-token.service';

export interface AuthRequest extends Request {
  userId?: string;
  userRole?: UserRole;
}

/**
 * Convert Express request headers into a Fetch `Headers` object for
 * Better Auth. Forwards `authorization` (bearer plugin) and `cookie`.
 */
function toAuthHeaders(req: Request): Headers {
  const headers = new Headers();
  const authHeader = req.headers.authorization;
  if (authHeader) headers.set('authorization', authHeader);
  const cookie = req.headers.cookie;
  if (cookie) headers.set('cookie', cookie);
  if (req.ip) headers.set('x-forwarded-for', req.ip);
  const ua = req.get('user-agent');
  if (ua) headers.set('user-agent', ua);
  return headers;
}

export { toAuthHeaders };

/**
 * Respond with an error status once the request body has been drained.
 * Responding while the body is still in flight makes Windows reset the
 * connection — clients see ECONNRESET instead of the status (e.g. a
 * multipart upload rejected before any body parser runs).
 */
export function denyRequest(req: Request, res: Response, status: number, error: string): void {
  const respond = () => {
    if (!res.headersSent) {
      res.status(status).json({ error });
    }
  };
  req.resume();
  if (req.readableEnded || req.complete) {
    respond();
  } else {
    req.once('end', respond);
    req.once('error', () => {
      // Client aborted — the connection is gone; nothing to respond to.
    });
  }
}

export const authMiddleware = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    // Support Personal API Tokens (`Authorization: Bearer nom_...`) for external
    // integrations. Only full-scope tokens are accepted here — feed-scoped
    // tokens are read-only and limited to the iCal feed routes (audit M-4).
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const rawToken = authHeader.slice('Bearer '.length).trim();
      if (ApiTokenService.isApiTokenFormat(rawToken)) {
        const tokenUser = await ApiTokenService.verifyToken(rawToken, 'full');
        if (!tokenUser) {
          denyRequest(req, res, 401, 'Invalid or expired API token');
          return;
        }
        req.userId = tokenUser.id;
        req.userRole = tokenUser.role;
        return next();
      }
    }

    const session = await auth.api.getSession({
      headers: toAuthHeaders(req),
    });

    if (!session?.user) {
      denyRequest(req, res, 401, 'No session provided');
      return;
    }

    // Load the app-side user for role-based access control.
    const userRepo = AppDataSource.getRepository(User);
    const appUser = await userRepo.findOne({
      where: { id: session.user.id },
    });

    if (!appUser) {
      denyRequest(req, res, 401, 'User not found');
      return;
    }

    req.userId = appUser.id;
    req.userRole = appUser.role;

    next();
  } catch {
    denyRequest(req, res, 401, 'Invalid session');
    return;
  }
};
