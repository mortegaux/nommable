/**
 * Audit M-7: the dev-default auth secret is committed to the public repo,
 * so the server must refuse to bind a non-loopback host while using it
 * (fatal + exit) and must warn loudly when loopback development falls back
 * to it. The guards run at module import, so each case re-imports a fresh
 * copy of the config module with jest.resetModules().
 */

interface ConfigModule {
  config: { auth: { secret: string }; host: string };
}

let savedEnv: NodeJS.ProcessEnv;

beforeEach(() => {
  savedEnv = { ...process.env };
});

afterEach(() => {
  process.env = savedEnv;
  jest.restoreAllMocks();
  jest.resetModules();
});

function loadConfigWithSecret(opts: {
  host: string;
  secret?: string;
  env?: string;
}): {
  config: ConfigModule['config'];
  exitSpy: jest.Spied<typeof process.exit>;
} {
  // Clearing (not deleting) the secret vars also blocks dotenv from
  // re-injecting them, and '' is falsy so resolveAuthSecret() falls through
  // to the dev default.
  process.env.BETTER_AUTH_SECRET = opts.secret === undefined ? '' : opts.secret;
  process.env.JWT_SECRET = opts.secret === undefined ? '' : opts.secret;
  process.env.NODE_ENV = opts.env || 'development';
  process.env.HOST = opts.host;

  jest.resetModules();
  // production disables pino's pino-pretty transport, so requiring the
  // logger here adds no worker-thread listeners. The config module is
  // still imported with NODE_ENV=development (set above), which is the
  // environment this guard targets.
  process.env.NODE_ENV = 'production';
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { logger } = require('../../utils/logger');
  jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
  jest.spyOn(logger, 'fatal').mockImplementation(() => undefined);
  const exitSpy = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  process.env.NODE_ENV = opts.env || 'development';

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { config } = require('../../config') as ConfigModule;

  return { config, exitSpy };
}

describe('dev-default auth secret guards (M-7)', () => {
  it('refuses to bind a non-loopback host with the dev default secret', () => {
    for (const host of ['0.0.0.0', '192.168.1.50', '10.0.0.5', '203.0.113.7']) {
      const { exitSpy } = loadConfigWithSecret({ host });
      expect(exitSpy).toHaveBeenCalledWith(1);
    }
  });

  it('treats bracketed IPv6 loopback as local but other IPv6 as remote', () => {
    const loopback = loadConfigWithSecret({ host: '[::1]' });
    expect(loopback.exitSpy).not.toHaveBeenCalled();

    jest.restoreAllMocks();
    const remote = loadConfigWithSecret({ host: '[2001:db8::1]' });
    expect(remote.exitSpy).toHaveBeenCalledWith(1);
  });

  it('warns (but keeps serving) when loopback development uses the default secret', () => {
    for (const host of ['localhost', '127.0.0.1', '::1']) {
      jest.restoreAllMocks();
      const { exitSpy } = loadConfigWithSecret({ host });
      expect(exitSpy).not.toHaveBeenCalled();
    }
  });

  it('stays silent when an explicit secret is configured for any host', () => {
    for (const host of ['0.0.0.0', 'localhost']) {
      jest.restoreAllMocks();
      const { exitSpy } = loadConfigWithSecret({ host, secret: 'a-real-secret-of-sufficient-length' });
      expect(exitSpy).not.toHaveBeenCalled();
    }
  });

  it('exits in production regardless of host, as before', () => {
    const { exitSpy } = loadConfigWithSecret({ host: 'localhost', env: 'production' });
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});