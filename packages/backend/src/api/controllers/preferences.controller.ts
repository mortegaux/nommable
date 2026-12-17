import { Response, NextFunction } from 'express';
import { AuthRequest } from '../middleware';
import {
  PreferencesService,
  InvalidLandingPageError,
} from '../../services/preferences/preferences.service';

const preferencesService = new PreferencesService();

export const getPreferences = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.userId;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const preferences = await preferencesService.getOrCreatePreferences(userId);

    res.json(preferences);
  } catch (error) {
    next(error);
  }
};

export const updatePreferences = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.userId;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const dto = req.body;

    const preferences = await preferencesService.updatePreferences(userId, dto);

    res.json(preferences);
  } catch (error) {
    if (error instanceof InvalidLandingPageError) {
      res.status(400).json({ error: error.message });
      return;
    }
    next(error);
  }
};

export const deletePreferences = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.userId;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    await preferencesService.deletePreferences(userId);

    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

export const checkRecipeCompatibility = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.userId;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const { recipeTags, recipeIngredients } = req.body;

    const result = await preferencesService.checkRecipeCompatibility(
      userId,
      recipeTags || [],
      recipeIngredients || []
    );

    res.json(result);
  } catch (error) {
    next(error);
  }
};
