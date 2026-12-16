import request from 'supertest';
import axios from 'axios';
import { createApp } from '../../app';
import { SystemSettingsService } from '../../services/settings/system-settings.service';
import { EmailService } from '../../services/email/email.service';
import { AppDataSource } from '../../db/data-source';
import { AIConfig, User } from '../../db/entities';

const app = createApp();

/**
 * SSRF guard for user-supplied AI base URLs (issue #125).
 *
 * Any authenticated user can reach PUT /api/ai/my-config and
 * POST /api/ai/my-config/test; before the guard they could point the
 * server at http://127.0.0.1:*, http://169.254.169.254, or any RFC1918
 * address and have Nommable issue requests there (response oracle via
 * the test endpoints). These tests pin the enforcement at the HTTP
 * boundary: internal targets are rejected before any request is made,
 * the LAN opt-in (AI_ALLOW_PRIVATE_BASE_URL) re-allows private ranges,
 * and the operator-trusted localhost default still works.
 *
 * All base URLs here are literal IPs, so no DNS lookup is involved.
 */
describe('AI base URL SSRF guard (#125)', () => {
  let adminToken = '';
  let postSpy: jest.SpyInstance;
  const savedFlag = process.env.AI_ALLOW_PRIVATE_BASE_URL;

  beforeAll(async () => {
    await SystemSettingsService.initialize();
    await EmailService.initialize();
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    delete process.env.AI_ALLOW_PRIVATE_BASE_URL;
    const res = await request(app)
      .post('/api/setup/complete')
      .send({
        admin: { username: 'ssrfadmin', password: 'password123' },
        smtp: { skipped: true },
        library: { mode: 'shared' },
        ai: { enabled: false },
      });
    expect(res.status).toBe(201);
    adminToken = res.body.token;

    // my-config endpoints are rejected in shared mode; switch to per-user.
    const cfg = await request(app)
      .post('/api/ai/config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ provider: 'google', apiKey: 'sk-c…-key', aiMode: 'per-user', enabled: true });
    expect(cfg.status).toBe(201);

    // Mock the Ollama sink: if the guard ever fails to block, the request
    // would "succeed" here and the not-called assertions below catch it.
    postSpy = jest
      .spyOn(axios, 'post')
      .mockResolvedValue({
        status: 200,
        data: { response: 'hi' },
      } as Awaited<ReturnType<typeof axios.post>>);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (savedFlag === undefined) delete process.env.AI_ALLOW_PRIVATE_BASE_URL;
    else process.env.AI_ALLOW_PRIVATE_BASE_URL = savedFlag;
  });

  // ---------- write path: PUT /api/ai/my-config ----------

  it.each([
    ['loopback', 'http://127.0.0.1:11434'],
    ['IPv6 loopback', 'http://[::1]:11434'],
    ['cloud metadata', 'http://169.254.169.254'],
    ['RFC1918 (10/8)', 'http://10.0.0.5:11434'],
    ['RFC1918 (192.168/16)', 'http://192.168.1.50:11434'],
    ['CGNAT / Tailscale', 'http://100.64.0.1:11434'],
  ])('rejects saving a %s base URL with 400', async (_label, baseUrl) => {
    const res = await request(app)
      .put('/api/ai/my-config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ provider: 'ollama', baseUrl });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/internal, loopback, or link-local/);
  });

  it('saves a public base URL', async () => {
    const res = await request(app)
      .put('/api/ai/my-config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ provider: 'ollama', baseUrl: 'http://93.184.216.34:11434' });
    expect(res.status).toBe(200);
    expect(res.body.baseUrl).toBe('http://93.184.216.34:11434');
  });

  it('LAN opt-in allows private ranges but still rejects loopback and metadata', async () => {
    process.env.AI_ALLOW_PRIVATE_BASE_URL = 'true';

    const lan = await request(app)
      .put('/api/ai/my-config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ provider: 'ollama', baseUrl: 'http://192.168.1.50:11434' });
    expect(lan.status).toBe(200);
    expect(lan.body.baseUrl).toBe('http://192.168.1.50:11434');

    const loopback = await request(app)
      .put('/api/ai/my-config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434' });
    expect(loopback.status).toBe(400);

    const metadata = await request(app)
      .put('/api/ai/my-config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ provider: 'ollama', baseUrl: 'http://169.254.169.254' });
    expect(metadata.status).toBe(400);
  });

  // ---------- test path: POST /api/ai/my-config/test ----------

  it('never contacts an internal base URL from the personal test endpoint', async () => {
    const res = await request(app)
      .post('/api/ai/my-config/test')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ provider: 'ollama', baseUrl: 'http://10.0.0.5:11434' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/internal, loopback, or link-local/);
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('fails closed for a stored (pre-fix) internal base URL', async () => {
    // Simulate a row written before the guard existed.
    const userRepo = AppDataSource.getRepository(User);
    const admin = await userRepo.findOne({ where: { username: 'ssrfadmin' } });
    expect(admin).toBeTruthy();
    const aiConfigRepo = AppDataSource.getRepository(AIConfig);
    await aiConfigRepo.save(
      aiConfigRepo.create({
        userId: admin!.id,
        isGlobal: false,
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        enabled: true,
      })
    );

    // No baseUrl in the body: the saved row's value is the effective one.
    const res = await request(app)
      .post('/api/ai/my-config/test')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ provider: 'ollama' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/internal, loopback, or link-local/);
    expect(postSpy).not.toHaveBeenCalled();
  });

  // ---------- admin paths ----------

  it('rejects an internal base URL on the admin config test endpoint', async () => {
    const res = await request(app)
      .post('/api/ai/config/test')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ provider: 'ollama', baseUrl: 'http://127.0.0.1:9999' });
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/internal, loopback, or link-local/);
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('rejects an internal base URL when updating the global config', async () => {
    const res = await request(app)
      .put('/api/ai/config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ baseUrl: 'http://169.254.169.254' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/internal, loopback, or link-local/);
  });

  it('rejects an internal base URL on the model listing endpoint', async () => {
    const res = await request(app)
      .get('/api/ai/models')
      .set('Authorization', `Bearer ${adminToken}`)
      .query({ provider: 'ollama', baseUrl: 'http://127.0.0.1:1' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/internal, loopback, or link-local/);
  });

  // ---------- trusted operator path must NOT break ----------

  it('still tests the trusted localhost default with no user-supplied URL', async () => {
    const res = await request(app)
      .post('/api/ai/config/test')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ provider: 'ollama' });
    expect(res.body.success).toBe(true);
    expect(postSpy).toHaveBeenCalledTimes(1);
    const calledUrl = postSpy.mock.calls[0][0] as string;
    expect(calledUrl).toContain('/api/generate');
    expect(calledUrl).toMatch(/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/);
  });
});
