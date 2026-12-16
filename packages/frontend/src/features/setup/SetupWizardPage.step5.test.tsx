import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import type { AxiosResponse } from 'axios';
import type { User } from '@nommable/shared';
import SetupWizardPage from './SetupWizardPage';
import { setupApi } from '@/services/api';
import { useAuthStore } from '@/store/auth.store';

vi.mock('@/services/api', () => ({
  setupApi: {
    getStatus: vi.fn(),
    complete: vi.fn(),
  },
}));

const mockedSetupApi = vi.mocked(setupApi);

describe('SetupWizardPage completion flow (#102, #111)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      needsSetup: true,
      isLoading: false,
      user: null,
      token: null,
      authError: null,
    });

    mockedSetupApi.getStatus.mockResolvedValue({
      data: { needsSetup: true, managedKeyDetected: true },
    } as AxiosResponse<{ needsSetup: boolean; managedKeyDetected?: boolean }>);

    const user = { id: 'admin-1', username: 'admin', role: 'admin' } as User;
    mockedSetupApi.complete.mockResolvedValue({
      data: {
        message: 'Setup complete',
        user,
        token: 'tok-123',
        accessToken: 'tok-123',
        managedKeyDetected: true,
      },
    } as AxiosResponse<{
      message: string;
      user: User;
      token: string;
      accessToken: string;
      managedKeyDetected?: boolean;
    }>);
  });

  it('reaches Step 5 completion screen even after setAuthFromSetup clears needsSetup', async () => {
    render(
      <MemoryRouter initialEntries={['/setup']}>
        <Routes>
          <Route path="/setup" element={<SetupWizardPage />} />
          <Route path="/" element={<div>Home Dashboard</div>} />
          <Route path="/recipes" element={<div>Recipes Page</div>} />
        </Routes>
      </MemoryRouter>
    );

    // Step 1: Admin account
    fireEvent.change(screen.getByLabelText(/^password \(minimum/i), {
      target: { value: 'StrongPass123!' },
    });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: 'StrongPass123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    // Step 2: Skip Email / SMTP
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /skip for now/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /skip for now/i }));

    // Step 3: Library mode
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /continue/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    // Step 4: Complete setup
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /complete setup/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /complete setup/i }));

    // Step 5: Completion screen must render instead of immediately redirecting to /
    await waitFor(() => {
      expect(screen.getByText(/your nommable server is ready/i)).toBeInTheDocument();
    });
    expect(useAuthStore.getState().needsSetup).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /go to dashboard/i }));
    await waitFor(() => {
      expect(screen.getByText('Recipes Page')).toBeInTheDocument();
    });
  });
});
