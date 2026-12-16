import crypto from 'crypto';
import { config } from '../config';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;

// Random per-boot key used when no key material is configured (issue #129).
// Cached so encrypt/decrypt stay consistent within a process; ciphertexts
// from previous boots will not decrypt after a restart, which is why this
// fallback warns loudly instead of using publicly known key material.
let ephemeralKey: Buffer | null = null;

function getEphemeralKey(): Buffer {
  if (!ephemeralKey) {
    ephemeralKey = crypto.randomBytes(32);
    console.warn(
      'SECURITY: No ENCRYPTION_KEY or explicit auth secret configured. Using a random ' +
        'per-boot encryption key — stored secrets (AI keys, webhook secrets) from previous ' +
        'runs will not decrypt, and new ones will not survive restarts. Set ENCRYPTION_KEY ' +
        '(64-character hex) for a persistent instance.'
    );
  }
  return ephemeralKey;
}

function getKey(): Buffer {
  const keyHex = config.encryption?.key || process.env.ENCRYPTION_KEY || '';
  if (keyHex && /^[0-9a-fA-F]{64}$/.test(keyHex)) {
    return Buffer.from(keyHex, 'hex');
  }
  // Issue #129: never fall back to a hardcoded, publicly known key literal.
  return getEphemeralKey();
}

export function encrypt(plaintext: string): string {
  const key = getKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  let encrypted = cipher.update(plaintext, 'utf8');
  encrypted = Buffer.concat([encrypted, cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [iv.toString('base64'), authTag.toString('base64'), encrypted.toString('base64')].join(':');
}

export function decrypt(encrypted: string): string {
  const key = getKey();
  const parts = encrypted.split(':');
  if (parts.length !== 3) throw new Error('Invalid encrypted format');
  const iv = Buffer.from(parts[0], 'base64');
  const authTag = Buffer.from(parts[1], 'base64');
  const ciphertext = Buffer.from(parts[2], 'base64');
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(ciphertext);
  decrypted = Buffer.concat([decrypted, decipher.final()]);
  return decrypted.toString('utf8');
}

export function isEncrypted(value?: string | null): boolean {
  if (!value || typeof value !== 'string') return false;
  const parts = value.split(':');
  if (parts.length !== 3) return false;
  try {
    const iv = Buffer.from(parts[0], 'base64');
    const authTag = Buffer.from(parts[1], 'base64');
    return iv.length === IV_LENGTH && authTag.length === AUTH_TAG_LENGTH;
  } catch {
    return false;
  }
}

export function safeDecrypt(value?: string | null): string | undefined {
  if (!value) return undefined;
  if (!isEncrypted(value)) {
    if (value.split(':').length === 3) {
      return undefined;
    }
    // Plaintext legacy or unencrypted key, return as-is
    return value;
  }
  try {
    return decrypt(value);
  } catch (err) {
    console.warn(
      'Failed to decrypt API key, returning undefined:',
      err instanceof Error ? err.message : err
    );
    return undefined;
  }
}

