import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WebhooksSection } from './WebhooksSection';

const { mockList, mockCreate, mockUpdate, mockRemove, mockDeliveries, mockTest } = vi.hoisted(() => ({
  mockList: vi.fn(),
  mockCreate: vi.fn(),
  mockUpdate: vi.fn(),
  mockRemove: vi.fn(),
  mockDeliveries: vi.fn(),
  mockTest: vi.fn(),
}));

vi.mock('@/services/api', () => ({
  webhookApi: {
    list: mockList,
    create: mockCreate,
    update: mockUpdate,
    remove: mockRemove,
    deliveries: mockDeliveries,
    test: mockTest,
  },
}));

describe('WebhooksSection (#80)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockList.mockResolvedValue({
      data: {
        webhooks: [],
        availableEvents: ['recipe.created', 'meal_plan.created', 'shopping_list.item_toggled'],
      },
    });
  });

  it('creates a webhook and reveals its signing secret once', async () => {
    const user = userEvent.setup();
    mockCreate.mockResolvedValue({
      data: {
        secret: 'whsec_testsecret123',
        webhook: {
          id: 'wh-1',
          name: 'Home Assistant',
          url: 'https://ha.local/webhook',
          secretPrefix: 'whsec_testsecr',
          events: ['meal_plan.created', 'shopping_list.item_toggled'],
          enabled: true,
          createdAt: '2026-12-03T12:00:00.000Z',
          updatedAt: '2026-12-03T12:00:00.000Z',
        },
      },
    });

    render(<WebhooksSection />);
    await waitFor(() => expect(screen.getByText(/no webhooks configured yet/i)).toBeInTheDocument());

    await user.type(screen.getByLabelText(/name/i), 'Home Assistant');
    await user.type(screen.getByLabelText(/endpoint url/i), 'https://ha.local/webhook');
    await user.click(screen.getByRole('button', { name: /create webhook/i }));

    await waitFor(() => {
      expect(screen.getByText('whsec_testsecret123')).toBeInTheDocument();
      expect(screen.getByText('Home Assistant')).toBeInTheDocument();
    });
  });
});
