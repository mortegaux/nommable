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

  /**
   * Ingredient name aliases (issue #21). Maps variant spellings/names to a
   * canonical form so shopping-list merges and recipe matching treat them as
   * the same ingredient ("scallion" = "green onion"). Keep conservative:
   * only unambiguous synonyms and spelling variants. Phrase aliases are
   * matched before word-level aliases.
   */
  private readonly NAME_ALIASES: Record<string, string> = {
    'scallion': 'green onion',
    'scallions': 'green onions',
    'spring onion': 'green onion',
    'spring onions': 'green onions',
    'chilli': 'chili',
    'chillies': 'chilis',
    'capsicum': 'bell pepper',
    'capsicums': 'bell peppers',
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
    let normalized = name
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .filter((word) => !this.NOISE_WORDS.has(word))
      .join(' ');

    // Alias resolution (issue #21): multi-word phrases first (longest wins so
    // "spring onions" is not partially rewritten by "spring onion"), then
    // single-word aliases. This makes "scallions" and "green onions" match
    // for shopping-list merging and recipe matching.
    const phrases = Object.keys(this.NAME_ALIASES)
      .filter((alias) => alias.includes(' '))
      .sort((a, b) => b.length - a.length);
    for (const phrase of phrases) {
      normalized = normalized.split(phrase).join(this.NAME_ALIASES[phrase]);
    }
    normalized = normalized
      .split(' ')
      .map((word) => this.NAME_ALIASES[word] ?? word)
      .join(' ');

    return normalized;
  }

  /**
   * Build a fully normalized ingredient record, preserving the original name
   * for traceability (issue #21: "every normalized item must remain
   * traceable to its original source text").
   */
  toNormalizedIngredient(
    originalName: string,
    quantity: number,
    unit: string
  ): NormalizedIngredient {
    return {
      canonicalName: this.normalizeName(originalName),
      originalName,
      quantity,
      unit: this.normalizeUnit(unit),
    };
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

  /**
   * Inverse of {@link toBaseQuantity}: convert a quantity expressed in a base
   * unit (gram / milliliter / piece / or a unit's own normalized form) back
   * into the target unit. Used by shopping-list generation to express the
   * remaining amount after pantry subtraction in the ingredient's own unit
   * (issue #22). When the target unit has no conversion entry it is its own
   * base, so the quantity passes through unchanged.
   */
  fromBaseQuantity(baseQuantity: number, baseUnit: string, targetUnit: string): number {
    const normalizedTarget = this.normalizeUnit(targetUnit);
    const conv = this.CONVERSION_RATIOS[normalizedTarget];
    if (conv && conv.base === baseUnit) {
      return baseQuantity / conv.ratio;
    }
    return baseQuantity;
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
