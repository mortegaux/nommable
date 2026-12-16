import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import type { AxiosResponse } from 'axios';
import type { ShoppingList, UserPreferences, MissingIngredient } from '@nommable/shared';
import ShoppingListsPage from './ShoppingListsPage';
import { MealPlanShoppingListIntegration } from '../meal-plans/MealPlanShoppingListIntegration';
import { shoppingListApi, mealPlanApi, preferencesApi } from '@/services/api';

vi.mock('@/services/api', () => ({
  shoppingListApi: {
    getAll: vi.fn(),
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    toggleItem: vi.fn(),
  },
  mealPlanApi: {
    getMissingIngredients: vi.fn(),
    addToShoppingList: vi.fn(),
  },
  preferencesApi: {
    getPreferences: vi.fn(),
    updatePreferences: vi.fn(),
    deletePreferences: vi.fn(),
  },
}));

const mockedShoppingListApi = vi.mocked(shoppingListApi);
const mockedMealPlanApi = vi.mocked(mealPlanApi);
const mockedPreferencesApi = vi.mocked(preferencesApi);

const list1: ShoppingList = {
  id: 'list-1',
  userId: 'user-1',
  name: 'Weekly Groceries',
  items: [
    {
      id: 'item-1',
      shoppingListId: 'list-1',
      name: 'Milk',
      quantity: 1,
      unit: 'L',
      category: 'Dairy',
      checked: false,
      order: 0,
    },
  ],
  createdAt: new Date(),
  updatedAt: new Date(),
};

const list2: ShoppingList = {
  id: 'list-2',
  userId: 'user-1',
  name: 'Meal Plan Ingredients',
  items: [
    {
      id: 'item-2',
      shoppingListId: 'list-2',
      name: 'Pasta',
      quantity: 500,
      unit: 'g',
      category: 'Pantry',
      checked: false,
      order: 0,
    },
  ],
  createdAt: new Date(),
  updatedAt: new Date(),
};

const list3: ShoppingList = {
  id: 'list-3',
  userId: 'user-1',
  name: 'Merged Items',
  items: [
    {
      id: 'item-3',
      shoppingListId: 'list-3',
      name: 'Onion',
      quantity: 5,
      unit: 'piece',
      category: 'Produce',
      checked: false,
      order: 0,
      sources: [
        { recipeId: 'recipe-a', name: 'Chili Night' },
        { recipeId: 'recipe-b', name: 'Taco Tuesday' },
      ],
    },
  ],
  createdAt: new Date(),
  updatedAt: new Date(),
};

// Issue #22 fixtures: an item flagged as already in the pantry, and a
// two-category list for exercising the custom category order.
const list4: ShoppingList = {
  id: 'list-4',
  userId: 'user-1',
  name: 'Baking List',
  items: [
    {
      id: 'item-4',
      shoppingListId: 'list-4',
      name: 'Flour',
      quantity: 500,
      unit: 'g',
      category: 'Pantry',
      checked: false,
      order: 0,
      inPantry: true,
    },
  ],
  createdAt: new Date(),
  updatedAt: new Date(),
};

const list5: ShoppingList = {
  id: 'list-5',
  userId: 'user-1',
  name: 'Order Test',
  items: [
    {
      id: 'item-5a',
      shoppingListId: 'list-5',
      name: 'Milk',
      quantity: 1,
      unit: 'L',
      category: 'Dairy',
      checked: false,
      order: 0,
    },
    {
      id: 'item-5b',
      shoppingListId: 'list-5',
      name: 'Apples',
      quantity: 6,
      unit: 'piece',
      category: 'Produce',
      checked: false,
      order: 1,
    },
  ],
  createdAt: new Date(),
  updatedAt: new Date(),
};

function renderShoppingLists(initialEntry: string, state?: unknown) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: initialEntry, state }]}>
      <Routes>
        <Route path="/shopping-lists" element={<ShoppingListsPage />} />
        <Route path="/shopping-lists/:id" element={<ShoppingListsPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('ShoppingListsPage /shopping-lists/:id routing (issue #54)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedShoppingListApi.getAll.mockResolvedValue({
      data: [list1, list2],
      total: 2,
      totalPages: 1,
      page: 1,
      pageSize: 20,
    });
    mockedPreferencesApi.getPreferences.mockResolvedValue({
      data: {},
    } as AxiosResponse<UserPreferences>);
  });

  it('selects the list addressed by the URL id instead of the first list', async () => {
    renderShoppingLists('/shopping-lists/list-2');

    // Only the addressed list's items render in the detail view.
    await waitFor(() => expect(screen.getByText(/Pasta/)).toBeTruthy());
    expect(screen.queryByText(/Milk/)).toBeNull();
  });

  it('selects the first list on plain /shopping-lists', async () => {
    renderShoppingLists('/shopping-lists');

    await waitFor(() => expect(screen.getByText(/Milk/)).toBeTruthy());
    expect(screen.queryByText(/Pasta/)).toBeNull();
  });

  it('falls back to the first list for an unknown id instead of a blank page', async () => {
    renderShoppingLists('/shopping-lists/does-not-exist');

    await waitFor(() => expect(screen.getByText(/Milk/)).toBeTruthy());
  });

  it('still honors navigation state selectedListId when the URL has no id', async () => {
    renderShoppingLists('/shopping-lists', { selectedListId: 'list-2' });

    await waitFor(() => expect(screen.getByText(/Pasta/)).toBeTruthy());
    expect(screen.queryByText(/Milk/)).toBeNull();
  });

  it('keeps the URL in sync when picking another list in the sidebar', async () => {
    let observedPath = '';
    function LocationSpy() {
      observedPath = useLocation().pathname;
      return null;
    }
    render(
      <MemoryRouter initialEntries={['/shopping-lists']}>
        <LocationSpy />
        <Routes>
          <Route path="/shopping-lists" element={<ShoppingListsPage />} />
          <Route path="/shopping-lists/:id" element={<ShoppingListsPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByText(/Milk/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Select Meal Plan Ingredients' }));

    await waitFor(() => expect(observedPath).toBe('/shopping-lists/list-2'));
    expect(screen.getByText(/Pasta/)).toBeTruthy();
  });

  it('shows recipe provenance on merged items (#22)', async () => {
    mockedShoppingListApi.getAll.mockResolvedValue({
      data: [list3],
      total: 1,
      totalPages: 1,
      page: 1,
      pageSize: 20,
    });
    renderShoppingLists('/shopping-lists/list-3');

    await waitFor(() => expect(screen.getByText(/Onion/)).toBeTruthy());
    const badge = screen.getByTestId('item-sources-item-3');
    expect(badge.textContent).toBe('2 recipes');
    expect(badge.getAttribute('title')).toBe('From: Chili Night, Taco Tuesday');
  });

  it('shows the in-pantry badge on covered items (#22)', async () => {
    mockedShoppingListApi.getAll.mockResolvedValue({
      data: [list4],
      total: 1,
      totalPages: 1,
      page: 1,
      pageSize: 20,
    });
    renderShoppingLists('/shopping-lists/list-4');

    await waitFor(() => expect(screen.getByText(/Flour/)).toBeTruthy());
    const badge = screen.getByTestId('item-inpantry-item-4');
    expect(badge.textContent).toBe('in pantry');
  });

  it('sorts categories by the saved shoppingCategoryOrder preference (#22)', async () => {
    mockedPreferencesApi.getPreferences.mockResolvedValue({
      data: { shoppingCategoryOrder: ['Dairy', 'Produce'] },
    } as AxiosResponse<UserPreferences>);
    mockedShoppingListApi.getAll.mockResolvedValue({
      data: [list5],
      total: 1,
      totalPages: 1,
      page: 1,
      pageSize: 20,
    });
    renderShoppingLists('/shopping-lists/list-5');

    await waitFor(() => expect(screen.getByText(/Milk/)).toBeTruthy());
    // Default order is Produce before Dairy; the saved preference flips it.
    const dairy = screen.getByRole('button', { name: /^Dairy/ });
    const produce = screen.getByRole('button', { name: /^Produce/ });
    expect(
      dairy.compareDocumentPosition(produce) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('edits and saves the category order from the list header (#22)', async () => {
    mockedShoppingListApi.getAll.mockResolvedValue({
      data: [list5],
      total: 1,
      totalPages: 1,
      page: 1,
      pageSize: 20,
    });
    mockedPreferencesApi.updatePreferences.mockResolvedValue({
      data: {},
    } as AxiosResponse<UserPreferences>);
    renderShoppingLists('/shopping-lists/list-5');

    await waitFor(() => expect(screen.getByText(/Milk/)).toBeTruthy());

    fireEvent.click(screen.getByTestId('category-order-button'));
    await waitFor(() => expect(screen.getByTestId('category-order-list')).toBeTruthy());

    const orderList = screen.getByTestId('category-order-list');
    let rows = within(orderList).getAllByRole('listitem');
    // Default order: Produce first, Dairy second.
    expect(within(rows[0]).getByText('Produce')).toBeTruthy();
    expect(within(rows[1]).getByText('Dairy')).toBeTruthy();

    // Move Produce below Dairy.
    fireEvent.click(screen.getByTestId('move-down-Produce'));
    rows = within(screen.getByTestId('category-order-list')).getAllByRole('listitem');
    expect(within(rows[0]).getByText('Dairy')).toBeTruthy();
    expect(within(rows[1]).getByText('Produce')).toBeTruthy();

    // Reset restores the default order.
    fireEvent.click(screen.getByTestId('reset-category-order'));
    rows = within(screen.getByTestId('category-order-list')).getAllByRole('listitem');
    expect(within(rows[0]).getByText('Produce')).toBeTruthy();

    // Reorder and save.
    fireEvent.click(screen.getByTestId('move-down-Produce'));
    fireEvent.click(screen.getByTestId('save-category-order'));

    await waitFor(() => {
      expect(mockedPreferencesApi.updatePreferences).toHaveBeenCalledTimes(1);
    });
    const saved = mockedPreferencesApi.updatePreferences.mock.calls[0][0];
    const savedOrder: string[] = saved.shoppingCategoryOrder!;
    expect(savedOrder.indexOf('Dairy')).toBeLessThan(savedOrder.indexOf('Produce'));

    // Modal closed and the list re-sorted accordingly.
    await waitFor(() => expect(screen.queryByTestId('category-order-list')).toBeNull());
    const dairy = screen.getByRole('button', { name: /^Dairy/ });
    const produce = screen.getByRole('button', { name: /^Produce/ });
    expect(
      dairy.compareDocumentPosition(produce) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });
});

describe('MealPlanShoppingListIntegration add-to-shopping-list flow (issue #54)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedMealPlanApi.getMissingIngredients.mockResolvedValue({
      data: {
        missingIngredients: [
          {
            name: 'Pasta',
            quantity: 500,
            unit: 'g',
            recipeTitle: 'Spaghetti',
            recipeId: 'recipe-1',
          },
        ],
        count: 1,
      },
    } as AxiosResponse<{ missingIngredients: MissingIngredient[]; count: number }>);
    mockedMealPlanApi.addToShoppingList.mockResolvedValue({
      data: {
        message: 'Added to shopping list',
        shoppingList: { id: 'list-2' },
      },
    } as AxiosResponse<{ message: string; shoppingList?: { id: string } }>);
  });

  it('navigates to /shopping-lists/<id>, which the router now serves', async () => {
    let observedPath = '';
    function LocationSpy() {
      observedPath = useLocation().pathname;
      return null;
    }
    render(
      <MemoryRouter initialEntries={['/meal-plans/plan-1']}>
        <LocationSpy />
        <Routes>
          <Route
            path="/meal-plans/:id"
            element={<MealPlanShoppingListIntegration mealPlanId="plan-1" />}
          />
          <Route path="/shopping-lists/:id" element={<div>shopping list detail</div>} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: /Check Missing Ingredients/i }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Add to Shopping List/i })).toBeTruthy()
    );
    fireEvent.click(screen.getByRole('button', { name: /Add to Shopping List/i }));

    await waitFor(() => expect(observedPath).toBe('/shopping-lists/list-2'));
    expect(screen.getByText('shopping list detail')).toBeTruthy();
  });
});
