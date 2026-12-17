import { useEffect, useState } from 'react';
import { CreditCard, ExternalLink, Sparkles, CheckCircle2, AlertTriangle } from 'lucide-react';
import {
  billingApi,
  type BillingAccount,
  type BillingLedgerEntry,
  type BillingPlan,
} from '@/services/api';
import { apiErrorMessage } from '@/utils/apiErrorMessage';

function formatPrice(cents: number, interval?: string): string {
  const dollars = (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
  return interval ? `$${dollars}/${interval}` : `$${dollars}`;
}

function formatStatusLabel(status: BillingAccount['subscriptionStatus']): string {
  switch (status) {
    case 'active':
      return 'Active';
    case 'past_due':
      return 'Past due';
    case 'cancelled':
      return 'Cancelled';
    case 'free_trial':
    default:
      return 'Free trial';
  }
}

export function BillingSettingsSection() {
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [account, setAccount] = useState<BillingAccount | null>(null);
  const [plans, setPlans] = useState<BillingPlan[]>([]);
  const [ledger, setLedger] = useState<BillingLedgerEntry[]>([]);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [busyPortal, setBusyPortal] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { data } = await billingApi.getStatus();
        if (cancelled) return;
        setConfigured(data.coordinatorConfigured);
        setAccount(data.account);
        setPlans(data.plans);
        if (data.coordinatorConfigured) {
          const ledgerRes = await billingApi.getLedger(15);
          if (!cancelled) {
            setLedger(ledgerRes.data.entries);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(apiErrorMessage(err, 'Failed to load billing information'));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCheckout = async (planId: string) => {
    setError('');
    setBusyPlanId(planId);
    try {
      const base = `${window.location.origin}/settings?tab=ai&section=billing`;
      const { data } = await billingApi.createCheckout({
        planId,
        successUrl: `${base}&billing=success`,
        cancelUrl: `${base}&billing=cancel`,
      });
      window.location.assign(data.url);
    } catch (err) {
      setError(apiErrorMessage(err, 'Failed to start checkout'));
      setBusyPlanId(null);
    }
  };

  const handlePortal = async () => {
    setError('');
    setBusyPortal(true);
    try {
      const returnUrl = `${window.location.origin}/settings?tab=ai&section=billing`;
      const { data } = await billingApi.createPortal(returnUrl);
      window.location.assign(data.url);
    } catch (err) {
      setError(apiErrorMessage(err, 'Failed to open billing portal'));
      setBusyPortal(false);
    }
  };

  if (loading) {
    return <div className="text-sm text-muted-foreground">Loading billing details...</div>;
  }

  if (!configured) {
    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-border bg-muted/30 p-5">
          <div className="flex items-start gap-3">
            <Sparkles className="h-5 w-5 text-primary mt-0.5 shrink-0" />
            <div>
              <h2 className="text-lg font-medium text-foreground">Managed AI Billing Not Enabled</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                This instance is not connected to a central Nommable Coordinator. You can still use
                all AI features for free by adding your own API key in the AI settings tab.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const subscriptions = plans.filter((p) => p.kind === 'subscription');
  const packs = plans.filter((p) => p.kind === 'one_time');

  return (
    <div className="space-y-8">
      {error && (
        <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Current balance & subscription */}
      <section className="rounded-lg border border-border p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2.5">
              <CreditCard className="h-5 w-5 text-primary" />
              <h2 className="text-xl font-medium text-foreground">Managed AI Credits</h2>
              {account && (
                <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                  {formatStatusLabel(account.subscriptionStatus)}
                  {account.subscriptionTier ? ` (${account.subscriptionTier})` : ''}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Available balance:{' '}
              <span className="font-semibold text-foreground">
                {account?.creditBalance ?? 0} credits
              </span>
            </p>
          </div>

          {account && account.subscriptionStatus !== 'free_trial' && (
            <button
              type="button"
              onClick={handlePortal}
              disabled={busyPortal}
              className="inline-flex items-center gap-2 rounded-md border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
            >
              <span>{busyPortal ? 'Opening...' : 'Manage subscription'}</span>
              <ExternalLink className="h-4 w-4" />
            </button>
          )}
        </div>
      </section>

      {/* Subscription plans */}
      {subscriptions.length > 0 && (
        <section className="space-y-4">
          <h3 className="text-lg font-medium text-foreground">Monthly Plans</h3>
          <div className="grid gap-4 md:grid-cols-3">
            {subscriptions.map((plan) => {
              const isCurrent =
                account?.subscriptionStatus === 'active' && account.subscriptionTier === plan.id;
              return (
                <div
                  key={plan.id}
                  className={`flex flex-col justify-between rounded-lg border p-5 ${
                    isCurrent ? 'border-primary bg-primary/5' : 'border-border'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <h4 className="font-medium text-foreground">{plan.name}</h4>
                      {isCurrent && <CheckCircle2 className="h-4 w-4 text-primary" />}
                    </div>
                    <p className="mt-2 text-2xl font-semibold text-foreground">
                      {formatPrice(plan.priceCents, plan.interval)}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {plan.credits} AI credits / month
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isCurrent || busyPlanId === plan.id}
                    onClick={() => handleCheckout(plan.id)}
                    className="mt-4 w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    {isCurrent
                      ? 'Current plan'
                      : busyPlanId === plan.id
                        ? 'Redirecting...'
                        : 'Subscribe'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* One-time credit packs */}
      {packs.length > 0 && (
        <section className="space-y-4">
          <h3 className="text-lg font-medium text-foreground">One-Time Credit Packs</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {packs.map((pack) => (
              <div
                key={pack.id}
                className="flex items-center justify-between rounded-lg border border-border p-4"
              >
                <div>
                  <h4 className="font-medium text-foreground">{pack.name}</h4>
                  <p className="text-sm text-muted-foreground">
                    {pack.credits} credits for {formatPrice(pack.priceCents)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyPlanId === pack.id}
                  onClick={() => handleCheckout(pack.id)}
                  className="rounded-md border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
                >
                  {busyPlanId === pack.id ? 'Redirecting...' : 'Buy pack'}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Credit ledger */}
      {ledger.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-lg font-medium text-foreground">Recent Credit Activity</h3>
          <div className="divide-y divide-border rounded-lg border border-border">
            {ledger.map((entry) => (
              <div key={entry.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <div>
                  <span className="font-medium text-foreground">{entry.reason}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{entry.createdAt}</span>
                </div>
                <div className="flex items-center gap-4">
                  <span
                    className={`font-medium ${
                      entry.delta >= 0 ? 'text-emerald-600' : 'text-muted-foreground'
                    }`}
                  >
                    {entry.delta >= 0 ? `+${entry.delta}` : entry.delta}
                  </span>
                  <span className="w-16 text-right text-xs text-muted-foreground">
                    Bal: {entry.balanceAfter}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
