import request from 'supertest';
import { createApp } from '../../app';
import { SystemSettingsService } from '../../services/settings/system-settings.service';
import { EmailService } from '../../services/email/email.service';
import { AppDataSource } from '../../db/data-source';
import { UserInvitation } from '../../db/entities';

const app = createApp();

/**
 * Invitation token validation must work for unauthenticated visitors
 * (issue #126): the registration page calls GET /api/invitations/:token
 * before the user has any session. Previously router.use(authMiddleware)
 * was mounted before the route, so every valid token 401'd and the page
 * showed "Invalid or expired invitation link" for everyone.
 *
 * These tests pin: public validate works, invalid/expired/accepted tokens
 * are rejected, the full invite→register flow works without a session,
 * and the admin-only invitation routes still require auth.
 */
describe('Invitation validation (/api/invitations)', () => {
  let adminToken = '';

  beforeAll(async () => {
    await SystemSettingsService.initialize();
    await EmailService.initialize();
  });

  beforeEach(async () => {
    const res = await request(app)
      .post('/api/setup/complete')
      .send({
        admin: { username: 'inviteadmin', password: 'password123' },
        smtp: { skipped: true },
        library: { mode: 'shared' },
        ai: { enabled: false },
      });
    expect(res.status).toBe(201);
    adminToken = res.body.token;
    expect(adminToken).toBeTruthy();
  });

  async function createInvitation(email: string, role = 'user') {
    const res = await request(app)
      .post('/api/invitations')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ email, role });
    expect(res.status).toBe(201);
    return res.body;
  }

  // ---------- the #126 regression: public validate ----------

  it('validates a token without any authentication (the #126 regression)', async () => {
    const inv = await createInvitation('invitee@example.com');

    const res = await request(app).get(`/api/invitations/validate/${inv.token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      email: 'invitee@example.com',
      role: 'user',
      valid: true,
    });
  });

  it('rejects an unknown token with 400 even without auth', async () => {
    const res = await request(app).get(
      '/api/invitations/validate/00000000-0000-4000-8000-000000000000'
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid or expired/i);
  });

  it('rejects an expired token', async () => {
    const inv = await createInvitation('expired@example.com');
    // Backdate the expiry directly — the service checks expiresAt on read.
    await AppDataSource.getRepository(UserInvitation).update(inv.id, {
      expiresAt: new Date(Date.now() - 60_000),
    });

    const res = await request(app).get(`/api/invitations/validate/${inv.token}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid or expired/i);
  });

  // ---------- full flow without a session ----------

  it('supports the full invite → register → invalidated flow unauthenticated', async () => {
    const inv = await createInvitation('newmember@example.com');

    // 1. Register page validates the token (no session yet).
    const validate = await request(app).get(`/api/invitations/validate/${inv.token}`);
    expect(validate.status).toBe(200);

    // 2. Register with the invitation token.
    const reg = await request(app)
      .post('/api/auth/register/invite')
      .send({ token: inv.token, username: 'newmember', password: 'password123' });
    expect(reg.status).toBe(201);
    expect(reg.body.token).toBeTruthy();
    expect(reg.body.user.email).toBe('newmember@example.com');

    // 3. The token is now consumed: validate must fail.
    const after = await request(app).get(`/api/invitations/validate/${inv.token}`);
    expect(after.status).toBe(400);

    // 4. The new user can actually log in.
    const login = await request(app)
      .post('/api/auth/login')
      .send({ username: 'newmember', password: 'password123' });
    expect(login.status).toBe(200);
    expect(login.body.token).toBeTruthy();
  });

  it('rejects a too-short password at the invite-register gate (L-5)', async () => {
    const inv = await createInvitation('shortpw@example.com');
    const reg = await request(app)
      .post('/api/auth/register/invite')
      .send({ token: inv.token, username: 'shortpw', password: 'short1' });
    expect(reg.status).toBe(400);
    expect(reg.body.error).toMatch(/at least 8 characters/i);

    // The token was NOT consumed by the rejected attempt.
    const validate = await request(app).get(`/api/invitations/validate/${inv.token}`);
    expect(validate.status).toBe(200);
  });

  // ---------- admin routes stay protected ----------

  it('keeps the admin invitation routes behind auth', async () => {
    const list = await request(app).get('/api/invitations');
    expect(list.status).toBe(401);

    const create = await request(app)
      .post('/api/invitations')
      .send({ email: 'nope@example.com', role: 'user' });
    expect(create.status).toBe(401);

    // And the public validate route did not leak admin data: a token from
    // another admin's invitation still validates only its own fields.
    const inv = await createInvitation('other@example.com', 'admin');
    const res = await request(app).get(`/api/invitations/validate/${inv.token}`);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['email', 'role', 'valid']);
  });
});
