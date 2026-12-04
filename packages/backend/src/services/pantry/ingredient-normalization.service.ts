import { logger } from '../../utils/logger';

export interface NormalizedIngredient {
  canonicalName: string;
  originalName: string;
  quantity: number;
  unit: string;
}

export class IngredientNormalizationService {
  private readonly NOISE_WORDS = new Set([
    'a', 'an', 'the', 'some', 'of', 'fresh', 'organic', 'large', 'small', 'medium', 'sliced', 'diced', 'chopped'
  ]);

  private readonly UNIT_MAP: Record<string, string> = {
    'g': 'gram',
    'gram': 'gram',
    'grams': 'gram',
    'kg': 'kilogram',
    'kilogram': 'kilogram',
    'kilograms': 'kilogram',
    'oz': 'ounce',
    'ounce': 'ounce',
    'ounces': 'ounce',
    'lb': 'pound',
    'pound': 'pound',
    'pounds': 'pound',
    'ml': 'milliliter',
    'milliliter': 'milliliter',
    'milliliters': 'milliliter',
    'l': 'liter',
    'liter': 'liter',
    'liters': 'liter',
    'tsp': 'teaspoon',
    'teaspoon': 'teaspoon',
    'teaspoons': 'teaspoon',
    'tbsp': 'tablespoon',
    'tablespoon': 'tablespoon',
    'tablespoons': 'tablespoon',
    'cup': 'cup',
    'cups': 'cup',
    'piece': 'piece',
    'pieces': 'piece',
    'pcs': 'piece',
    'each': 'piece',
  };

  private readonly CONVERSION_RATIOS: Record<string, { base: string; ratio: number }> = {
    'kilogram': { base: 'gram', ratio: 1000 },
    'gram': { base: 'gram', ratio: 1 },
    'ounce': { base: 'gram', ratio: 28.3495 },
    'pound': { base: 'gram', ratio: 453.592 },
    'liter': { base: 'milliliter', ratio: 1000 },
    'milliliter': { base: 'milliliter', ratio: 1 },
    'cup': { base: 'milliliter', ratio: 240 },
    'tablespoon': { base: 'milliliter', ratio: 15 },
    'teaspoon': { base: 'milliliter', ratio: 5 },
    'piece': { base: 'piece', ratio: 1 },
  };

  normalizeName(name: string): string {
    if (!name) return '';
    return name
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .filter((word) => !this.NOISE_WORDS.has(word))
      .join(' ');
  }

  normalizeUnit(unit: string): string {
    if (!unit) return 'piece';
    const normalized = this.UNIT_MAP[unit.toLowerCase().trim()] || unit.toLowerCase().trim();
    return normalized;
  }

  toBaseQuantity(quantity: number, unit: string): { quantity: number; unit: string } {
    const normalizedUnit = this.normalizeUnit(unit);
    const conv = this.CONVERSION_RATIOS[normalizedUnit];

    if (conv) {
      return {
        quantity: quantity * conv.ratio,
        unit: conv.base,
      };
    }

    return { quantity, unit: normalizedUnit };
  }

  calculateMergedQuantity(
    existingQty: number,
    existingUnit: string,
    newQty: number,
    newUnit: string
  ): number | null {
    const existingBase = this.toBaseQuantity(existingQty, existingUnit);
    const newBase = this.toBaseQuantity(newQty, newUnit);

    if (existingBase.unit !== newBase.unit) {
      return null;
    }

    const conv = this.CONVERSION_RATIOS[this.normalizeUnit(existingUnit)];
    if (conv) {
      return existingQty + (newBase.quantity / conv.ratio);
    }

    if (this.normalizeUnit(existingUnit) === this.normalizeUnit(newUnit)) {
      return existingQty + newQty;
    }

    return null;
  }
}

export const ingredientNormalizationService = new IngredientNormalizationService();
