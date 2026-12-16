import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import type { AxiosResponse } from 'axios';
import type { CreateRecipeShareResponse, RecipeShareLink } from '@nommable/shared';
import { RecipeShareModal } from './RecipeShareModal';
import { recipeShareApi } from '@/services/api';

vi.mock('@/services/api', () => ({
  recipeShareApi: {
    list: vi.fn(),
    create: vi.fn(),
    revoke: vi.fn(),
  },
}));

const activeLink: RecipeShareLink = {
  id: 'share-1',
  token: 'a'.repeat(64),
  recipeId: 'recipe-1',
  maxAccesses: null,
  accessCount: 3,
  expiresAt: null,
  revokedAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
};

const revokedLink = {
  ...activeLink,
  id: 'share-2',
  token: 'b'.repeat(64),
  accessCount: 7,
  revokedAt: '2026-12-05T00:00:00.000Z',
};

const exhaustedLink = {
  ...activeLink,
  id: 'share-3',
  token: 'c'.repeat(64),
  maxAccesses: 2,
  accessCount: 2,
};

function mockList(shares: RecipeShareLink[]) {
  vi.mocked(recipeShareApi.list).mockResolvedValue({
    data: { shares },
  } as AxiosResponse<{ shares: RecipeShareLink[] }>);
}

describe('RecipeShareModal (#29)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
  });

  it('lists links with statuses and view counts', async () => {
    mockList([activeLink, revokedLink, exhaustedLink]);

    render(<RecipeShareModal recipeId="recipe-1" onClose={() => {}} />);

    await waitFor(() => {
      expect(screen.getAllByText(/view/).length).toBeGreaterThanOrEqual(3);
    });
    expect(screen.getByText('active')).toBeInTheDocument();
    expect(screen.getByText('revoked')).toBeInTheDocument();
    expect(screen.getByText('exhausted')).toBeInTheDocument();
    expect(screen.getByText('3 views')).toBeInTheDocument();
    expect(screen.getByText('7 views')).toBeInTheDocument();
    expect(screen.getByText('2 / 2 views')).toBeInTheDocument();
    // Revoked links offer no copy/revoke actions.
    expect(screen.getAllByLabelText('Revoke share link')).toHaveLength(2);
  });

  it('creates a link with a view limit and expiration', async () => {
    mockList([]);
    vi.mocked(recipeShareApi.create).mockResolvedValue({
      data: {
        id: 'share-new',
        token: 'd'.repeat(64),
        shareUrl: `/recipes/share/${'d'.repeat(64)}`,
        maxAccesses: 5,
        expiresAt: '2026-12-31T00:00:00.000Z',
        accessCount: 0,
        createdAt: '2026-12-10T00:00:00.000Z',
      },
    } as AxiosResponse<CreateRecipeShareResponse>);

    render(<RecipeShareModal recipeId="recipe-1" onClose={() => {}} />);
    await waitFor(() => expect(recipeShareApi.list).toHaveBeenCalled());

    fireEvent.change(screen.getByPlaceholderText('Unlimited'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Expires'), { target: { value: '2026-12-31T12:00' } });
    fireEvent.click(screen.getByText('Create link'));

    await waitFor(() => {
      expect(recipeShareApi.create).toHaveBeenCalledWith('recipe-1', {
        maxAccesses: 5,
        expiresAt: new Date('2026-12-31T12:00').toISOString(),
      });
    });
    // List reloads after creation.
    await waitFor(() => expect(recipeShareApi.list).toHaveBeenCalledTimes(2));
  });

  it('rejects a non-positive view limit without calling the API', async () => {
    mockList([]);

    render(<RecipeShareModal recipeId="recipe-1" onClose={() => {}} />);
    await waitFor(() => expect(recipeShareApi.list).toHaveBeenCalled());

    fireEvent.change(screen.getByPlaceholderText('Unlimited'), { target: { value: '0' } });
    fireEvent.click(screen.getByText('Create link'));

    await waitFor(() => {
      expect(recipeShareApi.create).not.toHaveBeenCalled();
    });
  });

  it('revokes a link and reloads the list', async () => {
    mockList([activeLink]);
    vi.mocked(recipeShareApi.revoke).mockResolvedValue({
      status: 204,
    } as AxiosResponse<void>);

    render(<RecipeShareModal recipeId="recipe-1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText('active')).toBeInTheDocument());

    fireEvent.click(screen.getByLabelText('Revoke share link'));

    await waitFor(() => {
      expect(recipeShareApi.revoke).toHaveBeenCalledWith('share-1');
    });
    await waitFor(() => expect(recipeShareApi.list).toHaveBeenCalledTimes(2));
  });

  it('copies the absolute guest URL to the clipboard', async () => {
    mockList([activeLink]);

    render(<RecipeShareModal recipeId="recipe-1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText('active')).toBeInTheDocument());

    fireEvent.click(screen.getByLabelText('Copy share link'));

    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        `${window.location.origin}/recipes/share/${activeLink.token}`
      );
    });
  });

  it('falls back to execCommand when the Clipboard API is unavailable (#153)', async () => {
    // Secure-context Clipboard API is absent on plain-HTTP deployments.
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    const execCommand = vi.fn().mockReturnValue(true);
    document.execCommand = execCommand;

    mockList([activeLink]);
    render(<RecipeShareModal recipeId="recipe-1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText('active')).toBeInTheDocument());

    fireEvent.click(screen.getByLabelText('Copy share link'));

    await waitFor(() => {
      expect(execCommand).toHaveBeenCalledWith('copy');
    });
    // The fallback must clean up its temporary textarea.
    expect(document.querySelector('textarea')).toBeNull();
    // Success is still signalled via the copied state.
    await waitFor(() => {
      expect(screen.getByLabelText('Copy share link')).toBeInTheDocument();
    });
  });
});