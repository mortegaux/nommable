import crypto from 'node:crypto';
import axios from 'axios';
import { AppDataSource } from '../../db/data-source';
import { Webhook, WebhookDelivery } from '../../db/entities';
import { decrypt, encrypt } from '../../utils/crypto';
import { logger } from '../../utils/logger';

export const WEBHOOK_EVENTS = [
  'recipe.created',
  'meal_plan.created',
  'meal_plan.updated',
  'shopping_list.created',
  'shopping_list.item_toggled',
  'shopping_list.item_added',
  'pantry.low_stock',
  'batch_cook.started',
  'batch_cook.completed',
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];

export interface WebhookPublic {
  id: string;
  name: string;
  url: string;
  secretPrefix: string;
  events: string[];
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const VALID_EVENT_SET = new Set<string>(WEBHOOK_EVENTS);
const MAX_DELIVERY_HISTORY = 50;
const RETRY_DELAYS_MS = [0, 500, 1500];

function toPublic(webhook: Webhook): WebhookPublic {
  return {
    id: webhook.id,
    name: webhook.name,
    url: webhook.url,
    secretPrefix: webhook.secretPrefix,
    events: Array.isArray(webhook.events) ? webhook.events : [],
    enabled: Boolean(webhook.enabled),
    createdAt: webhook.createdAt,
    updatedAt: webhook.updatedAt,
  };
}

export function validateWebhookUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Webhook URL must be a valid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Webhook URL must use http or https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Webhook URL must not contain embedded credentials');
  }
  // Always block cloud metadata endpoints (169.254.x.x)
  if (parsed.hostname.startsWith('169.254.')) {
    throw new Error('Webhook URL cannot target link-local metadata addresses');
  }
  return parsed.toString();
}

export function signWebhookPayload(secret: string, timestamp: string, rawBody: string): string {
  const mac = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  return `sha256=${mac}`;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class WebhookService {
  static async listWebhooks(userId: string): Promise<WebhookPublic[]> {
    const repo = AppDataSource.getRepository(Webhook);
    const rows = await repo.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
    return rows.map(toPublic);
  }

  static async createWebhook(
    userId: string,
    input: { name: string; url: string; events: string[] }
  ): Promise<{ webhook: WebhookPublic; secret: string }> {
    const name = input.name.trim();
    if (!name) {
      throw new Error('Webhook name is required');
    }
    const url = validateWebhookUrl(input.url);
    const events = Array.from(new Set(input.events)).filter((e) => VALID_EVENT_SET.has(e));
    if (events.length === 0) {
      throw new Error('At least one valid webhook event is required');
    }

    const secret = `whsec_${crypto.randomBytes(24).toString('hex')}`;
    const secretPrefix = secret.slice(0, 14);
    const secretEncrypted = encrypt(secret);

    const repo = AppDataSource.getRepository(Webhook);
    const saved = await repo.save(
      repo.create({
        userId,
        name,
        url,
        secretPrefix,
        secretEncrypted,
        events,
        enabled: true,
      })
    );

    return { webhook: toPublic(saved), secret };
  }

  static async updateWebhook(
    userId: string,
    webhookId: string,
    updates: { name?: string; url?: string; events?: string[]; enabled?: boolean }
  ): Promise<WebhookPublic | null> {
    const repo = AppDataSource.getRepository(Webhook);
    const existing = await repo.findOne({ where: { id: webhookId, userId } });
    if (!existing) {
      return null;
    }

    if (typeof updates.name === 'string') {
      const trimmed = updates.name.trim();
      if (!trimmed) throw new Error('Webhook name cannot be empty');
      existing.name = trimmed;
    }
    if (typeof updates.url === 'string') {
      existing.url = validateWebhookUrl(updates.url);
    }
    if (Array.isArray(updates.events)) {
      const filtered = Array.from(new Set(updates.events)).filter((e) => VALID_EVENT_SET.has(e));
      if (filtered.length === 0) throw new Error('At least one valid webhook event is required');
      existing.events = filtered;
    }
    if (typeof updates.enabled === 'boolean') {
      existing.enabled = updates.enabled;
    }

    const saved = await repo.save(existing);
    return toPublic(saved);
  }

  static async deleteWebhook(userId: string, webhookId: string): Promise<boolean> {
    const repo = AppDataSource.getRepository(Webhook);
    const existing = await repo.findOne({ where: { id: webhookId, userId } });
    if (!existing) {
      return false;
    }
    await repo.remove(existing);
    return true;
  }

  static async listDeliveries(
    userId: string,
    webhookId: string,
    limit = 25
  ): Promise<WebhookDelivery[] | null> {
    const webhookRepo = AppDataSource.getRepository(Webhook);
    const owned = await webhookRepo.findOne({ where: { id: webhookId, userId } });
    if (!owned) {
      return null;
    }

    const deliveryRepo = AppDataSource.getRepository(WebhookDelivery);
    return deliveryRepo.find({
      where: { webhookId },
      order: { createdAt: 'DESC' },
      take: Math.min(Math.max(1, limit), MAX_DELIVERY_HISTORY),
    });
  }

  static async testWebhook(userId: string, webhookId: string): Promise<WebhookDelivery | null> {
    const repo = AppDataSource.getRepository(Webhook);
    const webhook = await repo.findOne({ where: { id: webhookId, userId } });
    if (!webhook) {
      return null;
    }
    return this.deliverToWebhook(
      webhook,
      'webhook.test',
      { message: 'Test webhook delivery from Nommable' },
      [0]
    );
  }

  static async emit(
    userId: string,
    event: WebhookEventType,
    data: Record<string, unknown>,
    retryDelaysMs: number[] = RETRY_DELAYS_MS
  ): Promise<void> {
    if (!AppDataSource.isInitialized) return;
    try {
      const repo = AppDataSource.getRepository(Webhook);
      const webhooks = await repo.find({
        where: { userId, enabled: true },
      });

      const matching = webhooks.filter(
        (w) => Array.isArray(w.events) && w.events.includes(event)
      );
      if (matching.length === 0) return;

      await Promise.all(
        matching.map((w) => this.deliverToWebhook(w, event, data, retryDelaysMs))
      );
    } catch (err) {
      logger.error({ err, userId, event }, 'Failed to emit webhook event');
    }
  }

  private static async deliverToWebhook(
    webhook: Webhook,
    event: string,
    data: Record<string, unknown>,
    retryDelaysMs: number[]
  ): Promise<WebhookDelivery> {
    const timestamp = new Date().toISOString();
    const payload: Record<string, unknown> = {
      event,
      timestamp,
      data,
    };
    const rawBody = JSON.stringify(payload);

    let secret = '';
    try {
      secret = decrypt(webhook.secretEncrypted);
    } catch {
      secret = '';
    }
    const signature = signWebhookPayload(secret, timestamp, rawBody);

    let status: 'success' | 'failed' = 'failed';
    let statusCode: number | null = null;
    let errorMsg: string | null = null;
    let attempts = 0;

    for (let i = 0; i < retryDelaysMs.length; i++) {
      attempts += 1;
      await sleep(retryDelaysMs[i]);
      try {
        const res = await axios.post(webhook.url, rawBody, {
          headers: {
            'Content-Type': 'application/json',
            'X-Nommable-Event': event,
            'X-Nommable-Timestamp': timestamp,
            'X-Nommable-Signature': signature,
          },
          timeout: 5000,
          validateStatus: () => true,
        });
        statusCode = res.status;
        if (res.status >= 200 && res.status < 300) {
          status = 'success';
          errorMsg = null;
          break;
        }
        errorMsg = `HTTP ${res.status}`;
      } catch (err: any) {
        errorMsg = err?.message || 'Request failed';
      }
    }

    const deliveryRepo = AppDataSource.getRepository(WebhookDelivery);
    const saved = await deliveryRepo.save(
      deliveryRepo.create({
        webhookId: webhook.id,
        event,
        payload,
        status,
        statusCode,
        error: errorMsg,
        attempts,
      })
    );

    // Prune older delivery rows beyond MAX_DELIVERY_HISTORY
    const oldRows = await deliveryRepo.find({
      where: { webhookId: webhook.id },
      order: { createdAt: 'DESC' },
      skip: MAX_DELIVERY_HISTORY,
    });
    if (oldRows.length > 0) {
      await deliveryRepo.remove(oldRows).catch(() => {});
    }

    return saved;
  }
}
