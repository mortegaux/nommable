import { useState, useEffect, useCallback } from 'react';
import { Copy, Check, Link2, Trash2 } from 'lucide-react';
import { Dialog } from '@/components/Dialog';
import { recipeShareApi } from '@/services/api';
import { useToastStore } from '@/store/toast.store';
import type { RecipeShareLink } from '@nommable/shared';

interface RecipeShareModalProps {
  recipeId: string;
  onClose: () => void;
}

type LinkStatus = 'active' | 'expired' | 'revoked' | 'exhausted';

function linkStatus(link: RecipeShareLink): LinkStatus {
  if (link.revokedAt) return 'revoked';
  if (link.expiresAt && new Date(link.expiresAt).getTime() <= Date.now()) return 'expired';
  if (link.maxAccesses != null && link.accessCount >= link.maxAccesses) return 'exhausted';
  return 'active';
}

const STATUS_STYLES: Record<LinkStatus, string> = {
  active: 'bg-green-100 dark:bg-green-900/40 text-green-800 dark:text-green-200',
  expired: 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200',
  revoked: 'bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-200',
  exhausted: 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300',
};

/**
 * Share-link management for a recipe - issue #29.
 *
 * Owners create public read-only links with an optional view limit and
 * expiration, see view counts per link, and revoke links. Revoking is
 * immediate and soft (history is kept for the owner).
 */
export function RecipeShareModal({ recipeId, onClose }: RecipeShareModalProps) {
  // Select actions individually: they are stable references, whereas the
  // whole-store object changes on every toast push (which would retrigger
  // the loadLinks effect below).
  const toastSuccess = useToastStore((s) => s.success);
  const toastError = useToastStore((s) => s.error);
  const [links, setLinks] = useState<RecipeShareLink[]>([]);
  const [loadingLinks, setLoadingLinks] = useState(true);
  const [maxAccesses, setMaxAccesses] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [creating, setCreating] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const loadLinks = useCallback(async () => {
    try {
      const res = await recipeShareApi.list(recipeId);
      setLinks(res.data.shares);
    } catch {
      toastError('Failed to load share links.');
    } finally {
      setLoadingLinks(false);
    }
  }, [recipeId, toastError]);

  useEffect(() => {
    loadLinks();
  }, [loadLinks]);

  const handleCreate = async () => {
    setCreating(true);
    try {
      const body: Record<string, unknown> = {};
      if (maxAccesses.trim() !== '') {
        const parsed = Number(maxAccesses);
        if (!Number.isInteger(parsed) || parsed < 1) {
          toastError('View limit must be a whole number of 1 or more.');
          setCreating(false);
          return;
        }
        body.maxAccesses = parsed;
      }
      if (expiresAt !== '') {
        const parsed = new Date(expiresAt);
        if (Number.isNaN(parsed.getTime())) {
          toastError('Expiration date is not valid.');
          setCreating(false);
          return;
        }
        body.expiresAt = parsed.toISOString();
      }
      const res = await recipeShareApi.create(recipeId, body);
      setMaxAccesses('');
      setExpiresAt('');
      await loadLinks();
      setCopiedToken(res.data.token);
      toastSuccess('Share link created.');
    } catch {
      toastError('Failed to create share link.');
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async (link: RecipeShareLink) => {
    // Rebuild the absolute URL from the token so the copy works no matter
    // how the link was created.
    const url = `${window.location.origin}/recipes/share/${link.token}`;
    try {
      // navigator.clipboard requires a secure context (HTTPS/localhost);
      // fall back to textarea + execCommand on insecure origins (#153).
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (!ok) throw new Error('execCommand copy failed');
      }
      setCopiedToken(link.token);
      toastSuccess('Share link copied to clipboard.');
    } catch {
      toastError('Failed to copy link.');
    }
  };

  const handleRevoke = async (link: RecipeShareLink) => {
    try {
      await recipeShareApi.revoke(link.id);
      await loadLinks();
      toastSuccess('Share link revoked.');
    } catch {
      toastError('Failed to revoke share link.');
    }
  };

  return (
    <Dialog title="Share recipe" onClose={onClose}>
      <div className="p-6 space-y-6">
        <section>
          <h3 className="text-sm font-semibold mb-2">Create a new link</h3>
          <p className="text-xs text-muted-foreground mb-3">
            Public, read-only links. Anyone with the link can view the recipe; no
            account needed. Optionally limit how many times it can be viewed and when
            it stops working.
          </p>
          <div className="grid sm:grid-cols-2 gap-3 mb-3">
            <label className="block">
              <span className="text-xs text-muted-foreground">View limit (optional)</span>
              <input
                type="number"
                min={1}
                step={1}
                value={maxAccesses}
                onChange={(e) => setMaxAccesses(e.target.value)}
                placeholder="Unlimited"
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              />
            </label>
            <label className="block">
              <span className="text-xs text-muted-foreground">Expires (optional)</span>
              <input
                type="datetime-local"
                aria-label="Expires"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              />
            </label>
          </div>
          <button
            onClick={handleCreate}
            disabled={creating}
            className="px-4 py-2 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 transition-colors text-sm disabled:opacity-50"
          >
            {creating ? 'Creating...' : 'Create link'}
          </button>
        </section>

        <section>
          <h3 className="text-sm font-semibold mb-2">Your links</h3>
          {loadingLinks ? (
            <p className="text-sm text-muted-foreground">Loading links...</p>
          ) : links.length === 0 ? (
            <p className="text-sm text-muted-foreground">No share links yet.</p>
          ) : (
            <ul className="space-y-2">
              {links.map((link) => {
                const status = linkStatus(link);
                return (
                  <li
                    key={link.id}
                    className="rounded-lg border border-border p-3 flex flex-wrap items-center gap-2"
                  >
                    <Link2 className="h-4 w-4 text-muted-foreground shrink-0" strokeWidth={1.5} aria-hidden="true" />
                    <span className="text-xs font-mono text-muted-foreground truncate max-w-[16rem]">
                      /recipes/share/{link.token.slice(0, 12)}...
                    </span>
                    <span className={`text-[11px] px-2 py-0.5 rounded-full ${STATUS_STYLES[status]}`}>
                      {status}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {link.accessCount}
                      {link.maxAccesses != null ? ` / ${link.maxAccesses}` : ''} view
                      {link.accessCount === 1 ? '' : 's'}
                    </span>
                    {link.expiresAt && status !== 'revoked' && (
                      <span className="text-xs text-muted-foreground">
                        until {new Date(link.expiresAt).toLocaleString()}
                      </span>
                    )}
                    <span className="flex-1" />
                    {status !== 'revoked' && (
                      <button
                        onClick={() => handleCopy(link)}
                        className="p-1.5 rounded-md hover:bg-accent transition-colors"
                        aria-label="Copy share link"
                        title="Copy link"
                      >
                        {copiedToken === link.token ? (
                          <Check className="h-4 w-4 text-green-600" strokeWidth={1.5} aria-hidden="true" />
                        ) : (
                          <Copy className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                        )}
                      </button>
                    )}
                    {status !== 'revoked' && (
                      <button
                        onClick={() => handleRevoke(link)}
                        className="p-1.5 rounded-md hover:bg-accent transition-colors text-destructive"
                        aria-label="Revoke share link"
                        title="Revoke link"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </Dialog>
  );
}