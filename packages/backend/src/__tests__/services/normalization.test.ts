import { ingredientNormalizationService } from '../../services/pantry/ingredient-normalization.service';

describe('IngredientNormalizationService', () => {
  test('should normalize ingredient names by stripping noise', () => {
    expect(ingredientNormalizationService.normalizeName('A bunch of fresh organic carrots')).toBe('bunch carrots');
    expect(ingredientNormalizationService.normalizeName('1 cup of all-purpose flour')).toBe('1 cup all-purpose flour');
    expect(ingredientNormalizationService.normalizeName(' Fresh Cilantro ')).toBe('cilantro');
  });

  test('should normalize units', () => {
    expect(ingredientNormalizationService.normalizeUnit('Grams')).toBe('gram');
    expect(ingredientNormalizationService.normalizeUnit('tsp')).toBe('teaspoon');
    expect(ingredientNormalizationService.normalizeUnit('Liters')).toBe('liter');
    expect(ingredientNormalizationService.normalizeUnit('Unknown')).toBe('unknown');
  });

  test('should convert to base quantities', () => {
    expect(ingredientNormalizationService.toBaseQuantity(1, 'kg')).toEqual({ quantity: 1000, unit: 'gram' });
    expect(ingredientNormalizationService.toBaseQuantity(2, 'cups')).toEqual({ quantity: 480, unit: 'milliliter' });
    expect(ingredientNormalizationService.toBaseQuantity(5, 'pieces')).toEqual({ quantity: 5, unit: 'piece' });
  });

  test('should calculate merged quantities for compatible units', () => {
    // 100g + 1kg = 1100g
    const merged = ingredientNormalizationService.calculateMergedQuantity(100, 'gram', 1, 'kg');
    expect(merged).toBe(1100);

    // 1 tbsp + 1 tsp = 15ml + 5ml = 20ml = 1.33 tbsp
    const mergedTbsp = ingredientNormalizationService.calculateMergedQuantity(1, 'tablespoon', 1, 'teaspoon');
    expect(mergedTbsp).toBeCloseTo(1.333, 3);
  });

  test('should return null for incompatible units', () => {
    const merged = ingredientNormalizationService.calculateMergedQuantity(1, 'gram', 1, 'piece');
    expect(merged).toBeNull();
  });

  test('should resolve ingredient name aliases (issue #21)', () => {
    // "scallion" = "green onion"
    expect(ingredientNormalizationService.normalizeName('Scallions')).toBe('green onions');
    expect(ingredientNormalizationService.normalizeName('green onions')).toBe('green onions');
    expect(ingredientNormalizationService.normalizeName('scallion')).toBe('green onion');
    // multi-word phrase aliases
    expect(ingredientNormalizationService.normalizeName('Spring Onion')).toBe('green onion');
    expect(ingredientNormalizationService.normalizeName('2 spring onions')).toBe('2 green onions');
    // spelling variants
    expect(ingredientNormalizationService.normalizeName('chilli')).toBe('chili');
    expect(ingredientNormalizationService.normalizeName('Capsicum')).toBe('bell pepper');
    // aliases compose with noise-word stripping
    expect(ingredientNormalizationService.normalizeName('fresh scallions')).toBe('green onions');
    // non-alias names are untouched
    expect(ingredientNormalizationService.normalizeName('Carrots')).toBe('carrots');
  });

  test('should build normalized ingredients preserving the original name (issue #21)', () => {
    const normalized = ingredientNormalizationService.toNormalizedIngredient('Fresh Scallions', 3, 'pieces');
    expect(normalized.canonicalName).toBe('green onions');
    expect(normalized.originalName).toBe('Fresh Scallions');
    expect(normalized.quantity).toBe(3);
    expect(normalized.unit).toBe('piece');
  });
});
