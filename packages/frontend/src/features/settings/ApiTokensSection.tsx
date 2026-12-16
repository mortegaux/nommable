import { useEffect, useState } from 'react';
import { Copy, Check, Key, Trash2, Plus, CalendarDays } from 'lucide-react';
import { tokenApi, type ApiTokenRecord, type ApiTokenScope } from '@/services/api';
import { apiErrorMessage } from '@/utils/apiErrorMessage';

export function ApiTokensSection() {
  const [tokens, setTokens] = useState<ApiTokenRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [expiresInDays, setExpiresInDays] = useState<string>('');
  const [scope, setScope] = useState<ApiTokenScope>('full');
  const [creating, setCreating] = useState(false);
  const [newRawToken, setNewRawToken] = useState<string | null>(null);
  const [newTokenScope, setNewTokenScope] = useState<ApiTokenScope>('full');
  const [copied, setCopied] = useState(false);
  const [copiedFeed, setCopiedFeed] = useState(false);

  const loadTokens = async () => {
    try {
      setError('');
      const res = await tokenApi.list();
      setTokens(res.data.tokens);
    } catch {
      setError('Failed to load API tokens.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTokens();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;

    setCreating(true);
    setError('');
    try {
      const days = expiresInDays ? parseInt(expiresInDays, 10) : undefined;
      const res = await tokenApi.create({
        name: trimmed,
        expiresInDays: days && days > 0 ? days : undefined,
        scope,
      });
      setNewRawToken(res.data.token);
      setNewTokenScope(res.data.record?.scope ?? scope);
      setTokens((prev) => [res.data.record, ...prev]);
      setName('');
      setExpiresInDays('');
    } catch (err) {
      setError(apiErrorMessage(err, 'Failed to create API token.'));
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string) => {
    setError('');
    try {
      await tokenApi.revoke(id);
      setTokens((prev) => prev.filter((t) => t.id !== id));
    } catch {
      setError('Failed to revoke API token.');
    }
  };

  const handleCopy = async () => {
    if (!newRawToken) return;
    await navigator.clipboard.writeText(newRawToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCopyFeed = async () => {
    if (!newRawToken) return;
    const feedUrl = `${window.location.origin}/api/meal-plans/feed.ics?token=${encodeURIComponent(newRawToken)}`;
    await navigator.clipboard.writeText(feedUrl);
    setCopiedFeed(true);
    setTimeout(() => setCopiedFeed(false), 2000);
  };

  return (
    <div className="space-y-6">
      <section className="rounded-lg border border-border bg-card p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Key className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-medium text-foreground">Personal API Tokens</h2>
        </div>
        <p className="text-sm text-muted-foreground">
          Create Bearer tokens for Home Assistant, scripts, and external integrations. Use{' '}
          <code className="rounded bg-muted px-1.5 py-0.5 text-xs">
            Authorization: Bearer nom_...
          </code>{' '}
          in API requests. Calendar subscriptions need a read-only <strong>Calendar feed</strong>{' '}
          token — feed URLs embed the token, so a full-access token in a URL could be replayed
          against the whole API if the URL leaks.
        </p>

        {error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {newRawToken && (
          <div className="rounded-md border border-primary/40 bg-primary/5 p-4 space-y-2">
            <p className="text-sm font-medium text-foreground">
              Copy your new API token now. It will not be shown again.
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 overflow-x-auto rounded bg-muted px-3 py-2 text-xs font-mono text-foreground">
                {newRawToken}
              </code>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-2 text-xs font-medium text-foreground hover:bg-accent"
              >
                {copied ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              {newTokenScope === 'feed' && (
                <button
                  type="button"
                  onClick={handleCopyFeed}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-2 text-xs font-medium text-foreground hover:bg-accent"
                >
                  {copiedFeed ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
                  {copiedFeed ? 'Feed copied' : 'Copy iCal URL'}
                </button>
              )}
            </div>
            {newTokenScope !== 'feed' && (
              <p className="text-xs text-muted-foreground">
                This is a full-access token. To subscribe a calendar app, create a separate
                read-only “Calendar feed” token below.
              </p>
            )}
          </div>
        )}

        <form onSubmit={handleCreate} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label htmlFor="token-name" className="block text-sm font-medium text-foreground mb-1">
              Token name
            </label>
            <input
              id="token-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Home Assistant"
              maxLength={100}
              required
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </div>
          <div className="sm:w-44">
            <label htmlFor="token-expiry" className="block text-sm font-medium text-foreground mb-1">
              Expires (days, optional)
            </label>
            <input
              id="token-expiry"
              type="number"
              min={1}
              max={3650}
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(e.target.value)}
              placeholder="Never"
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </div>
          <div className="sm:w-56">
            <label htmlFor="token-scope" className="block text-sm font-medium text-foreground mb-1">
              Scope
            </label>
            <select
              id="token-scope"
              value={scope}
              onChange={(e) => setScope(e.target.value as ApiTokenScope)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
            >
              <option value="full">Full API access</option>
              <option value="feed">Calendar feed (read-only)</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={creating || !name.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {creating ? 'Creating...' : 'Create token'}
          </button>
        </form>
      </section>

      <section className="rounded-lg border border-border bg-card p-6 space-y-4">
        <h3 className="text-base font-medium text-foreground">Active tokens</h3>
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading tokens...</p>
        ) : tokens.length === 0 ? (
          <p className="text-sm text-muted-foreground">No active API tokens yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {tokens.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground truncate flex items-center gap-2">
                    {t.name}
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium flex-shrink-0 ${
                        t.scope === 'feed'
                          ? 'border-border bg-muted text-muted-foreground'
                          : 'border-primary/40 bg-primary/5 text-primary'
                      }`}
                    >
                      {t.scope === 'feed' && <CalendarDays className="h-3 w-3" strokeWidth={1.5} />}
                      {t.scope === 'feed' ? 'Calendar feed' : 'Full API'}
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Prefix: <code>{t.tokenPrefix}...</code> · Created{' '}
                    {new Date(t.createdAt).toLocaleDateString()}
                    {t.lastUsedAt
                      ? ` · Last used ${new Date(t.lastUsedAt).toLocaleDateString()}`
                      : ' · Never used'}
                    {t.expiresAt
                      ? ` · Expires ${new Date(t.expiresAt).toLocaleDateString()}`
                      : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleRevoke(t.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-destructive/40 px-2.5 py-1.5 text-xs font-medium text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
