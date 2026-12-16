import request from 'supertest';
import { createApp } from '../../app';
import { config } from '../../config';
import { SystemSettingsService } from '../../services/settings/system-settings.service';
import { EmailService } from '../../services/email/email.service';

const app = createApp();

/**
 * Audit M-8: invitation URLs used to be derived from the client's
 * Origin/Referer headers, so an attacker could have invite links (which
 * carry registration tokens) emailed to a domain they control. The base
 * URL must now come strictly from server config (CORS_ORIGIN): spoofed
 * request headers are ignored, an explicit configured origin wins over the
 * default, a wildcard falls back to localhost, and a misconfigured entry
 * never leaks into the link.
 */
describe('Invitation URL source (/api/invitations)', () => {
  let adminToken = '';
  const savedCorsOrigin = config.cors.origin;

  beforeAll(async () => {
    await SystemSettingsService.initialize();
    await EmailService.initialize();
  });

  beforeEach(async () => {
    const res = await request(app)
      .post('/api/setup/complete')
      .send({
        admin: { username: 'urladmin', password: 'password123' },
        smtp: { skipped: true },
        library: { mode: 'shared' },
        ai: { enabled: false },
      });
    expect(res.status).toBe(201);
    adminToken = res.body.token;
    expect(adminToken).toBeTruthy();
  });

  afterEach(() => {
    config.cors.origin = savedCorsOrigin;
  });

  it('ignores spoofed Origin/Referer headers and uses the configured origin', async () => {
    const res = await request(app)
      .post('/api/invitations')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', 'https://attacker.example')
      .set('Referer', 'https://attacker.example/steal')
      .send({ email: 'invitee@example.com', role: 'user' });
    expect(res.status).toBe(201);

    // Test env leaves CORS_ORIGIN unset, so the default applies.
    expect(res.body.inviteUrl).toMatch(/^http:\/\/localhost:5173\/register\?token=/);
    expect(res.body.inviteUrl).not.toContain('attacker.example');
    expect(res.body.inviteUrl).not.toContain('steal');
  });

  it('uses an explicitly configured origin over the default', async () => {
    config.cors.origin = 'https://nommable.example.com';

    const res = await request(app)
      .post('/api/invitations')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', 'https://attacker.example')
      .send({ email: 'invitee2@example.com', role: 'user' });
    expect(res.status).toBe(201);

    expect(res.body.inviteUrl).toMatch(
      /^https:\/\/nommable\.example\.com\/register\?token=/
    );
  });

  it('picks the first usable entry when the origin list is an array', async () => {
    config.cors.origin = ['https://first.example.com', 'https://second.example.com'];

    const res = await request(app)
      .post('/api/invitations')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ email: 'invitee3@example.com', role: 'user' });
    expect(res.status).toBe(201);

    expect(res.body.inviteUrl).toMatch(/^https:\/\/first\.example\.com\/register\?token=/);
  });

  it('falls back to localhost when the configured origin is a wildcard or invalid', async () => {
    for (const wildcard of [true, 'not-a-url'] as const) {
      config.cors.origin = wildcard;

      const res = await request(app)
        .post('/api/invitations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ email: `invitee-${wildcard}@example.com`, role: 'user' });
      expect(res.status).toBe(201);

      expect(res.body.inviteUrl).toMatch(/^http:\/\/localhost:5173\/register\?token=/);
    }
  });

  it('applies the same rule to listed invitations and resends', async () => {
    const created = await request(app)
      .post('/api/invitations')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', 'https://attacker.example')
      .send({ email: 'listed@example.com', role: 'user' });
    expect(created.status).toBe(201);

    const list = await request(app)
      .get('/api/invitations')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Referer', 'https://attacker.example/ref');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].inviteUrl).toMatch(/^http:\/\/localhost:5173\/register\?token=/);

    const resend = await request(app)
      .post(`/api/invitations/${created.body.id}/resend`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', 'https://attacker.example');
    expect(resend.status).toBe(200);
    expect(resend.body.inviteUrl).toMatch(/^http:\/\/localhost:5173\/register\?token=/);
    expect(resend.body.inviteUrl).not.toContain('attacker.example');
  });
});