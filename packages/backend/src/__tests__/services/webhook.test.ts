import crypto from 'node:crypto';
import axios from 'axios';
import dns from 'dns';
import { AppDataSource } from '../../db/data-source';
import { User, Webhook } from '../../db/entities';
import {
  signWebhookPayload,
  validateWebhookUrl,
  WebhookService,
} from '../../services/webhook/webhook.service';
import { UserRole } from '@nommable/shared';

// DNS and HTTP are mocked in these tests: nothing touches a real network
// address (issue #124 regression coverage).
jest.mock('dns', () => ({
  promises: { lookup: jest.fn() },
}));

const mockedLookup = dns.promises.lookup as unknown as jest.Mock;

// Public address for every hostname lookup unless a test overrides it.
const PUBLIC = [{ address: '93.184.216.34', family: 4 }];

beforeEach(() => {
  delete process.env.WEBHOOK_ALLOW_PRIVATE_NETWORKS;
  mockedLookup.mockResolvedValue(PUBLIC);
});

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

  it('rejects invalid URLs, embedded credentials, and metadata IPs', async () => {
    await expect(validateWebhookUrl('ftp://example.com')).rejects.toThrow();
    await expect(validateWebhookUrl('https://user:pass@example.com/hook')).rejects.toThrow(
      /credentials/
    );
    await expect(validateWebhookUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow(
      /not allowed|internal/i
    );
  });

  it('rejects literal internal, loopback, and link-local targets (issue #124)', async () => {
    for (const url of [
      'http://127.0.0.1:8080/hook',
      'http://[::1]/hook',
      'http://10.0.0.5/hook',
      'http://192.168.1.50/hook',
      'http://172.16.0.9/hook',
      'http://169.254.169.254/hook',
      'http://0.0.0.0/hook',
    ]) {
      await expect(validateWebhookUrl(url)).rejects.toThrow(/internal|not allowed/i);
    }
    // Rejected without any DNS lookup.
    expect(mockedLookup).not.toHaveBeenCalled();
  });

  it('rejects hostnames that resolve to internal addresses', async () => {
    mockedLookup.mockResolvedValue([{ address: '10.1.2.3', family: 4 }]);
    await expect(validateWebhookUrl('https://evil.example.com/hook')).rejects.toThrow(
      /internal|not allowed/i
    );
  });

  it('rejects mixed answers where any resolved address is internal', async () => {
    mockedLookup.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '192.168.0.7', family: 4 },
    ]);
    await expect(validateWebhookUrl('https://mixed.example.com/hook')).rejects.toThrow(
      /internal|not allowed/i
    );
  });

  it('rejects unresolvable hostnames', async () => {
    mockedLookup.mockRejectedValue(new Error('ENOTFOUND'));
    await expect(validateWebhookUrl('https://nonexistent.example.invalid/hook')).rejects.toThrow(
      /resolve/i
    );
  });

  it('allows public hostnames and literal public IPs', async () => {
    await expect(validateWebhookUrl('https://n8n.example.com/hook')).resolves.toBe(
      'https://n8n.example.com/hook'
    );
    await expect(validateWebhookUrl('http://93.184.216.34/hook')).resolves.toBe(
      'http://93.184.216.34/hook'
    );
  });

  it('blocks private targets by default but allows them with WEBHOOK_ALLOW_PRIVATE_NETWORKS=true', async () => {
    // Simulate mDNS: homeassistant.local resolves to a LAN address.
    mockedLookup.mockImplementation(async (host: string) => {
      if (host === 'homeassistant.local') return [{ address: '192.168.1.50', family: 4 }];
      return PUBLIC;
    });
    await expect(validateWebhookUrl('http://192.168.1.50:8123/api/webhook')).rejects.toThrow();
    await expect(
      validateWebhookUrl('https://homeassistant.local:8123/api/webhook/nommable')
    ).rejects.toThrow(/internal|not allowed/i);
    process.env.WEBHOOK_ALLOW_PRIVATE_NETWORKS = 'true';
    await expect(
      validateWebhookUrl('https://homeassistant.local:8123/api/webhook/nommable')
    ).resolves.toBe('https://homeassistant.local:8123/api/webhook/nommable');
    // Loopback and metadata stay blocked even in LAN mode.
    await expect(validateWebhookUrl('http://127.0.0.1/hook')).rejects.toThrow();
    await expect(validateWebhookUrl('http://169.254.169.254/hook')).rejects.toThrow();
  });

  it('signs payloads with HMAC-SHA256 and logs successful deliveries', async () => {
    const user = await createTestUser();
    const { webhook, secret } = await WebhookService.createWebhook(user.id, {
      name: 'n8n',
      url: 'https://n8n.example.com/hook',
      events: ['recipe.created'],
    });

    const postSpy = jest
      .spyOn(axios, 'post')
      .mockResolvedValue({ status: 200, data: 'ok' } as Awaited<ReturnType<typeof axios.post>>);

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

  it('does not persist the event payload in delivery history (M-5)', async () => {
    const user = await createTestUser();
    const { webhook } = await WebhookService.createWebhook(user.id, {
      name: 'Retention hook',
      url: 'https://n8n.example.com/hook',
      events: ['recipe.created'],
    });

    const postSpy = jest.spyOn(axios, 'post').mockResolvedValue({
      status: 200,
      data: 'ok',
      headers: {},
    } as Awaited<ReturnType<typeof axios.post>>);

    await WebhookService.emit(user.id, 'recipe.created', { id: 'r1', title: 'Secret Taco' }, [0]);

    // Outbound delivery still carries the full payload to the receiver...
    const rawBody = postSpy.mock.calls[0][1] as string;
    expect(rawBody).toContain('Secret Taco');

    // ...but nothing is retained: the recorded delivery has no payload,
    // and the column is gone from the schema entirely (data-at-rest fix).
    const deliveries = await WebhookService.listDeliveries(user.id, webhook.id);
    expect(deliveries).toHaveLength(1);
    expect(deliveries![0]).not.toHaveProperty('payload');

    const columns = (await AppDataSource.query(
      `PRAGMA table_info("webhook_deliveries")`
    )) as Array<{ name: string }>;
    expect(columns.map((c) => c.name)).not.toContain('payload');
  });

  it('blocks a delivery redirect to an internal address (issue #124)', async () => {
    const user = await createTestUser();
    await WebhookService.createWebhook(user.id, {
      name: 'redirect hook',
      url: 'https://public.example.com/hook',
      events: ['recipe.created'],
    });

    const postSpy = jest
      .spyOn(axios, 'post')
      .mockResolvedValueOnce({
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        data: '',
      } as Awaited<ReturnType<typeof axios.post>>);

    await WebhookService.emit(user.id, 'recipe.created', { id: 'r1' }, [0]);

    // The internal target was never fetched: only the initial public POST went out.
    expect(postSpy).toHaveBeenCalledTimes(1);
    const deliveries = await WebhookService.listDeliveries(user.id, (await WebhookService.listWebhooks(user.id))[0].id);
    expect(deliveries![0].status).toBe('failed');
    expect(deliveries![0].error).toMatch(/internal|not allowed/i);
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
      .mockResolvedValueOnce({ status: 500 } as Awaited<ReturnType<typeof axios.post>>)
      .mockResolvedValueOnce({ status: 202 } as Awaited<ReturnType<typeof axios.post>>);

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

  it('fails closed when the stored signing secret cannot be decrypted (#128)', async () => {
    const user = await createTestUser();
    const { webhook } = await WebhookService.createWebhook(user.id, {
      name: 'Broken hook',
      url: 'https://example.com/hook',
      events: ['recipe.created'],
    });

    // Simulate a key rotation or backup restore: the stored ciphertext can
    // no longer be decrypted with the current key.
    const repo = AppDataSource.getRepository(Webhook);
    await repo.update(webhook.id, { secretEncrypted: 'aGk=:aGk=:aGk=' });

    const postSpy = jest
      .spyOn(axios, 'post')
      .mockResolvedValue({ status: 200, data: 'ok' } as Awaited<ReturnType<typeof axios.post>>);

    await WebhookService.emit(user.id, 'recipe.created', { id: 'r1' }, [0]);

    // Fail closed: no outbound request, so no forgeable empty-key signature.
    expect(postSpy).not.toHaveBeenCalled();

    const deliveries = await WebhookService.listDeliveries(user.id, webhook.id);
    expect(deliveries).toHaveLength(1);
    expect(deliveries![0].status).toBe('failed');
    expect(deliveries![0].attempts).toBe(0);
    expect(deliveries![0].statusCode).toBeNull();
    expect(deliveries![0].error).toMatch(/secret unavailable/i);
  });
});
