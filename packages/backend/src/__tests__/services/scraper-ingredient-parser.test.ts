import { ScraperService } from '../../services/scraper';

type ScraperInternals = {
  parseIngredientString: (str: string) => {
    quantity?: number;
    unit?: string;
    name: string;
    notes?: string;
    originalText?: string;
  };
};

describe('ScraperService ingredient parser (issue #171)', () => {
  const scraper = new ScraperService() as unknown as ScraperInternals;

  test('does not split "large" into unit "l" mid-word', () => {
    const parsed = scraper.parseIngredientString(
      '5 large russet potatoes, peeled, halved and sliced 1/4 inch thick'
    );
    expect(parsed.unit).toBe('large');
    expect(parsed.name).toBe('russet potatoes');
    expect(parsed.quantity).toBe(5);
  });

  test('does not split "cloves" into "clove" + "s garlic"', () => {
    const parsed = scraper.parseIngredientString('2 cloves garlic, minced');
    expect(parsed.unit).toBe('cloves');
    expect(parsed.name).toBe('garlic');
    expect(parsed.quantity).toBe(2);
  });

  test('does not match unit "g" inside "garlic"', () => {
    const parsed = scraper.parseIngredientString('3 garlic cloves');
    expect(parsed.unit).toBeUndefined();
    expect(parsed.name).toBe('garlic cloves');
    expect(parsed.quantity).toBe(3);
  });

  test('does not split "lg" into unit "l" + "g onions"', () => {
    // "lg" is not a known unit, so it stays part of the name — the old
    // parser corrupted this into unit "l" + name "g onions, diced".
    const parsed = scraper.parseIngredientString('2 lg onions, diced');
    expect(parsed.unit).toBeUndefined();
    expect(parsed.name).toBe('lg onions');
    expect(parsed.quantity).toBe(2);
  });

  test('standard measurements still parse', () => {
    const parsed = scraper.parseIngredientString('2 1/2 cups all-purpose flour (sifted)');
    expect(parsed.quantity).toBe(2.5);
    expect(parsed.unit).toBe('cups');
    expect(parsed.name).toBe('all-purpose flour');
    expect(parsed.notes).toBe('sifted');
  });

  test('preserves originalText for traceability', () => {
    const original = '5 large russet potatoes, peeled, halved and sliced 1/4 inch thick';
    const parsed = scraper.parseIngredientString(original);
    expect(parsed.originalText).toBe(original);
  });
});