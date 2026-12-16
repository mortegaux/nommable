import { Request, Response, NextFunction } from 'express';
import { ZodSchema, ZodError } from 'zod';
import { AppError } from './error-handler';

/** First validation message from a thrown value, if it is a Zod error. */
function validationMessage(err: unknown): string {
  if (err instanceof ZodError) {
    return err.issues[0]?.message ?? 'Validation error';
  }
  return 'Validation error';
}

export const validateBody = (schema: ZodSchema) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      req.body = schema.parse(req.body);
      next();
    } catch (error: unknown) {
      // zod 4: ZodError exposes .issues (v3's .errors was removed)
      next(new AppError(400, validationMessage(error)));
    }
  };
};

export const validateQuery = (schema: ZodSchema) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      req.query = schema.parse(req.query) as Request['query'];
      next();
    } catch (error: unknown) {
      next(new AppError(400, validationMessage(error)));
    }
  };
};
