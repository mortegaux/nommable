import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, Plus, Send, Trash2, Webhook as WebhookIcon } from 'lucide-react';
import { webhookApi, WebhookDeliveryRecord, WebhookRecord } from '@/services/api';

const DEFAULT_EVENTS = [
  'recipe.created',
  'meal_plan.created',
  'meal_plan.updated',
  'shopping_list.created',
  'shopping_list.item_toggled',
  'shopping_list.item_added',
  'pantry.low_stock',
];

export function WebhooksSection() {
  const [webhooks, setWebhooks] = useState<WebhookRecord[]>([]);
  const [availableEvents, setAvailableEvents] = useState<string[]>(DEFAULT_EVENTS);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<string[]>(['meal_plan.created', 'shopping_list.item_toggled']);

  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<WebhookDeliveryRecord[]>([]);
  const [loadingDeliveries, setLoadingDeliveries] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const { data } = await webhookApi.list();
      setWebhooks(data.webhooks);
      if (data.availableEvents?.length) {
        setAvailableEvents(data.availableEvents);
      }
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Failed to load webhooks');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const toggleEvent = (evt: string) => {
    setSelectedEvents((prev) =>
      prev.includes(evt) ? prev.filter((e) => e !== evt) : [...prev, evt]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !url.trim() || selectedEvents.length === 0) return;
    try {
      setCreating(true);
      setError(null);
      const { data } = await webhookApi.create({
        name: name.trim(),
        url: url.trim(),
        events: selectedEvents,
      });
      setNewSecret(data.secret);
      setWebhooks((prev) => [data.webhook, ...prev]);
      setName('');
      setUrl('');
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Failed to create webhook');
    } finally {
      setCreating(false);
    }
  };

  const handleCopySecret = async () => {
    if (!newSecret) return;
    await navigator.clipboard.writeText(newSecret);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 2000);
  };

  const handleToggleEnabled = async (wh: WebhookRecord) => {
    try {
      const { data } = await webhookApi.update(wh.id, { enabled: !wh.enabled });
      setWebhooks((prev) => prev.map((item) => (item.id === wh.id ? data.webhook : item)));
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Failed to update webhook');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await webhookApi.remove(id);
      setWebhooks((prev) => prev.filter((item) => item.id !== id));
      if (expandedId === id) {
        setExpandedId(null);
        setDeliveries([]);
      }
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Failed to delete webhook');
    }
  };

  const loadDeliveries = async (webhookId: string) => {
    if (expandedId === webhookId) {
      setExpandedId(null);
      return;
    }
    try {
      setExpandedId(webhookId);
      setLoadingDeliveries(true);
      const { data } = await webhookApi.deliveries(webhookId);
      setDeliveries(data.deliveries);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Failed to load deliveries');
    } finally {
      setLoadingDeliveries(false);
    }
  };

  const handleTest = async (webhookId: string) => {
    try {
      setTestingId(webhookId);
      const { data } = await webhookApi.test(webhookId);
      if (expandedId === webhookId) {
        setDeliveries((prev) => [data.delivery, ...prev]);
      } else {
        setExpandedId(webhookId);
        const listRes = await webhookApi.deliveries(webhookId);
        setDeliveries(listRes.data.deliveries);
      }
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Failed to send test webhook');
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-foreground flex items-center gap-2">
          <WebhookIcon className="h-5 w-5 text-primary" />
          Webhooks
        </h2>
        <p className="text-sm text-muted-foreground mt-1">
          Send signed HMAC-SHA256 JSON events to Home Assistant, n8n, or custom scripts when meal
          plans, shopping lists, recipes, or pantry stock change.
        </p>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {newSecret && (
        <div className="rounded-lg border border-primary/40 bg-primary/5 p-4 space-y-2">
          <p className="text-sm font-medium text-foreground">
            Webhook signing secret (shown once — verify with{' '}
            <code className="font-mono text-xs">X-Nommable-Signature</code>):
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded bg-background px-3 py-2 text-xs font-mono border border-border break-all">
              {newSecret}
            </code>
            <button
              type="button"
              onClick={handleCopySecret}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-2 text-xs font-medium text-foreground hover:bg-accent"
            >
              {copiedSecret ? (
                <Check className="h-4 w-4 text-primary" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              {copiedSecret ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleCreate} className="rounded-lg border border-border bg-muted/20 p-4 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label htmlFor="webhook-name" className="block text-xs font-medium text-muted-foreground mb-1">
              Name
            </label>
            <input
              id="webhook-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Home Assistant"
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              required
            />
          </div>
          <div>
            <label htmlFor="webhook-url" className="block text-xs font-medium text-muted-foreground mb-1">
              Endpoint URL
            </label>
            <input
              id="webhook-url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/webhook"
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              required
            />
          </div>
        </div>

        <div>
          <span className="block text-xs font-medium text-muted-foreground mb-2">Events</span>
          <div className="flex flex-wrap gap-2">
            {availableEvents.map((evt) => {
              const active = selectedEvents.includes(evt);
              return (
                <button
                  key={evt}
                  type="button"
                  onClick={() => toggleEvent(evt)}
                  className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                    active
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {evt}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="submit"
          disabled={creating || !name.trim() || !url.trim() || selectedEvents.length === 0}
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          Create Webhook
        </button>
      </form>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground py-4">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading webhooks...
        </div>
      ) : webhooks.length === 0 ? (
        <p className="text-sm text-muted-foreground py-4">No webhooks configured yet.</p>
      ) : (
        <div className="space-y-3">
          {webhooks.map((wh) => (
            <div key={wh.id} className="rounded-lg border border-border p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground">{wh.name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        wh.enabled
                          ? 'bg-primary/10 text-primary'
                          : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {wh.enabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>
                  <p className="text-xs font-mono text-muted-foreground mt-0.5 break-all">{wh.url}</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Events: {wh.events.join(', ')}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleEnabled(wh)}
                    className="rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-accent"
                  >
                    {wh.enabled ? 'Disable' : 'Enable'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTest(wh.id)}
                    disabled={testingId === wh.id}
                    className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-accent"
                  >
                    {testingId === wh.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    Test
                  </button>
                  <button
                    type="button"
                    onClick={() => loadDeliveries(wh.id)}
                    className="rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-accent"
                  >
                    {expandedId === wh.id ? 'Hide Log' : 'Deliveries'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(wh.id)}
                    aria-label={`Delete ${wh.name}`}
                    className="rounded-md border border-destructive/30 px-2.5 py-1.5 text-xs font-medium text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {expandedId === wh.id && (
                <div className="border-t border-border pt-3 space-y-2">
                  {loadingDeliveries ? (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Loading delivery log...
                    </div>
                  ) : deliveries.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No deliveries recorded yet.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {deliveries.map((d) => (
                        <div
                          key={d.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded bg-muted/40 px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={`font-medium ${
                                d.status === 'success' ? 'text-primary' : 'text-destructive'
                              }`}
                            >
                              {d.status.toUpperCase()}
                            </span>
                            <code className="font-mono">{d.event}</code>
                            {d.statusCode && <span className="text-muted-foreground">HTTP {d.statusCode}</span>}
                            <span className="text-muted-foreground">({d.attempts} attempt{d.attempts === 1 ? '' : 's'})</span>
                          </div>
                          <span className="text-muted-foreground">
                            {new Date(d.createdAt).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
