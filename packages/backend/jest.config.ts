import type { Config } from 'jest';

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src/__tests__'],
  testMatch: ['**/__tests__/**/*.test.ts'],
  moduleNameMapper: {
    '^@nommable/shared$': '<rootDir>/../shared/src/index',
    '^better-auth$': '<rootDir>/src/__tests__/helpers/better-auth.jest',
    '^better-auth/plugins$': '<rootDir>/src/__tests__/helpers/better-auth.jest',
    '^better-auth/crypto$': '<rootDir>/src/__tests__/helpers/better-auth.jest',
  },
  setupFiles: ['<rootDir>/src/__tests__/envSetup.ts'],
  setupFilesAfterEnv: ['<rootDir>/src/__tests__/setup.ts'],
  testTimeout: 15000,
  verbose: true,
  // css-what@8 (the only fixed line for the GHSA selector-parsing advisories) ships
  // ESM-only, but jest's CJS runtime cannot parse `export`. cheerio pulls css-what in
  // at module-load time (via cheerio-select -> css-select), so every route test that
  // imports createApp would fail to load. Transform css-what's ESM dist to CJS here.
  // The ignore-pattern exception is scoped to css-what only; no other dependency is
  // ESM-only, and there are no .js files in src, so nothing else is affected.
  transformIgnorePatterns: ['/node_modules/(?!(css-what)/)'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {}],
    '^.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true } }],
  },
};

export default config;
