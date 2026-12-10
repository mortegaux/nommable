import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// Flat config (eslint 9). Replaces .eslintrc.json — same rule set:
// eslint:recommended + plugin:@typescript-eslint/recommended, plus the
// project's no-unused-vars (ignores ^_-prefixed args) and no-explicit-any
// (warn) overrides.
export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      'packages/frontend/dist/**',
      '**/*.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  }
);
