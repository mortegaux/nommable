import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import type { AxiosResponse } from 'axios';
import type { MissingIngredient } from '@nommable/shared';
import { MealPlanShoppingListIntegration } from './MealPlanShoppingListIntegration';
import { mealPlanApi } from '@/services/api';

vi.mock('@/services/api', () => ({
  mealPlanApi: {
    getMissingIngredients: vi.fn(),
    addToShoppingList: vi.fn(),
  },
}));

const mockedMealPlanApi = vi.mocked(mealPlanApi);

function LocationDisplay() {
  const loc = useLocation();
  return <div data-testid="location">{loc.pathname}</div>;
}

function renderIntegration(mealPlanId = 'plan-1') {
  return render(
    <MemoryRouter initialEntries={['/meal-plans/plan-1']}>
      <Routes>
        <Route
          path="/meal-plans/:id"
          element={
            <>
              <MealPlanShoppingListIntegration mealPlanId={mealPlanId} />
              <LocationDisplay />
            </>
          }
        />
        <Route path="/shopping-lists/:id" element={<LocationDisplay />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('MealPlanShoppingListIntegration (#111)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads missing ingredients grouped by recipe, adds them to a shopping list, and navigates to the list', async () => {
    mockedMealPlanApi.getMissingIngredients.mockResolvedValue({
      data: {
        missingIngredients: [
          { name: 'Tomatoes', quantity: 4, unit: 'pcs', recipeTitle: 'Pasta Sauce', recipeId: 'r-1' },
          { name: 'Basil', recipeTitle: 'Pasta Sauce', recipeId: 'r-1' },
          { name: 'Oats', quantity: 200, unit: 'g', recipeTitle: 'Overnight Oats', recipeId: 'r-2' },
        ],
        count: 3,
      },
    } as AxiosResponse<{ missingIngredients: MissingIngredient[]; count: number }>);

    mockedMealPlanApi.addToShoppingList.mockResolvedValue({
      data: {
        message: 'Added 3 ingredients to shopping list',
        shoppingList: { id: 'list-99' },
      },
    } as AxiosResponse<{ message: string; shoppingList?: { id: string } }>);

    renderIntegration('plan-1');

    fireEvent.click(screen.getByRole('button', { name: /check missing ingredients/i }));

    await waitFor(() => {
      expect(screen.getByText(/Found 3 ingredients you need to buy/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Pasta Sauce:')).toBeInTheDocument();
    expect(screen.getByText('4 pcs Tomatoes')).toBeInTheDocument();
    expect(screen.getByText('Basil')).toBeInTheDocument();
    expect(screen.getByText('Overnight Oats:')).toBeInTheDocument();
    expect(screen.getByText('200 g Oats')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /add to shopping list/i }));

    await waitFor(() => {
      expect(mockedMealPlanApi.addToShoppingList).toHaveBeenCalledWith('plan-1', {
        pantryMode: 'mark',
      });
      expect(screen.getByTestId('location')).toHaveTextContent('/shopping-lists/list-99');
    });
  });

  it('shows in-pantry badges and passes the selected pantry mode (issue #22)', async () => {
    mockedMealPlanApi.getMissingIngredients.mockResolvedValue({
      data: {
        missingIngredients: [
          {
            name: 'Tomatoes',
            quantity: 4,
            unit: 'pcs',
            recipeTitle: 'Pasta Sauce',
            recipeId: 'r-1',
            inPantry: true,
          },
          { name: 'Basil', recipeTitle: 'Pasta Sauce', recipeId: 'r-1' },
        ],
        count: 2,
      },
    } as AxiosResponse<{ missingIngredients: MissingIngredient[]; count: number }>);

    mockedMealPlanApi.addToShoppingList.mockResolvedValue({
      data: {
        message: 'Added 2 ingredients to shopping list',
        shoppingList: { id: 'list-99' },
      },
    } as AxiosResponse<{ message: string; shoppingList?: { id: string } }>);

    renderIntegration('plan-4');

    fireEvent.click(screen.getByRole('button', { name: /check missing ingredients/i }));

    await waitFor(() => {
      expect(screen.getByText(/Found 2 ingredients you need to buy/i)).toBeInTheDocument();
    });
    // Covered item gets the badge; uncovered item does not
    expect(screen.getByTestId('in-pantry-0')).toBeInTheDocument();
    expect(screen.getByText('in pantry')).toBeInTheDocument();
    expect(screen.queryAllByText('in pantry')).toHaveLength(1);

    // Default mode is mark; switch to exclude and add
    expect(screen.getByTestId('pantry-mode-mark')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('pantry-mode-exclude'));
    expect(screen.getByTestId('pantry-mode-exclude')).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByRole('button', { name: /add to shopping list/i }));

    await waitFor(() => {
      expect(mockedMealPlanApi.addToShoppingList).toHaveBeenCalledWith('plan-4', {
        pantryMode: 'exclude',
      });
    });
  });

  it('shows pantry-complete message when no ingredients are missing', async () => {
    mockedMealPlanApi.getMissingIngredients.mockResolvedValue({
      data: { missingIngredients: [] as MissingIngredient[], count: 0 },
    } as AxiosResponse<{ missingIngredients: MissingIngredient[]; count: number }>);

    renderIntegration('plan-2');

    fireEvent.click(screen.getByRole('button', { name: /check missing ingredients/i }));

    await waitFor(() => {
      expect(screen.getByText(/You have all ingredients in your pantry/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /add to shopping list/i })).not.toBeInTheDocument();
  });

  it('handles API errors gracefully without crashing', async () => {
    mockedMealPlanApi.getMissingIngredients.mockRejectedValue(new Error('Network error'));

    renderIntegration('plan-3');

    fireEvent.click(screen.getByRole('button', { name: /check missing ingredients/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /check missing ingredients/i })).not.toBeDisabled();
    });
  });
});
