/**
 * Passphrase encryption for backup archives (M-3).
 *
 * An encrypted backup is a single binary file with the layout:
 *
 *   magic (8 bytes)  "NOMMBAK1"  — format tag, lets the app detect encrypted
 *                                  archives without relying on file extensions
 *   version (1 byte) envelope format version (currently 1)
 *   salt (16 bytes)  random, per-archive
 *   iv (12 bytes)    random, per-archive
 *   ciphertext       AES-256-GCM encrypted archive bytes
 *   auth tag (16 bytes) GCM authentication tag (appended last)
 *
 * The key is derived from the user's passphrase with scrypt (N=2^15, the
 * Node default) — no application secret is involved, so an encrypted
 * backup can only be opened with the passphrase itself. GCM's auth tag
 * makes a wrong passphrase or any tampering fail loudly instead of
 * yielding garbage.
 *
 * Encryption/decryption are streaming: archives can be large (the restore
 * cap is 1 GiB), so nothing is ever fully buffered in memory. Decryption
 * writes to a temp file and only moves it into place once the GCM auth
 * tag verifies, so a wrong passphrase never leaves plaintext behind.
 */
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pipeline } from 'stream/promises';

const ALGORITHM = 'aes-256-gcm';
/** "NOMMBAK1" — Nommable BAcKup, format 1. */
export const ENCRYPTED_BACKUP_MAGIC = Buffer.from('NOMMBAK1', 'ascii');
export const ENCRYPTED_BACKUP_VERSION = 1;
const SALT_LENGTH = 16;
const IV_LENGTH = 12; // GCM standard IV size
const HEADER_LENGTH = ENCRYPTED_BACKUP_MAGIC.length + 1 + SALT_LENGTH + IV_LENGTH;
const AUTH_TAG_LENGTH = 16;
const SCRYPT_PARAMS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export class BackupPassphraseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupPassphraseError';
  }
}

/** True when the file starts with the encrypted-backup magic header. */
export function isEncryptedBackupFile(filePath: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(ENCRYPTED_BACKUP_MAGIC.length);
    const bytesRead = fs.readSync(fd, head, 0, head.length, 0);
    return (
      bytesRead === head.length &&
      head.subarray(0, ENCRYPTED_BACKUP_MAGIC.length).equals(ENCRYPTED_BACKUP_MAGIC)
    );
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Best effort.
      }
    }
  }
}

function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return crypto.scryptSync(passphrase, salt, 32, SCRYPT_PARAMS);
}

/**
 * Read the envelope header (magic + version + salt + iv). Throws
 * `BackupPassphraseError` when the file is too small, has the wrong magic,
 * or an unknown version.
 */
function readHeader(srcPath: string): { salt: Buffer; iv: Buffer } {
  const header = Buffer.alloc(HEADER_LENGTH);
  let fd: number | null = null;
  try {
    fd = fs.openSync(srcPath, 'r');
    const bytesRead = fs.readSync(fd, header, 0, HEADER_LENGTH, 0);
    if (bytesRead < HEADER_LENGTH) {
      throw new BackupPassphraseError('File is too small to be an encrypted backup');
    }
    if (!header.subarray(0, ENCRYPTED_BACKUP_MAGIC.length).equals(ENCRYPTED_BACKUP_MAGIC)) {
      throw new BackupPassphraseError('File is not an encrypted Nommable backup');
    }
    if (header[ENCRYPTED_BACKUP_MAGIC.length] !== ENCRYPTED_BACKUP_VERSION) {
      throw new BackupPassphraseError('Unsupported encrypted backup format version');
    }
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Best effort.
      }
    }
  }
  return {
    salt: header.subarray(
      ENCRYPTED_BACKUP_MAGIC.length + 1,
      ENCRYPTED_BACKUP_MAGIC.length + 1 + SALT_LENGTH
    ),
    iv: header.subarray(ENCRYPTED_BACKUP_MAGIC.length + 1 + SALT_LENGTH, HEADER_LENGTH),
  };
}

/**
 * Encrypt `srcPath` into `destPath` under the given passphrase. The header
 * is written first, then the plaintext is streamed through AES-256-GCM
 * with backpressure (pipeline), and the final bytes + GCM auth tag are
 * appended. On any failure a partially written destination is removed.
 */
export async function encryptBackupFile(
  srcPath: string,
  destPath: string,
  passphrase: string
): Promise<void> {
  const salt = crypto.randomBytes(SALT_LENGTH);
  const iv = crypto.randomBytes(IV_LENGTH);
  const key = deriveKey(passphrase, salt);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const input = fs.createReadStream(srcPath);
  const output = fs.createWriteStream(destPath);
  try {
    // Write the envelope header.
    output.write(
      Buffer.concat([ENCRYPTED_BACKUP_MAGIC, Buffer.from([ENCRYPTED_BACKUP_VERSION]), salt, iv])
    );
    // Stream plaintext through the cipher. The cipher is a Transform, so
    // pipeline() pipes input → cipher → output with backpressure and
    // destroys every stream on error. The GCM auth tag is only available
    // after the last input byte, so it is appended in the 'end' handler
    // before the output is closed.
    cipher.pipe(output);
    input.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (!cipher.write(buf)) {
        input.pause();
        cipher.once('drain', () => input.resume());
      }
    });
    input.on('end', () => {
      try {
        output.write(cipher.final());
        output.write(cipher.getAuthTag());
        output.end();
      } catch (err) {
        output.destroy(err as Error);
      }
    });
    input.on('error', (err) => output.destroy(err));
    await new Promise<void>((resolve, reject) => {
      output.on('finish', resolve);
      output.on('error', reject);
    });
  } catch (err) {
    try {
      fs.unlinkSync(destPath);
    } catch {
      // Best effort.
    }
    throw err;
  }
}

/**
 * Decrypt `srcPath` into `destPath` with the given passphrase. The trailing
 * GCM auth tag is read separately and set on the decipher before the
 * ciphertext is streamed through it, so a wrong passphrase or tampered
 * bytes fail loudly (pipeline error) instead of yielding garbage. Decrypted
 * bytes land in a temp file and are only moved into place after the stream
 * completes, so a failure never leaves plaintext at `destPath`.
 */
export async function decryptBackupFile(
  srcPath: string,
  destPath: string,
  passphrase: string
): Promise<void> {
  const { salt, iv } = readHeader(srcPath);
  const key = deriveKey(passphrase, salt);
  const tmpPath = path.join(
    os.tmpdir(),
    `nommable-decrypt-${Date.now()}-${crypto.randomBytes(8).toString('hex')}.tmp`
  );
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  // Read the trailing 16 bytes (the auth tag) separately so they are never
  // fed to the decipher as ciphertext.
  const stat = fs.statSync(srcPath);
  if (stat.size < HEADER_LENGTH + AUTH_TAG_LENGTH) {
    throw new BackupPassphraseError('File is too small to be an encrypted backup');
  }
  const tagBuf = Buffer.alloc(AUTH_TAG_LENGTH);
  const tagFd = fs.openSync(srcPath, 'r');
  try {
    const bytesRead = fs.readSync(tagFd, tagBuf, 0, AUTH_TAG_LENGTH, stat.size - AUTH_TAG_LENGTH);
    if (bytesRead !== AUTH_TAG_LENGTH) {
      throw new BackupPassphraseError('File is too small to be an encrypted backup');
    }
  } finally {
    fs.closeSync(tagFd);
  }
  decipher.setAuthTag(tagBuf);
  // Ciphertext spans [HEADER_LENGTH, size - AUTH_TAG_LENGTH).
  const input = fs.createReadStream(srcPath, {
    start: HEADER_LENGTH,
    end: stat.size - AUTH_TAG_LENGTH - 1,
  });
  const output = fs.createWriteStream(tmpPath);
  try {
    // Stream the ciphertext through the decipher. If the tag does not
    // verify (wrong passphrase / tampering), pipeline() rejects here.
    await pipeline(input, decipher, output);
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Best effort.
    }
    if (err instanceof BackupPassphraseError) throw err;
    throw new BackupPassphraseError(
      'Could not decrypt backup — wrong passphrase or corrupt file'
    );
  }
}