import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import type { AxiosResponse } from 'axios';
import { ApiTokensSection } from './ApiTokensSection';
import { tokenApi, type ApiTokenRecord } from '@/services/api';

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
    const existingToken: ApiTokenRecord = {
      id: 'tok-1',
      name: 'Existing HA',
      tokenPrefix: 'nom_11112222',
      scope: 'full',
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    mockedTokenApi.list.mockResolvedValue({ data: { tokens: [existingToken] } } as AxiosResponse<{
      tokens: ApiTokenRecord[];
    }>);

    const newToken: ApiTokenRecord = {
      id: 'tok-2',
      name: 'Home Assistant',
      tokenPrefix: 'nom_secret_t',
      scope: 'full',
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
      createdAt: '2026-12-03T00:00:00.000Z',
    };
    mockedTokenApi.create.mockResolvedValue({
      data: { token: 'nom_secret_token_value_123456', record: newToken },
    } as AxiosResponse<{ token: string; record: ApiTokenRecord }>);

    mockedTokenApi.revoke.mockResolvedValue({
      data: { message: 'API token revoked' },
    } as AxiosResponse<{ message: string }>);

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

    // Default scope is full API access (M-4: feed URLs need feed-scoped tokens).
    expect(mockedTokenApi.create).toHaveBeenCalledWith({
      name: 'Home Assistant',
      expiresInDays: undefined,
      scope: 'full',
    });
    expect(screen.getByText(/This is a full-access token/i)).toBeInTheDocument();

    const revokeButtons = screen.getAllByRole('button', { name: /revoke/i });
    fireEvent.click(revokeButtons[0]);

    await waitFor(() => {
      expect(mockedTokenApi.revoke).toHaveBeenCalledWith('tok-2');
      expect(screen.queryByText('Home Assistant')).not.toBeInTheDocument();
    });
  });

  it('creates a calendar-feed token and offers the iCal URL copy button', async () => {
    mockedTokenApi.list.mockResolvedValue({
      data: { tokens: [] as ApiTokenRecord[] },
    } as AxiosResponse<{ tokens: ApiTokenRecord[] }>);
    const feedToken: ApiTokenRecord = {
      id: 'tok-3',
      name: 'Apple Calendar',
      tokenPrefix: 'nom_feed_to',
      scope: 'feed',
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
      createdAt: '2026-12-04T00:00:00.000Z',
    };
    mockedTokenApi.create.mockResolvedValue({
      data: { token: 'nom_feed_token_value_123456', record: feedToken },
    } as AxiosResponse<{ token: string; record: ApiTokenRecord }>);

    render(<ApiTokensSection />);

    await waitFor(() => {
      expect(screen.getByText('No active API tokens yet.')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/token name/i), {
      target: { value: 'Apple Calendar' },
    });
    fireEvent.change(screen.getByLabelText(/scope/i), { target: { value: 'feed' } });
    fireEvent.click(screen.getByRole('button', { name: /create token/i }));

    await waitFor(() => {
      expect(mockedTokenApi.create).toHaveBeenCalledWith({
        name: 'Apple Calendar',
        expiresInDays: undefined,
        scope: 'feed',
      });
      expect(screen.getByRole('button', { name: /copy ical url/i })).toBeInTheDocument();
    });
  });
});
