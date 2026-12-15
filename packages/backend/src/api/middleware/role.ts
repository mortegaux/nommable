import { Response, NextFunction } from 'express';
import { UserRole } from '@nommable/shared';
import { AuthRequest, denyRequest } from './auth';

export const requireRole = (roles: UserRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.userRole) {
      denyRequest(req, res, 401, 'Authentication required');
      return;
    }

    if (!roles.includes(req.userRole)) {
      denyRequest(req, res, 403, 'Insufficient permissions');
      return;
    }

    next();
  };
};

export const requireAdmin = requireRole([UserRole.ADMIN]);
