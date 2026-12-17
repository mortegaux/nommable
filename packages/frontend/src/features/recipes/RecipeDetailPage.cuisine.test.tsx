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

function fixtureRecipe(overrides: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    title: 'Cuisine Test',
    description: 'A test recipe',
    servings: 4,
    prepTime: 10,
    cookTime: 20,
    difficulty: 'easy',
    ingredients: [{ id: 'i1', name: 'Flour', quantity: 2, unit: 'cups', notes: '' }],
    instructions: ['Mix well.'],
    categories: [],
    tags: [],
    cuisine: null,
    imageUrl: null,
    sourceUrl: null,
    notes: null,
    ...overrides,
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/recipes/r1']}>
      <Routes>
        <Route path="/recipes/:id" element={<RecipeDetailPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('RecipeDetailPage cuisine badge (issue #170)', () => {
  beforeEach(() => {
    vi.mocked(taxonomyApi.getAll).mockResolvedValue({ data: [] } as never);
  });

  it('shows a cuisine badge when the recipe has a cuisine', async () => {
    vi.mocked(recipeApi.getById).mockResolvedValue({ data: fixtureRecipe({ cuisine: 'Thai' }) } as never);
    renderPage();
    await waitFor(() => expect(screen.getAllByText('Cuisine Test').length).toBeGreaterThan(0));
    expect(screen.getByTestId('recipe-cuisine')).toHaveTextContent('Thai cuisine');
  });

  it('renders no cuisine badge when cuisine is unset', async () => {
    vi.mocked(recipeApi.getById).mockResolvedValue({ data: fixtureRecipe({ cuisine: null }) } as never);
    renderPage();
    await waitFor(() => expect(screen.getAllByText('Cuisine Test').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('recipe-cuisine')).toBeNull();
  });
});