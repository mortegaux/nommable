import crypto from 'node:crypto';
import axios from 'axios';
import { AppDataSource } from '../../db/data-source';
import { User } from '../../db/entities';
import {
  signWebhookPayload,
  validateWebhookUrl,
  WebhookService,
} from '../../services/webhook/webhook.service';
import { UserRole } from '@nommable/shared';

describe('WebhookService (#80)', () => {
  async function createTestUser() {
    const repo = AppDataSource.getRepository(User);
    return repo.save(
      repo.create({
        email: `wh-${Date.now()}-${Math.random()}@example.com`,
        username: `wh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        role: UserRole.USER,
      })
    );
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('rejects invalid URLs, embedded credentials, and metadata IPs', () => {
    expect(() => validateWebhookUrl('ftp://example.com')).toThrow();
    expect(() => validateWebhookUrl('https://user:pass@example.com/hook')).toThrow();
    expect(() => validateWebhookUrl('http://169.254.169.254/latest/meta-data')).toThrow();
    expect(validateWebhookUrl('https://homeassistant.local:8123/api/webhook/nommable')).toBe(
      'https://homeassistant.local:8123/api/webhook/nommable'
    );
  });

  it('signs payloads with HMAC-SHA256 and logs successful deliveries', async () => {
    const user = await createTestUser();
    const { webhook, secret } = await WebhookService.createWebhook(user.id, {
      name: 'n8n',
      url: 'https://n8n.example.com/hook',
      events: ['recipe.created'],
    });

    const postSpy = jest.spyOn(axios, 'post').mockResolvedValue({ status: 200, data: 'ok' } as any);

    await WebhookService.emit(user.id, 'recipe.created', { id: 'r1', title: 'Tacos' }, [0]);

    expect(postSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, rawBody, config] = postSpy.mock.calls[0];
    expect(calledUrl).toBe('https://n8n.example.com/hook');
    const headers = config?.headers as Record<string, string>;
    expect(headers['X-Nommable-Event']).toBe('recipe.created');
    expect(headers['X-Nommable-Signature']).toBe(
      signWebhookPayload(secret, headers['X-Nommable-Timestamp'], rawBody as string)
    );
    expect(
      crypto
        .createHmac('sha256', secret)
        .update(`${headers['X-Nommable-Timestamp']}.${rawBody}`)
        .digest('hex')
    ).toBe(headers['X-Nommable-Signature'].replace('sha256=', ''));

    const deliveries = await WebhookService.listDeliveries(user.id, webhook.id);
    expect(deliveries).toHaveLength(1);
    expect(deliveries![0].status).toBe('success');
    expect(deliveries![0].statusCode).toBe(200);
    expect(deliveries![0].attempts).toBe(1);
  });

  it('retries failed deliveries with backoff and stops when disabled or deleted', async () => {
    const user = await createTestUser();
    const { webhook } = await WebhookService.createWebhook(user.id, {
      name: 'Retry Hook',
      url: 'https://example.com/hook',
      events: ['meal_plan.created'],
    });

    const postSpy = jest
      .spyOn(axios, 'post')
      .mockResolvedValueOnce({ status: 500 } as any)
      .mockResolvedValueOnce({ status: 202 } as any);

    await WebhookService.emit(user.id, 'meal_plan.created', { id: 'mp1' }, [0, 0, 0]);
    expect(postSpy).toHaveBeenCalledTimes(2);

    const deliveries = await WebhookService.listDeliveries(user.id, webhook.id);
    expect(deliveries![0].status).toBe('success');
    expect(deliveries![0].attempts).toBe(2);

    // Disabling immediately stops deliveries
    await WebhookService.updateWebhook(user.id, webhook.id, { enabled: false });
    await WebhookService.emit(user.id, 'meal_plan.created', { id: 'mp2' }, [0]);
    expect(postSpy).toHaveBeenCalledTimes(2);

    // Deleting removes the webhook
    expect(await WebhookService.deleteWebhook(user.id, webhook.id)).toBe(true);
    expect(await WebhookService.listWebhooks(user.id)).toHaveLength(0);
  });
});
