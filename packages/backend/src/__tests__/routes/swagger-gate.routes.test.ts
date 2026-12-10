import request from 'supertest';
import { createApp } from '../../app';
import { config } from '../../config';

/**
 * Issue #130: the Swagger surface must not be reachable unless explicitly
 * enabled (default OFF in production, so the API shape is not exposed to
 * anyone who can reach the server).
 */
describe('Swagger docs gate (#130)', () => {
  const originalEnabled = config.swagger.enabled;

  afterEach(() => {
    config.swagger.enabled = originalEnabled;
  });

  it('serves the API docs when enabled', async () => {
    config.swagger.enabled = true;
    const app = createApp();

    const res = await request(app).get('/api/docs/');
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/swagger/i);
  });

  it('returns 404 when disabled', async () => {
    config.swagger.enabled = false;
    const app = createApp();

    await request(app).get('/api/docs/').expect(404);
    await request(app).get('/api/docs').expect(404);
  });

  it('resolves the default from NODE_ENV: off in production, on otherwise', () => {
    const saved = {
      NODE_ENV: process.env.NODE_ENV,
      SWAGGER_ENABLED: process.env.SWAGGER_ENABLED,
    };
    delete process.env.SWAGGER_ENABLED;
    try {
      // Fresh config module under each environment — the guards in
      // config/index.ts are all satisfied by the test env setup, so this
      // is safe to require.
      process.env.NODE_ENV = 'production';
      jest.resetModules();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const prodConfig = require('../../config').config;
      expect(prodConfig.swagger.enabled).toBe(false);

      process.env.NODE_ENV = 'development';
      jest.resetModules();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const devConfig = require('../../config').config;
      expect(devConfig.swagger.enabled).toBe(true);

      // An explicit override wins in both directions.
      process.env.SWAGGER_ENABLED = 'true';
      process.env.NODE_ENV = 'production';
      jest.resetModules();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const overrideConfig = require('../../config').config;
      expect(overrideConfig.swagger.enabled).toBe(true);
    } finally {
      if (saved.NODE_ENV === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = saved.NODE_ENV;
      if (saved.SWAGGER_ENABLED === undefined) delete process.env.SWAGGER_ENABLED;
      else process.env.SWAGGER_ENABLED = saved.SWAGGER_ENABLED;
      jest.resetModules();
    }
  });
});
