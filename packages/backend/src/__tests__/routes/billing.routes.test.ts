import express from 'express';
import request from 'supertest';
import billingRoutes from '../../api/routes/billing.routes';
import { coordinatorClient } from '../../services/coordinator/coordinator.client';

jest.mock('../../api/middleware', () => ({
  authMiddleware: (
    req: { userId?: string },
    _res: unknown,
    next: () => void
  ) => {
    req.userId = 'user-test-1';
    next();
  },
}));

jest.mock('../../db/data-source', () => ({
  AppDataSource: {
    getRepository: () => ({
      findOne: jest.fn().mockResolvedValue({ id: 'user-test-1', email: 'chef@example.com' }),
    }),
  },
}));

describe('Billing routes (#117)', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/billing', billingRoutes);

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns coordinatorConfigured: false when coordinator is not configured', async () => {
    jest.spyOn(coordinatorClient, 'isConfigured').mockReturnValue(false);

    const res = await request(app).get('/api/billing/status');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      coordinatorConfigured: false,
      account: null,
      plans: [],
    });
  });

  it('returns account, plans, and ledger when coordinator is configured', async () => {
    jest.spyOn(coordinatorClient, 'isConfigured').mockReturnValue(true);
    jest.spyOn(coordinatorClient, 'getAccount').mockResolvedValue({
      externalUserId: 'user-test-1',
      creditBalance: 500,
      subscriptionStatus: 'active',
      subscriptionTier: 'pro',
      createdAt: '2026-12-03T00:00:00Z',
      updatedAt: '2026-12-03T00:00:00Z',
    });
    jest.spyOn(coordinatorClient, 'getPlans').mockResolvedValue([
      { id: 'pro', name: 'Pro Monthly', kind: 'subscription', credits: 500, priceCents: 1500, currency: 'usd', interval: 'month' },
    ]);
    jest.spyOn(coordinatorClient, 'getLedger').mockResolvedValue([
      { id: 'led-1', delta: 500, balanceAfter: 500, reason: 'subscription_renewal:pro', referenceId: 'in_1', createdAt: '2026-12-03T00:00:00Z' },
    ]);

    const statusRes = await request(app).get('/api/billing/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.coordinatorConfigured).toBe(true);
    expect(statusRes.body.account.creditBalance).toBe(500);
    expect(statusRes.body.plans).toHaveLength(1);

    const ledgerRes = await request(app).get('/api/billing/ledger');
    expect(ledgerRes.status).toBe(200);
    expect(ledgerRes.body.entries).toHaveLength(1);
  });

  it('creates checkout and portal sessions via coordinator', async () => {
    const checkoutSpy = jest.spyOn(coordinatorClient, 'createCheckoutSession').mockResolvedValue({
      sessionId: 'cs_123',
      url: 'https://checkout.stripe.com/pay/cs_123',
    });
    const portalSpy = jest.spyOn(coordinatorClient, 'createPortalSession').mockResolvedValue({
      url: 'https://billing.stripe.com/session/123',
    });

    const checkoutRes = await request(app)
      .post('/api/billing/checkout')
      .send({ planId: 'pro', successUrl: 'http://localhost/ok', cancelUrl: 'http://localhost/cancel' });
    expect(checkoutRes.status).toBe(201);
    expect(checkoutRes.body.url).toContain('checkout.stripe.com');
    expect(checkoutSpy).toHaveBeenCalledWith({
      externalUserId: 'user-test-1',
      email: 'chef@example.com',
      planId: 'pro',
      successUrl: 'http://localhost/ok',
      cancelUrl: 'http://localhost/cancel',
    });

    const portalRes = await request(app)
      .post('/api/billing/portal')
      .send({ returnUrl: 'http://localhost/settings?tab=billing' });
    expect(portalRes.status).toBe(200);
    expect(portalRes.body.url).toContain('billing.stripe.com');
    expect(portalSpy).toHaveBeenCalledWith({
      externalUserId: 'user-test-1',
      returnUrl: 'http://localhost/settings?tab=billing',
    });
  });
});
