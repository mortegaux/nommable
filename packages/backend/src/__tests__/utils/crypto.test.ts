import nodeCrypto from 'node:crypto';
import { encrypt, decrypt, isEncrypted, safeDecrypt } from '../../utils/crypto';

describe('CryptoService', () => {
  beforeAll(() => {
    process.env.ENCRYPTION_KEY = 'a'.repeat(64);
  });

  describe('encrypt/decrypt', () => {
    it('encrypts and decrypts a string', () => {
      const plaintext = 'sk-test-api-key-12345';
      const encrypted = encrypt(plaintext);
      expect(encrypted).not.toBe(plaintext);
      expect(decrypt(encrypted)).toBe(plaintext);
    });

    it('produces different ciphertext for same input (random IV)', () => {
      const plaintext = 'sk-test-api-key-12345';
      expect(encrypt(plaintext)).not.toBe(encrypt(plaintext));
    });

    it('encrypted format is iv:authTag:ciphertext', () => {
      const parts = encrypt('test').split(':');
      expect(parts).toHaveLength(3);
    });
  });

  describe('isEncrypted', () => {
    it('returns true for encrypted values', () => {
      expect(isEncrypted(encrypt('test'))).toBe(true);
    });

    it('returns false for plaintext', () => {
      expect(isEncrypted('sk-plaintext-key')).toBe(false);
    });

    it('returns false for strings with colons but wrong byte lengths', () => {
      expect(isEncrypted('abc:def:ghi')).toBe(false);
    });
  });

  describe('safeDecrypt', () => {
    it('returns undefined for undefined or null or empty', () => {
      expect(safeDecrypt(undefined)).toBeUndefined();
      expect(safeDecrypt(null)).toBeUndefined();
      expect(safeDecrypt('')).toBeUndefined();
    });

    it('returns raw string for unencrypted plaintext', () => {
      expect(safeDecrypt('sk-test-plaintext-key')).toBe('sk-test-plaintext-key');
    });

    it('decrypts encrypted ciphertext', () => {
      const encrypted = encrypt('my-secret-key');
      expect(safeDecrypt(encrypted)).toBe('my-secret-key');
    });

    it('returns undefined gracefully on malformed encrypted string', () => {
      expect(safeDecrypt('invalid:base64:format')).toBeUndefined();
    });
  });
});

describe('Encryption key resolution (#129)', () => {
  const KEY_VARS = ['ENCRYPTION_KEY', 'BETTER_AUTH_SECRET', 'JWT_SECRET'] as const;
  let saved: Record<string, string | undefined>;

  beforeAll(() => {
    saved = {};
    for (const key of KEY_VARS) saved[key] = process.env[key];
  });

  afterEach(() => {
    for (const key of KEY_VARS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    jest.resetModules();
  });

  // Load a fresh copy of the crypto util (and the config it reads) under the
  // current environment — simulates a process boot.
  function freshCrypto(): typeof import('../../utils/crypto') {
    jest.resetModules();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('../../utils/crypto');
  }

  // Attempt to decrypt a ciphertext with a key derived from the given key
  // material (the way the old hardcoded fallbacks would have).
  function tryDecryptWith(ciphertext: string, keyMaterial: string): string | null {
    const key = nodeCrypto.createHash('sha256').update(keyMaterial).digest();
    const parts = ciphertext.split(':').map((p) => Buffer.from(p, 'base64'));
    if (parts.length !== 3) return null;
    const [iv, authTag, data] = parts;
    try {
      const decipher = nodeCrypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }

  it('never uses the hardcoded public literal as key material', () => {
    delete process.env.ENCRYPTION_KEY;
    delete process.env.BETTER_AUTH_SECRET;
    delete process.env.JWT_SECRET;

    const { encrypt, decrypt } = freshCrypto();
    const ciphertext = encrypt('top-secret');

    // The random per-boot key works within this process...
    expect(decrypt(ciphertext)).toBe('top-secret');
    // ...but the old public fallbacks must not be able to decrypt it.
    expect(tryDecryptWith(ciphertext, 'nommable-default-secret-key')).toBeNull();
    expect(
      tryDecryptWith(ciphertext, 'nommable-dev-secret-key-change-this-in-production')
    ).toBeNull();
  });

  it('treats the repo dev-default auth secret as public, not key material', () => {
    delete process.env.ENCRYPTION_KEY;
    process.env.BETTER_AUTH_SECRET = 'nommab...tion';

    const { encrypt } = freshCrypto();
    const ciphertext = encrypt('top-secret');

    expect(
      tryDecryptWith(ciphertext, 'nommable-dev-secret-key-change-this-in-production')
    ).toBeNull();
  });

  it('keeps decrypting stored values when ENCRYPTION_KEY is set (simulated restart)', () => {
    process.env.ENCRYPTION_KEY = '***'.repeat(64);

    const before = freshCrypto();
    const ciphertext = before.encrypt('stored-secret');

    // Simulate a process restart with the same environment.
    const after = freshCrypto();
    expect(after.decrypt(ciphertext)).toBe('stored-secret');
  });

  it('still derives from an explicitly configured auth secret (legacy deployments)', () => {
    delete process.env.ENCRYPTION_KEY;
    process.env.BETTER_AUTH_SECRET = 'a-real...alue';

    const before = freshCrypto();
    const ciphertext = before.encrypt('legacy-secret');

    const after = freshCrypto();
    expect(after.decrypt(ciphertext)).toBe('legacy-secret');
  });
});
