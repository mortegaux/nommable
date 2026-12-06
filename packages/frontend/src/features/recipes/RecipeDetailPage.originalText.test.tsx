import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import RecipeDetailPage from './RecipeDetailPage';
import { recipeApi, taxonomyApi } from '@/services/api';

vi.mock('@/services/api', () => ({
  recipeApi: {
    getById: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    uploadImage: vi.fn(),
  },
  ratingApi: { rate: vi.fn(), unrate: vi.fn() },
  collectionApi: { toggleFavorite: vi.fn() },
  taxonomyApi: { getAll: vi.fn() },
}));

vi.mock('@/hooks/useAIStatus', () => ({
  useAIStatus: () => ({ isReady: false, isLoading: false }),
  AISetupBadge: () => null,
}));

// Ingredient with preserved source text (import/scrape/AI) plus a manual one
// with no source text, to prove the display is conditional.
const fixtureRecipe = {
  id: 'r1',
  title: 'Imported Chili',
  description: 'A test recipe',
  servings: 4,
  prepTime: 10,
  cookTime: 20,
  difficulty: 'easy',
  ingredients: [
    {
      id: 'i1',
      name: 'chickpeas',
      quantity: 1,
      unit: 'can',
      notes: '',
      originalText: '1 can chickpeas, drained and rinsed',
    },
    { id: 'i2', name: 'Salt', quantity: 1, unit: 'tsp', notes: '' },
  ],
  instructions: ['Mix well.'],
  categories: [],
  tags: [],
  imageUrl: null,
  sourceUrl: null,
  notes: null,
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/recipes/r1']}>
      <Routes>
        <Route path="/recipes/:id" element={<RecipeDetailPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('RecipeDetailPage ingredient source text (issue #21)', () => {
  beforeEach(() => {
    vi.mocked(recipeApi.getById).mockResolvedValue({ data: fixtureRecipe } as never);
    vi.mocked(taxonomyApi.getAll).mockResolvedValue({ data: [] } as never);
  });

  it('shows the preserved source text for imported ingredients', async () => {
    const { container } = renderPage();
    await waitFor(() => expect(screen.getAllByText('Imported Chili').length).toBeGreaterThan(0));

    const sourceLines = container.querySelectorAll('.ingredient-original-text');
    expect(sourceLines).toHaveLength(1);
    expect(sourceLines[0].textContent).toContain('1 can chickpeas, drained and rinsed');
  });

  it('does not render a source line for manually entered ingredients', async () => {
    const { container } = renderPage();
    await waitFor(() => expect(screen.getAllByText('Imported Chili').length).toBeGreaterThan(0));

    // Only the chickpeas ingredient has originalText; Salt must not get one.
    expect(container.querySelectorAll('.ingredient-original-text')).toHaveLength(1);
    expect(screen.queryByText(/source:/)).not.toBeNull();
  });
});