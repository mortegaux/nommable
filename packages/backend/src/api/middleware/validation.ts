import { Request, Response, NextFunction } from 'express';
import { ZodSchema } from 'zod';
import { AppError } from './error-handler';

export const validateBody = (schema: ZodSchema) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      req.body = schema.parse(req.body);
      next();
    } catch (error: any) {
      // zod 4: ZodError exposes .issues (v3's .errors was removed)
      next(new AppError(400, error.issues?.[0]?.message || error.errors?.[0]?.message || 'Validation error'));
    }
  };
};

export const validateQuery = (schema: ZodSchema) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      req.query = schema.parse(req.query) as any;
      next();
    } catch (error: any) {
      next(new AppError(400, error.issues?.[0]?.message || error.errors?.[0]?.message || 'Validation error'));
    }
  };
};
