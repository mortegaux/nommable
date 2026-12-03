import { Request, Response, NextFunction } from 'express';
import { logger } from '../../utils/logger';

export class AppError extends Error {
  constructor(
    public statusCode: number,
    public message: string,
    public isOperational = true
  ) {
    super(message);
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export const errorHandler = (
  err: Error | AppError,
  req: Request,
  res: Response,
  _next: NextFunction
) => {
  logger.error({ err }, 'API Error');

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: err.message,
      ...((err as any).code ? { code: (err as any).code } : {}),
    });
  }

  // Default error
  return res.status(500).json({
    error: 'Internal server error',
  });
};
