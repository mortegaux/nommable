import { AppDataSource } from '../../db/data-source';
import { PantryItem } from '../../db/entities';
import { ingredientNormalizationService } from '../pantry/ingredient-normalization.service';
import { SystemSettingsService } from '../settings/system-settings.service';

/**
 * Pantry stock index for shopping-list generation (issue #22).
 *
 * Replaces the old substring (`includes()`) matching in
 * ShoppingListIntegrationService: ingredients are matched to pantry items by
 * normalized name (alias-resolved, issue #21) and quantities are compared in
 * base units through the ingredient normalization service, so "1 kg flour"
 * correctly covers "1000 g flour" while incompatible unit families (grams vs
 * milliliters) never match. A pantry "bar" no longer marks "barbecue sauce"
 * as covered.
 */

/** Pantry stock per normalized ingredient name, per base unit. */
export type PantryIndex = Map<string, Map<string, number>>;

export interface PantryCoverage {
  /** True when pantry stock covers the full required quantity. */
  covered: boolean;
  /** On-hand quantity converted back into the ingredient's unit (0 when none). */
  onHand: number;
  /** Unit the on-hand/remaining quantities are expressed in (the ingredient's unit). */
  unit: string;
  /** Quantity still needed after pantry subtraction (0 when fully covered). */
  remaining: number;
}

const EPSILON = 1e-9;

export class PantryCoverageService {
  /**
   * Build the pantry index for a user, respecting the shared-pantry system
   * setting (same rule as PantryService.getAllItems). Quantities are summed
   * per normalized name and base unit so duplicate pantry lines combine.
   */
  async buildIndex(userId: string): Promise<PantryIndex> {
    const pantryRepo = AppDataSource.getRepository(PantryItem);
    const sharedPantry = await SystemSettingsService.isSharedPantryEnabled();
    const items = await pantryRepo.find({
      where: sharedPantry ? undefined : { userId },
    });

    const index: PantryIndex = new Map();
    for (const item of items) {
      const name = ingredientNormalizationService.normalizeName(item.name);
      if (!name) continue;
      const { quantity, unit } = ingredientNormalizationService.toBaseQuantity(
        item.quantity ?? 0,
        item.unit || 'piece'
      );
      let byUnit = index.get(name);
      if (!byUnit) {
        byUnit = new Map();
        index.set(name, byUnit);
      }
      byUnit.set(unit, (byUnit.get(unit) ?? 0) + quantity);
    }
    return index;
  }

  /**
   * Evaluate how much of `requiredQty unit` of `name` the pantry covers.
   * Comparison happens in base units; results are converted back into the
   * ingredient's own unit for display and for the `exclude` mode remainder.
   */
  evaluate(index: PantryIndex, name: string, requiredQty: number, unit: string): PantryCoverage {
    const normalizedUnit = ingredientNormalizationService.normalizeUnit(unit || 'piece');
    const required = ingredientNormalizationService.toBaseQuantity(requiredQty, normalizedUnit);
    const byUnit = index.get(ingredientNormalizationService.normalizeName(name));
    const onHandBase = byUnit?.get(required.unit) ?? 0;

    // Ingredients without a usable quantity ("salt, to taste") can never be
    // judged as covered — they stay on the list in both pantry modes.
    const covered = required.quantity > 0 && onHandBase + EPSILON >= required.quantity;
    const remainingBase = Math.max(0, required.quantity - onHandBase);

    return {
      covered,
      onHand: round2(
        ingredientNormalizationService.fromBaseQuantity(onHandBase, required.unit, normalizedUnit)
      ),
      unit: normalizedUnit,
      remaining: covered ? 0 : round2(
        ingredientNormalizationService.fromBaseQuantity(remainingBase, required.unit, normalizedUnit)
      ),
    };
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export const pantryCoverageService = new PantryCoverageService();
