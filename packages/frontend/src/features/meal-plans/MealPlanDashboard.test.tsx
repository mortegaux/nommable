import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import type { AxiosResponse } from 'axios';
import type { MealPlan } from '@nommable/shared';
import MealPlanDashboard from './MealPlanDashboard';
import { mealPlanApi } from '@/services/api';

vi.mock('@/services/api', () => ({
  mealPlanApi: {
    getById: vi.fn(),
    exportToCalendar: vi.fn(),
    getMissingIngredients: vi.fn(),
    addToShoppingList: vi.fn(),
  },
}));

const mockedMealPlanApi = vi.mocked(mealPlanApi);

describe('MealPlanDashboard weekly grid layout (#108)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders a 7-column week grid with meals and empty day placeholders', async () => {
    mockedMealPlanApi.getById.mockResolvedValue({
      data: {
        id: 'plan-week-1',
        name: 'Week 1 Plan',
        description: 'Family dinners',
        startDate: '2026-12-01',
        endDate: '2026-12-07',
        meals: [
          {
            id: 'm-1',
            date: '2026-12-01T00:00:00.000Z',
            mealType: 'dinner',
            servings: 4,
            notes: '[18:30] Serve with salad',
            recipe: {
              id: 'rec-1',
              title: 'Baked Ziti',
              prepTime: 15,
              cookTime: 30,
              nutrition: { calories: 550, protein: 28, carbohydrates: 60, fat: 18 },
            },
          },
          {
            id: 'm-2',
            date: '2026-12-03T00:00:00.000Z',
            mealType: 'lunch',
            servings: 2,
            notes: '',
            recipe: {
              id: 'rec-1',
              title: 'Baked Ziti',
              prepTime: 15,
              cookTime: 30,
            },
          },
        ],
      },
    } as unknown as AxiosResponse<MealPlan>);

    render(
      <MemoryRouter initialEntries={['/meal-plans/plan-week-1']}>
        <Routes>
          <Route path="/meal-plans/:id" element={<MealPlanDashboard />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Week 1 Plan' })).toBeInTheDocument();
    });

    // All 7 days of the week are rendered as columns
    for (let d = 1; d <= 7; d++) {
      expect(screen.getByTestId(`day-column-2026-12-0${d}`)).toBeInTheDocument();
    }

    expect(screen.getAllByText('Baked Ziti')).toHaveLength(2);
    expect(screen.getByText('Serve with salad')).toBeInTheDocument();
    expect(screen.getByText('Nutrition overview (avg/day)')).toBeInTheDocument();
    expect(screen.getByText('7 days')).toBeInTheDocument();
  });
});
