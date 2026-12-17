import { describe, it, expect } from 'vitest';
import { MAX_TAGS_PER_RECIPE, isAutoCuisineTag, dedupeTags } from './tagRules';

describe('tagRules (issue #170)', () => {
  it('exposes the same cap as the backend', () => {
    expect(MAX_TAGS_PER_RECIPE).toBe(12);
  });

  it('isAutoCuisineTag matches trailing "Cuisine" only', () => {
    expect(isAutoCuisineTag('Olive Oil Cuisine')).toBe(true);
    expect(isAutoCuisineTag('cuisine')).toBe(true);
    expect(isAutoCuisineTag('Cuisines')).toBe(false);
    expect(isAutoCuisineTag('Italian')).toBe(false);
  });

  it('dedupeTags collapses case-insensitive duplicates and drops junk', () => {
    expect(
      dedupeTags(['Vegetarian', 'vegetarian', 'Italian Cuisine', '', 'quick'])
    ).toEqual(['Vegetarian', 'quick']);
  });
});