import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { AxiosResponse } from 'axios';
import { BillingSettingsSection } from './BillingSettingsSection';
import {
  billingApi,
  type BillingAccount,
  type BillingLedgerEntry,
  type BillingPlan,
} from '@/services/api';

vi.mock('@/services/api', () => ({
  billingApi: {
    getStatus: vi.fn(),
    getLedger: vi.fn(),
    createCheckout: vi.fn(),
    createPortal: vi.fn(),
  },
}));

describe('BillingSettingsSection (#117)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows self-hosted BYOK message when coordinator is not configured', async () => {
    vi.mocked(billingApi.getStatus).mockResolvedValue({
      data: {
        coordinatorConfigured: false,
        account: null,
        plans: [] as BillingPlan[],
      },
    } as AxiosResponse<{
      coordinatorConfigured: boolean;
      account: BillingAccount | null;
      plans: BillingPlan[];
    }>);

    render(<BillingSettingsSection />);

    await waitFor(() => {
      expect(screen.getByText(/Managed AI Billing Not Enabled/i)).toBeInTheDocument();
    });
  });

  it('renders credit balance, plans, packs, and ledger when coordinator is configured', async () => {
    const account: BillingAccount = {
      externalUserId: 'u-1',
      creditBalance: 510,
      subscriptionStatus: 'active',
      subscriptionTier: 'pro',
      createdAt: '2026-12-03',
      updatedAt: '2026-12-03',
    };
    const plans: BillingPlan[] = [
      {
        id: 'pro',
        name: 'Pro Monthly',
        kind: 'subscription',
        credits: 500,
        priceCents: 1500,
        currency: 'usd',
        interval: 'month',
      },
      {
        id: 'pack_50',
        name: '50 AI Credits Pack',
        kind: 'one_time',
        credits: 50,
        priceCents: 400,
        currency: 'usd',
      },
    ];
    vi.mocked(billingApi.getStatus).mockResolvedValue({
      data: { coordinatorConfigured: true, account, plans },
    } as AxiosResponse<{
      coordinatorConfigured: boolean;
      account: BillingAccount | null;
      plans: BillingPlan[];
    }>);
    const entries: BillingLedgerEntry[] = [
      {
        id: 'led-1',
        delta: 500,
        balanceAfter: 510,
        reason: 'subscription_renewal:pro',
        referenceId: 'in_1',
        createdAt: '2026-12-03',
      },
    ];
    vi.mocked(billingApi.getLedger).mockResolvedValue({
      data: { entries },
    } as AxiosResponse<{ entries: BillingLedgerEntry[] }>);

    render(<BillingSettingsSection />);

    await waitFor(() => {
      expect(screen.getByText(/510 credits/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Pro Monthly')).toBeInTheDocument();
    expect(screen.getByText('Current plan')).toBeInTheDocument();
    expect(screen.getByText('50 AI Credits Pack')).toBeInTheDocument();
    expect(screen.getByText('subscription_renewal:pro')).toBeInTheDocument();
    expect(screen.getByText('Manage subscription')).toBeInTheDocument();
  });
});
