import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { ApiTokensSection } from './ApiTokensSection';
import { tokenApi } from '@/services/api';

vi.mock('@/services/api', () => ({
  tokenApi: {
    list: vi.fn(),
    create: vi.fn(),
    revoke: vi.fn(),
  },
}));

const mockedTokenApi = vi.mocked(tokenApi);

describe('ApiTokensSection (#109, #111)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists active tokens, creates a new token showing raw value once, and revokes tokens', async () => {
    mockedTokenApi.list.mockResolvedValue({
      data: {
        tokens: [
          {
            id: 'tok-1',
            name: 'Existing HA',
            tokenPrefix: 'nom_11112222',
            lastUsedAt: null,
            expiresAt: null,
            revokedAt: null,
            createdAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      },
    } as any);

    mockedTokenApi.create.mockResolvedValue({
      data: {
        token: 'nom_secret_token_value_123456',
        record: {
          id: 'tok-2',
          name: 'Home Assistant',
          tokenPrefix: 'nom_secret_t',
          lastUsedAt: null,
          expiresAt: null,
          revokedAt: null,
          createdAt: '2026-12-03T00:00:00.000Z',
        },
      },
    } as any);

    mockedTokenApi.revoke.mockResolvedValue({ data: { message: 'API token revoked' } } as any);

    render(<ApiTokensSection />);

    await waitFor(() => {
      expect(screen.getByText('Existing HA')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/token name/i), {
      target: { value: 'Home Assistant' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create token/i }));

    await waitFor(() => {
      expect(screen.getByText('nom_secret_token_value_123456')).toBeInTheDocument();
      expect(screen.getByText('Home Assistant')).toBeInTheDocument();
    });

    const revokeButtons = screen.getAllByRole('button', { name: /revoke/i });
    fireEvent.click(revokeButtons[0]);

    await waitFor(() => {
      expect(mockedTokenApi.revoke).toHaveBeenCalledWith('tok-2');
      expect(screen.queryByText('Home Assistant')).not.toBeInTheDocument();
    });
  });
});
