import request from 'supertest';
import { createApp } from '../../app';
import { config } from '../../config';

/**
 * CORS origin-reflection hardening: a wildcard CORS_ORIGIN (`*` → `origin:
 * true`) reflects ANY request origin. It must never be combined with
 * `Access-Control-Allow-Credentials` — otherwise any website could make
 * credentialed cross-origin API calls as the signed-in user. With an
 * explicit origin list, credentials remain enabled.
 */
describe('CORS origin policy hardening', () => {
  const originalOrigin = config.cors.origin;

  afterEach(() => {
    config.cors.origin = originalOrigin;
  });

  it('never allows credentials when the origin is a wildcard', async () => {
    config.cors.origin = true; // what CORS_ORIGIN=* resolves to
    const app = createApp();

    const res = await request(app)
      .get('/health')
      .set('Origin', 'https://evil.example.com');

    expect(res.headers['access-control-allow-origin']).toBe('https://evil.example.com');
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('allows credentials for an explicit origin list', async () => {
    config.cors.origin = 'http://localhost:5173';
    const app = createApp();

    const allowed = await request(app)
      .get('/health')
      .set('Origin', 'http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    // A single-string origin is a static allowlist value: the cors
    // middleware echoes the configured origin for every request (the
    // browser enforces the match). Credentials stay enabled.
    const denied = await request(app)
      .get('/health')
      .set('Origin', 'https://evil.example.com');
    expect(denied.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(denied.headers['access-control-allow-credentials']).toBe('true');
  });

  it('resolves CORS_ORIGIN=* to a boolean wildcard in config', () => {
    const saved = process.env.CORS_ORIGIN;
    process.env.CORS_ORIGIN = '*';
    try {
      jest.resetModules();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const wildcardConfig = require('../../config').config;
      expect(wildcardConfig.cors.origin).toBe(true);
    } finally {
      if (saved === undefined) delete process.env.CORS_ORIGIN;
      else process.env.CORS_ORIGIN = saved;
      jest.resetModules();
    }
  });
});