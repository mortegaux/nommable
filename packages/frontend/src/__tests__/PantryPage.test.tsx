import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import type { AxiosResponse } from 'axios';
import type { PantryItem, PantryLocationInfo } from '@nommable/shared';
import PantryPage from '../features/pantry/PantryPage';
import { pantryApi } from '@/services/api';

vi.mock('@/services/api', () => ({
  pantryApi: {
    getAll: vi.fn(),
    getExpiring: vi.fn(),
    getLowStock: vi.fn(),
    getLocations: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    toggleLowStock: vi.fn(),
    updateQuantity: vi.fn(),
    createLocation: vi.fn(),
    updateLocation: vi.fn(),
    deleteLocation: vi.fn(),
  },
}));

vi.mock('@/hooks/useAIStatus', () => ({
  useAIStatus: () => ({ isReady: false, isLoading: false }),
  aiNotConfiguredClass: 'opacity-50',
  AISetupBadge: () => <span>AI Setup</span>,
}));

/** Build a mock AxiosResponse so mocked API calls stay type-checked. */
function mockResponse<T>(data: T): AxiosResponse<T> {
  return {
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config: {} as AxiosResponse<T>['config'],
  };
}

const mockItems: PantryItem[] = [
  {
    id: 'item-1',
    userId: 'user-1',
    name: 'Basmati Rice',
    quantity: 2,
    unit: 'kg',
    category: 'Grains & Pasta',
    location: 'Pantry',
    isLowStock: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: 'item-2',
    userId: 'user-1',
    name: 'Whole Milk',
    quantity: 0.5,
    unit: 'L',
    category: 'Dairy',
    location: 'Refrigerator',
    isLowStock: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
];

const mockLocations: PantryLocationInfo[] = [
  { id: 'loc-1', name: 'Pantry', isDefault: true, itemCount: 1 },
  { id: 'loc-2', name: 'Refrigerator', isDefault: true, itemCount: 1 },
  { id: 'loc-3', name: 'Freezer', isDefault: true, itemCount: 0 },
  { id: 'loc-4', name: 'Spice Rack', isDefault: true, itemCount: 0 },
  { id: 'loc-5', name: 'Cabinet', isDefault: true, itemCount: 0 },
  { id: 'loc-6', name: 'Other', isDefault: true, itemCount: 0 },
];

describe('PantryPage (#30, #31, #32, #33)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(pantryApi.getAll).mockResolvedValue(mockResponse<PantryItem[]>(mockItems));
    vi.mocked(pantryApi.getExpiring).mockResolvedValue(mockResponse<PantryItem[]>([]));
    vi.mocked(pantryApi.getLowStock).mockResolvedValue(mockResponse<PantryItem[]>([mockItems[1]]));
    vi.mocked(pantryApi.getLocations).mockResolvedValue(mockResponse<PantryLocationInfo[]>(mockLocations));
  });

  it('renders pantry items in responsive grid with prominent low-stock visual distinction (#30)', async () => {
    const { container } = render(<PantryPage />);

    await waitFor(() => {
      expect(screen.getByText('Basmati Rice')).toBeInTheDocument();
      expect(screen.getByText('Whole Milk')).toBeInTheDocument();
    });

    // Check responsive grid container for wide screens
    const gridContainer = container.querySelector('.md\\:grid-cols-2');
    expect(gridContainer).toBeInTheDocument();

    // Check prominent low-stock styling & badge
    expect(screen.getByText('Low stock')).toBeInTheDocument();
  });

  it('provides an AlertTriangle low-stock button with clear accessible labels and tooltips (#31)', async () => {
    render(<PantryPage />);

    await waitFor(() => {
      expect(screen.getByText('Whole Milk')).toBeInTheDocument();
    });

    // Find the low-stock button for item-2 (Whole Milk - isLowStock: true)
    const lowStockBtn = screen.getByLabelText('Low stock active for Whole Milk — tap to clear flag');
    expect(lowStockBtn).toBeInTheDocument();
    expect(lowStockBtn).toHaveAttribute('aria-pressed', 'true');
    expect(lowStockBtn).toHaveAttribute('title', 'Low stock — tap to clear flag');

    // Click toggle
    vi.mocked(pantryApi.toggleLowStock).mockResolvedValue(mockResponse<PantryItem>({ ...mockItems[1], isLowStock: false }));
    fireEvent.click(lowStockBtn);
    expect(pantryApi.toggleLowStock).toHaveBeenCalledWith('item-2');
  });

  it('opens pre-filled edit dialog and submits updates on save (#32)', async () => {
    render(<PantryPage />);

    await waitFor(() => {
      expect(screen.getByText('Basmati Rice')).toBeInTheDocument();
    });

    // Click Edit button for Basmati Rice
    const editBtn = screen.getByLabelText('Edit Basmati Rice');
    fireEvent.click(editBtn);

    // Dialog appears with pre-filled inputs
    expect(screen.getByText('Edit "Basmati Rice"')).toBeInTheDocument();
    const nameInput = screen.getByLabelText('Item name *');
    expect(nameInput).toHaveValue('Basmati Rice');

    // Change quantity and submit
    const qtyInput = screen.getByLabelText('Quantity *');
    fireEvent.change(qtyInput, { target: { value: '3.5' } });

    vi.mocked(pantryApi.update).mockResolvedValue(mockResponse<PantryItem>({ ...mockItems[0], quantity: 3.5 }));
    const saveBtn = screen.getByRole('button', { name: 'Save changes' });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(pantryApi.update).toHaveBeenCalledWith(
        'item-1',
        expect.objectContaining({
          name: 'Basmati Rice',
          quantity: 3.5,
        })
      );
    });
  });

  it('opens storage locations manager modal and lists locations with item counts (#33)', async () => {
    render(<PantryPage />);

    await waitFor(() => {
      expect(screen.getByText('Basmati Rice')).toBeInTheDocument();
    });

    // Click Locations button in header
    const locationsBtn = screen.getByRole('button', { name: 'Manage storage locations' });
    fireEvent.click(locationsBtn);

    // Verify modal header and locations list
    expect(screen.getByText('Manage storage locations')).toBeInTheDocument();
    expect(screen.getByText('Configured locations (6)')).toBeInTheDocument();
    expect(screen.getAllByText('1 item').length).toBe(2);
  });
});
