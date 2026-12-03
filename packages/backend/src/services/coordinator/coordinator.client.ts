import { config } from '../../config';

export interface CoordinatorAccount {
  externalUserId: string;
  creditBalance: number;
  subscriptionStatus: 'free_trial' | 'active' | 'past_due' | 'cancelled';
  subscriptionTier: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CoordinatorPlan {
  id: string;
  name: string;
  kind: 'subscription' | 'one_time';
  credits: number;
  priceCents: number;
  currency: string;
  interval?: string;
}

export interface CoordinatorLedgerEntry {
  id: string;
  delta: number;
  balanceAfter: number;
  reason: string;
  referenceId: string | null;
  createdAt: string;
}

export class CoordinatorError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code: string = 'COORDINATOR_ERROR'
  ) {
    super(message);
  }
}

export class CoordinatorClient {
  private get baseUrl(): string | undefined {
    return config.coordinator.url;
  }

  private get apiKey(): string | undefined {
    return config.coordinator.apiKey;
  }

  isConfigured(): boolean {
    return Boolean(this.baseUrl && this.apiKey);
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!this.baseUrl || !this.apiKey) {
      throw new CoordinatorError(503, 'Coordinator is not configured', 'COORDINATOR_NOT_CONFIGURED');
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
        ...(init.headers || {}),
      },
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new CoordinatorError(
        res.status,
        typeof data['message'] === 'string' ? data['message'] : `Coordinator HTTP ${res.status}`,
        typeof data['error'] === 'string' ? data['error'] : 'COORDINATOR_ERROR'
      );
    }

    return data as T;
  }

  async getAccount(externalUserId: string): Promise<CoordinatorAccount> {
    const res = await this.request<{ account: CoordinatorAccount }>(
      `/api/v1/credits/${encodeURIComponent(externalUserId)}`
    );
    return res.account;
  }

  async getLedger(externalUserId: string, limit = 25): Promise<CoordinatorLedgerEntry[]> {
    const res = await this.request<{ entries: CoordinatorLedgerEntry[] }>(
      `/api/v1/credits/${encodeURIComponent(externalUserId)}/ledger?limit=${limit}`
    );
    return res.entries;
  }

  async getPlans(): Promise<CoordinatorPlan[]> {
    const res = await this.request<{ plans: CoordinatorPlan[] }>('/api/v1/billing/plans');
    return res.plans;
  }

  async createCheckoutSession(input: {
    externalUserId: string;
    email?: string;
    planId: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<{ sessionId: string; url: string }> {
    return this.request<{ sessionId: string; url: string }>('/api/v1/billing/checkout', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async createPortalSession(input: {
    externalUserId: string;
    returnUrl: string;
  }): Promise<{ url: string }> {
    return this.request<{ url: string }>('/api/v1/billing/portal', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async proxyChat(input: {
    externalUserId: string;
    provider: 'openai' | 'anthropic' | 'google' | 'openrouter';
    model: string;
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    maxTokens?: number;
    temperature?: number;
    creditCost?: number;
  }): Promise<{
    requestId: string;
    provider: string;
    model: string;
    content: string;
    creditsCharged: number;
    creditsRemaining: number;
  }> {
    return this.request('/api/v1/proxy/chat', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }
}

export const coordinatorClient = new CoordinatorClient();
