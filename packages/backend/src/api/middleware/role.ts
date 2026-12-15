import { Response, NextFunction } from 'express';
import { UserRole } from '@nommable/shared';
import { AuthRequest } from './auth';

export const requireRole = (roles: UserRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const deny = (status: number, error: string) => {
      const respond = () => {
        if (!res.headersSent) {
          res.status(status).json({ error });
        }
      };
      // Drain any unread request body before responding. Responding while
      // the body is still in flight makes Windows reset the connection —
      // clients see ECONNRESET instead of the status (e.g. a multipart
      // upload rejected before multer runs).
      req.resume();
      if (req.readableEnded || req.complete) {
        respond();
      } else {
        req.once('end', respond);
        req.once('error', () => {
          // Client aborted — the connection is gone; nothing to respond to.
        });
      }
    };

    if (!req.userRole) {
      deny(401, 'Authentication required');
      return;
    }

    if (!roles.includes(req.userRole)) {
      deny(403, 'Insufficient permissions');
      return;
    }

    next();
  };
};

export const requireAdmin = requireRole([UserRole.ADMIN]);
