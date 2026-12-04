import { Recipe } from '../../db/entities/Recipe';
import { Ingredient } from '../../db/entities/Ingredient';
import { RecipeImportStatus, ImportConfidenceReport } from '@nommable/shared';
import { logger } from '../../utils/logger';

export class ImportConfidenceService {
  /**
   * Evaluates a recipe's import quality and determines if it requires user review.
   */
  evaluate(recipe: Recipe, ingredients: Ingredient[]): ImportConfidenceReport {
    const issues: Array<{ field: string; reason: string; severity: 'warning' | 'critical' }> = [];
    let score = 1.0;

    // 1. Basic Data Presence
    if (!recipe.title || recipe.title.length < 3) {
      issues.push({ field: 'title', reason: 'Title is missing or too short', severity: 'critical' });
      score -= 0.4;
    }

    if (!recipe.instructions || recipe.instructions.length === 0) {
      issues.push({ field: 'instructions', reason: 'No instructions found', severity: 'critical' });
      score -= 0.4;
    }

    if (!ingredients || ingredients.length === 0) {
      issues.push({ field: 'ingredients', reason: 'No ingredients extracted', severity: 'critical' });
      score -= 0.4;
    }

    // 2. Ingredient Quality
    if (ingredients?.length) {
      let ambiguousIngredients = 0;
      for (const ing of ingredients) {
        if (!ing.name || ing.name.includes('unknown') || ing.name.includes('something')) {
          ambiguousIngredients++;
        }
        if (!ing.quantity && !ing.unit) {
          // Not critical, but a warning
          issues.push({ field: `ingredients[${ing.id}]`, reason: `Missing quantity/unit for ${ing.name}`, severity: 'warning' });
        }
      }

      if (ambiguousIngredients > 0) {
        issues.push({ field: 'ingredients', reason: `${ambiguousIngredients} ambiguous ingredients detected`, severity: 'warning' });
        score -= (ambiguousIngredients * 0.1);
      }
    }

    // 3. Metadata Presence
    if (!recipe.servings) {
      issues.push({ field: 'servings', reason: 'Servings not specified', severity: 'warning' });
      score -= 0.05;
    }

    // Final score clamp
    score = Math.max(0, Math.min(1, score));

    const status = (score < 0.7 || issues.some(i => i.severity === 'critical')) 
      ? RecipeImportStatus.REVIEW_REQUIRED 
      : RecipeImportStatus.CONFIRMED;

    return {
      status,
      confidenceScore: score,
      issues,
    };
  }
}

export const importConfidenceService = new ImportConfidenceService();
