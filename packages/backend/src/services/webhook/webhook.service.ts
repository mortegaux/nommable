import crypto from 'node:crypto';
import axios from 'axios';
import * as dns from 'dns';
import ipaddr from 'ipaddr.js';
import { AppDataSource } from '../../db/data-source';
import { Webhook, WebhookDelivery } from '../../db/entities';
import { decrypt, encrypt } from '../../utils/crypto';
import { logger } from '../../utils/logger';
import { isBlockedIp } from '../../utils/ssrf-guard';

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

export function validateWebhookUrlSyntax(rawUrl: string): string {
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
  return parsed.toString();
}

/**
 * SSRF policy for webhook targets (issue #124).
 *
 * Strict mode (default): every DNS-resolved address must be globally
 * routable, matching `isBlockedIp` in utils/ssrf-guard. Loopback, private
 * ranges, link-local (cloud metadata), CGNAT, multicast, and IPv4-embedding
 * transition mechanisms (6to4, Teredo, NAT64, IPv4-mapped) are all rejected.
 *
 * LAN mode (WEBHOOK_ALLOW_PRIVATE_NETWORKS=true): additionally allows
 * RFC1918 private ranges, IPv6 unique-local (fc00::/7), and CGNAT, for
 * self-hosters whose webhook targets (Home Assistant, n8n) live on the
 * local network. Loopback, link-local/metadata, multicast, reserved, and
 * transition mechanisms stay blocked in both modes.
 */
function webhookIpAllowed(ip: string): boolean {
  if (!isBlockedIp(ip)) return true;
  if (process.env.WEBHOOK_ALLOW_PRIVATE_NETWORKS !== 'true') return false;
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(ip);
  } catch {
    return false;
  }
  const range = parsed.range();
  return range === 'private' || range === 'uniqueLocal' || range === 'carrierGradeNat';
}

/**
 * Validate a webhook target URL: syntax, then DNS resolution, then the
 * SSRF policy above. Async because it resolves hostnames; every resolved
 * address must pass `webhookIpAllowed`. Literal IPs skip DNS.
 */
export async function validateWebhookUrl(rawUrl: string): Promise<string> {
  const normalized = validateWebhookUrlSyntax(rawUrl);
  const parsed = new URL(normalized);
  // WHATWG URL keeps brackets on IPv6 literals; strip them for the IP checks.
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');

  if (ipaddr.isValid(bareHost)) {
    if (!webhookIpAllowed(bareHost)) {
      throw new Error('Webhook URL cannot target internal, loopback, or link-local addresses');
    }
    return normalized;
  }

  let addresses: dns.LookupAddress[];
  try {
    addresses = await dns.promises.lookup(bareHost, { all: true });
  } catch {
    throw new Error('Could not resolve Webhook URL host');
  }
  if (addresses.length === 0 || addresses.some((a) => !webhookIpAllowed(a.address))) {
    throw new Error('Webhook URL cannot target internal, loopback, or link-local addresses');
  }
  return normalized;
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

const MAX_WEBHOOK_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * POST a webhook payload, following redirects manually and re-validating
 * every hop against the webhook SSRF policy (issue #124). Plain axios
 * `maxRedirects` does not re-validate redirect targets, so a public URL
 * 302-redirecting to an internal address would bypass validation entirely.
 * The initial URL is assumed already validated by the caller.
 */
async function postWithGuardedRedirects(
  url: string,
  body: string,
  headers: Record<string, string>
): Promise<{ status: number }> {
  let currentUrl = url;
  for (let hop = 0; hop <= MAX_WEBHOOK_REDIRECTS; hop++) {
    const res = await axios.post(currentUrl, body, {
      headers,
      timeout: 5000,
      maxRedirects: 0,
      validateStatus: () => true,
    });
    const location = res.headers?.location;
    if (
      REDIRECT_STATUSES.has(res.status) &&
      typeof location === 'string' &&
      location.length > 0
    ) {
      if (hop === MAX_WEBHOOK_REDIRECTS) {
        throw new Error('Too many webhook redirects');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = await validateWebhookUrl(nextUrl);
      continue;
    }
    return { status: res.status };
  }
  throw new Error('Too many webhook redirects');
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
    const url = await validateWebhookUrl(input.url);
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
      existing.url = await validateWebhookUrl(updates.url);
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
    let secretUnavailable = false;
    try {
      secret = decrypt(webhook.secretEncrypted);
    } catch {
      // Fail closed (issue #128): never sign with an empty key — an
      // empty-key HMAC is deterministic and forgeable, and receivers get
      // no signal that verification is meaningless. Skip the outbound
      // request and record the failure so operators re-enter the secret.
      secretUnavailable = true;
    }

    let status: 'success' | 'failed' = 'failed';
    let statusCode: number | null = null;
    let errorMsg: string | null = null;
    let attempts = 0;

    if (secretUnavailable) {
      errorMsg =
        'Signing secret unavailable (decryption failed) — delivery skipped; re-enter the webhook secret';
    } else {
      const signature = signWebhookPayload(secret, timestamp, rawBody);

      for (let i = 0; i < retryDelaysMs.length; i++) {
        attempts += 1;
        await sleep(retryDelaysMs[i]);
        try {
          // Re-validate at delivery time: DNS may have changed since the URL
          // was stored, and pre-fix rows may point at internal addresses.
          const safeUrl = await validateWebhookUrl(webhook.url);
          const res = await postWithGuardedRedirects(safeUrl, rawBody, {
            'Content-Type': 'application/json',
            'X-Nommable-Event': event,
            'X-Nommable-Timestamp': timestamp,
            'X-Nommable-Signature': signature,
          });
          statusCode = res.status;
          if (res.status >= 200 && res.status < 300) {
            status = 'success';
            errorMsg = null;
            break;
          }
          errorMsg = `HTTP ${res.status}`;
        } catch (err) {
          errorMsg = (err instanceof Error ? err.message : '') || 'Request failed';
        }
      }
    }

    const deliveryRepo = AppDataSource.getRepository(WebhookDelivery);
    // The payload is deliberately NOT persisted (audit M-5): delivery
    // history keeps event/status metadata only, so recipe/meal-plan data
    // never accumulates at rest in the database or in backups.
    const saved = await deliveryRepo.save(
      deliveryRepo.create({
        webhookId: webhook.id,
        event,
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
