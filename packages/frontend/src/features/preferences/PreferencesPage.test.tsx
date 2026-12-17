import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PreferencesPage from './PreferencesPage';
import { preferencesApi } from '@/services/api';

vi.mock('@/services/api', () => ({
  preferencesApi: {
    getPreferences: vi.fn(),
    updatePreferences: vi.fn(),
  },
}));

// The mocked module exposes plain vi.fn()s. Cast to the loose Mock type so
// fixtures don't have to satisfy the full AxiosResponse/UserPreferences
// shapes — the component only reads `data`.
const getPreferences = preferencesApi.getPreferences as unknown as Mock;
const updatePreferences = preferencesApi.updatePreferences as unknown as Mock;

/** A loaded-preferences response with the required server fields filled in. */
function loadedPreferences(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      id: 'p1',
      userId: 'u1',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
      ...overrides,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PreferencesPage', () => {
  it('shows only the dietary section when section="dietary"', async () => {
    getPreferences.mockResolvedValue(loadedPreferences());
    render(<PreferencesPage section="dietary" />);

    expect(await screen.findByRole('button', { name: 'Vegetarian' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Peanuts' })).toBeInTheDocument();

    // Other sections are not rendered.
    expect(screen.queryByText('Cooking profile')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Cooking skill level')).not.toBeInTheDocument();
    expect(screen.queryByText('Disliked ingredients')).not.toBeInTheDocument();
    expect(screen.queryByText('Landing page')).not.toBeInTheDocument();

    // The save row is present on every section.
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeInTheDocument();
  });

  it('preserves toggled state across section switches', async () => {
    getPreferences.mockResolvedValue(loadedPreferences());
    const user = userEvent.setup();
    const { rerender } = render(<PreferencesPage section="dietary" />);

    await user.click(await screen.findByRole('button', { name: 'Vegan' }));

    // Switch to another section and back — the wrapper keeps the state.
    rerender(<PreferencesPage section="ingredients" />);
    expect(screen.getByRole('heading', { name: 'Disliked ingredients' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Vegan' })).not.toBeInTheDocument();

    rerender(<PreferencesPage section="dietary" />);
    expect(screen.getByRole('button', { name: 'Vegan' })).toHaveClass('bg-primary');
  });

  it('Save posts the whole preferences object', async () => {
    getPreferences.mockResolvedValue(
      loadedPreferences({ dietaryRestrictions: ['Vegan'], allergies: ['Peanuts'] })
    );
    updatePreferences.mockResolvedValue({ data: {} });
    const user = userEvent.setup();
    render(<PreferencesPage section="dietary" />);

    await user.click(await screen.findByRole('button', { name: 'Gluten-Free' }));
    await user.click(screen.getByRole('button', { name: 'Save preferences' }));

    // The whole loaded object (server fields included) goes out in one PUT.
    await waitFor(() =>
      expect(updatePreferences).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'p1',
          userId: 'u1',
          dietaryRestrictions: ['Vegan', 'Gluten-Free'],
          allergies: ['Peanuts'],
        })
      )
    );
    expect(await screen.findByText('Preferences saved.')).toBeInTheDocument();
  });

  it('renders every section stacked when no section prop is given', async () => {
    getPreferences.mockResolvedValue(loadedPreferences());
    render(<PreferencesPage />);

    expect(await screen.findByRole('button', { name: 'Vegetarian' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Disliked ingredients' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Cooking profile' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Landing page' })).toBeInTheDocument();
  });
});