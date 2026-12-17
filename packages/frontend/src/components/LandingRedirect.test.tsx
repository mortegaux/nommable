import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { LandingRedirect } from './LandingRedirect';
import { preferencesApi } from '@/services/api';

vi.mock('@/services/api', () => ({
  preferencesApi: {
    getPreferences: vi.fn(),
  },
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderAtRoot() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<LandingRedirect />} />
        <Route path="*" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('LandingRedirect (issue #178)', () => {
  beforeEach(() => {
    vi.mocked(preferencesApi.getPreferences).mockReset();
  });

  it('navigates to the configured landing page', async () => {
    vi.mocked(preferencesApi.getPreferences).mockResolvedValue({
      data: { defaultLandingPage: 'recipes' },
    } as never);

    renderAtRoot();
    await waitFor(() => {
      expect(screen.getByTestId('location').textContent).toBe('/recipes');
    });
  });

  it('falls back to /dashboard when no preference is set', async () => {
    vi.mocked(preferencesApi.getPreferences).mockResolvedValue({ data: {} } as never);

    renderAtRoot();
    await waitFor(() => {
      expect(screen.getByTestId('location').textContent).toBe('/dashboard');
    });
  });

  it('falls back to /dashboard for a value outside the allowlist', async () => {
    vi.mocked(preferencesApi.getPreferences).mockResolvedValue({
      data: { defaultLandingPage: 'not-a-route' },
    } as never);

    renderAtRoot();
    await waitFor(() => {
      expect(screen.getByTestId('location').textContent).toBe('/dashboard');
    });
  });

  it('falls back to /dashboard when the request fails', async () => {
    vi.mocked(preferencesApi.getPreferences).mockRejectedValue(new Error('network'));

    renderAtRoot();
    await waitFor(() => {
      expect(screen.getByTestId('location').textContent).toBe('/dashboard');
    });
  });
});