import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import type { AxiosResponse } from 'axios';
import type { PublicRecipeView } from '@nommable/shared';
import GuestRecipePage from './GuestRecipePage';
import { recipeShareApi } from '@/services/api';

vi.mock('@/services/api', () => ({
  recipeShareApi: {
    getShared: vi.fn(),
  },
}));

const sampleRecipe: PublicRecipeView = {
  title: 'Grandma\'s Pancakes',
  description: 'Fluffy pancakes for the family',
  servings: 4,
  prepTime: 10,
  cookTime: 15,
  totalTime: 25,
  difficulty: 'easy',
  instructions: ['Mix dry ingredients.', 'Add wet ingredients.', 'Cook on griddle.'],
  ingredients: [
    { name: 'Flour', quantity: 2, unit: 'cup', section: 'Dry', order: 0 },
    { name: 'Milk', quantity: 1.5, unit: 'cup', section: 'Wet', order: 1 },
  ],
  nutrition: { calories: 250, protein: 8, carbohydrates: 40, fat: 6 },
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/recipes/share/tok123']}>
      <Routes>
        <Route path="/recipes/share/:token" element={<GuestRecipePage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('GuestRecipePage (#29)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the shared recipe without authentication', async () => {
    vi.mocked(recipeShareApi.getShared).mockResolvedValue({
      data: sampleRecipe,
    } as AxiosResponse<PublicRecipeView>);

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Grandma's Pancakes")).toBeInTheDocument();
    });
    expect(screen.getByText('Fluffy pancakes for the family')).toBeInTheDocument();
    expect(screen.getByText('Serves 4')).toBeInTheDocument();
    expect(screen.getByText(/Flour/)).toBeInTheDocument();
    expect(screen.getByText(/Milk/)).toBeInTheDocument();
    expect(screen.getByText('Mix dry ingredients.')).toBeInTheDocument();
    expect(screen.getByText('250')).toBeInTheDocument();
    expect(recipeShareApi.getShared).toHaveBeenCalledWith('tok123');
  });

  it('shows a friendly message when the link is invalid, expired, revoked, or exhausted', async () => {
    vi.mocked(recipeShareApi.getShared).mockRejectedValue(
      Object.assign(new Error('Request failed with status code 404'), { response: { status: 404 } })
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/This recipe link is no longer available/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/expired, been revoked, or reached its view limit/i)).toBeInTheDocument();
  });

  it('shows a friendly message on network errors too', async () => {
    vi.mocked(recipeShareApi.getShared).mockRejectedValue(new Error('Network Error'));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/This recipe link is no longer available/i)).toBeInTheDocument();
    });
  });
});