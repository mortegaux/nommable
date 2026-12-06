import { parseIngredientLine, parseRecipeFromTextHeuristic } from '../../utils/recipe-text-parser';

describe('recipe-text-parser originalText capture (issue #21)', () => {
  test('parseIngredientLine preserves the source line as originalText', () => {
    const parsed = parseIngredientLine('2 1/2 cups all-purpose flour (sifted)');
    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe('all-purpose flour');
    expect(parsed!.quantity).toBe(2.5);
    expect(parsed!.originalText).toBe('2 1/2 cups all-purpose flour (sifted)');
  });

  test('parseIngredientLine strips list markers from originalText only at the front', () => {
    const parsed = parseIngredientLine('• 1 tbsp olive oil');
    expect(parsed).not.toBeNull();
    expect(parsed!.originalText).toBe('1 tbsp olive oil');
    expect(parsed!.name).toBe('olive oil');
  });

  test('parseIngredientLine captures originalText for "a pinch of" style lines', () => {
    const parsed = parseIngredientLine('a pinch of salt');
    expect(parsed).not.toBeNull();
    expect(parsed!.originalText).toBe('a pinch of salt');
    expect(parsed!.unit).toBe('pinch');
  });

  test('heuristic recipe parsing carries originalText through every ingredient', () => {
    const recipe = parseRecipeFromTextHeuristic(
      ['Ingredients', '2 cups rice', '1 can chickpeas, drained', '', 'Instructions', 'Cook rice.'].join('\n')
    );
    expect(recipe.ingredients.length).toBeGreaterThanOrEqual(2);
    for (const ing of recipe.ingredients) {
      expect(ing.originalText).toBeTruthy();
      expect(ing.originalText!.length).toBeGreaterThan(0);
    }
  });
});