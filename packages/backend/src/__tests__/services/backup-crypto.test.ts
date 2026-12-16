/**
 * Unit tests for the encrypted-backup envelope (M-3): encrypt → decrypt
 * round-trips, wrong-passphrase / tamper rejection, content-magic
 * detection, and failure-cleanup guarantees (no plaintext on disk when
 * decryption fails).
 */
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  BackupPassphraseError,
  ENCRYPTED_BACKUP_MAGIC,
  decryptBackupFile,
  encryptBackupFile,
  isEncryptedBackupFile,
} from '../../services/backup/backup-crypto';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nommable-crypto-test-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function makeSourceFile(content = 'backup-contents-v1'): string {
  const srcPath = path.join(tmpDir, 'source.bin');
  fs.writeFileSync(srcPath, content);
  return srcPath;
}

describe('encryptBackupFile / decryptBackupFile', () => {
  it('round-trips a file through encryption and decryption', async () => {
    const content = 'the quick brown fox jumps over the lazy dog\n'.repeat(50);
    const srcPath = makeSourceFile(content);
    const encPath = path.join(tmpDir, 'backup.enc');
    const decPath = path.join(tmpDir, 'restored.bin');
    await encryptBackupFile(srcPath, encPath, 'correct horse battery staple');
    await decryptBackupFile(encPath, decPath, 'correct horse battery staple');
    expect(fs.readFileSync(decPath)).toEqual(fs.readFileSync(srcPath));
    // The encrypted file is not the plaintext.
    expect(fs.readFileSync(encPath).includes(Buffer.from(content))).toBe(false);
  });

  it('writes the envelope header (magic + version + salt + iv)', async () => {
    const srcPath = makeSourceFile();
    const encPath = path.join(tmpDir, 'backup.enc');
    await encryptBackupFile(srcPath, encPath, 'pw');
    const head = fs.readFileSync(encPath).subarray(0, 37);
    expect(head.subarray(0, 8).equals(ENCRYPTED_BACKUP_MAGIC)).toBe(true);
    expect(head[8]).toBe(1); // format version
    expect(head.length).toBe(37); // magic 8 + version 1 + salt 16 + iv 12
  });

  it('throws BackupPassphraseError for a wrong passphrase and leaves no plaintext behind', async () => {
    const srcPath = makeSourceFile('secret data');
    const encPath = path.join(tmpDir, 'backup.enc');
    const decPath = path.join(tmpDir, 'restored.bin');
    await encryptBackupFile(srcPath, encPath, 'right-pass');
    await expect(decryptBackupFile(encPath, decPath, 'wrong-pass')).rejects.toBeInstanceOf(
      BackupPassphraseError
    );
    // A failed decryption must never produce a destination file.
    expect(fs.existsSync(decPath)).toBe(false);
  });

  it('throws BackupPassphraseError when the ciphertext is tampered with', async () => {
    const srcPath = makeSourceFile('tamper test data');
    const encPath = path.join(tmpDir, 'backup.enc');
    const decPath = path.join(tmpDir, 'restored.bin');
    await encryptBackupFile(srcPath, encPath, 'pw');
    const bytes = fs.readFileSync(encPath);
    // Flip one ciphertext byte (past the 37-byte header).
    bytes[50] ^= 0xff;
    fs.writeFileSync(encPath, bytes);
    await expect(decryptBackupFile(encPath, decPath, 'pw')).rejects.toBeInstanceOf(
      BackupPassphraseError
    );
    expect(fs.existsSync(decPath)).toBe(false);
  });

  it('rejects a file that is not an encrypted backup', async () => {
    const notBackup = makeSourceFile('just some text');
    const decPath = path.join(tmpDir, 'restored.bin');
    await expect(decryptBackupFile(notBackup, decPath, 'pw')).rejects.toBeInstanceOf(
      BackupPassphraseError
    );
    expect(fs.existsSync(decPath)).toBe(false);
  });

  it('rejects a truncated envelope', async () => {
    const srcPath = makeSourceFile('truncate me');
    const encPath = path.join(tmpDir, 'backup.enc');
    await encryptBackupFile(srcPath, encPath, 'pw');
    const bytes = fs.readFileSync(encPath);
    fs.writeFileSync(encPath, bytes.subarray(0, 20));
    const decPath = path.join(tmpDir, 'restored.bin');
    await expect(decryptBackupFile(encPath, decPath, 'pw')).rejects.toThrow(
      /too small/i
    );
    expect(fs.existsSync(decPath)).toBe(false);
  });

  it('rejects an unknown envelope version', async () => {
    const srcPath = makeSourceFile('version test');
    const encPath = path.join(tmpDir, 'backup.enc');
    await encryptBackupFile(srcPath, encPath, 'pw');
    const bytes = fs.readFileSync(encPath);
    bytes[8] = 99; // corrupt the version byte
    fs.writeFileSync(encPath, bytes);
    const decPath = path.join(tmpDir, 'restored.bin');
    await expect(decryptBackupFile(encPath, decPath, 'pw')).rejects.toThrow(
      /version/i
    );
    expect(fs.existsSync(decPath)).toBe(false);
  });

  it('produces different ciphertext for the same input (random salt + iv)', async () => {
    const srcPath = makeSourceFile('same input');
    const a = path.join(tmpDir, 'a.enc');
    const b = path.join(tmpDir, 'b.enc');
    await encryptBackupFile(srcPath, a, 'same-pass');
    await encryptBackupFile(srcPath, b, 'same-pass');
    const bytesA = fs.readFileSync(a);
    const bytesB = fs.readFileSync(b);
    expect(bytesA.equals(bytesB)).toBe(false);
    // Headers differ in the random salt/iv region.
    expect(bytesA.subarray(9, 37).equals(bytesB.subarray(9, 37))).toBe(false);
  });

  it('encrypts a multi-megabyte file (streaming path, no buffering)', async () => {
    const srcPath = path.join(tmpDir, 'big.bin');
    // ~2 MiB of pseudo-random data (compressible content would shrink the test).
    fs.writeFileSync(srcPath, crypto.randomBytes(2 * 1024 * 1024));
    const encPath = path.join(tmpDir, 'big.enc');
    const decPath = path.join(tmpDir, 'big-restored.bin');
    await encryptBackupFile(srcPath, encPath, 'pw');
    await decryptBackupFile(encPath, decPath, 'pw');
    expect(fs.readFileSync(decPath).equals(fs.readFileSync(srcPath))).toBe(true);
  });
});

describe('isEncryptedBackupFile', () => {
  it('detects an encrypted backup by content magic', async () => {
    const srcPath = makeSourceFile();
    const encPath = path.join(tmpDir, 'backup.enc');
    await encryptBackupFile(srcPath, encPath, 'pw');
    expect(isEncryptedBackupFile(encPath)).toBe(true);
  });

  it('rejects plain zips, plain text, and missing files', async () => {
    const zipPath = path.join(tmpDir, 'real.zip');
    fs.writeFileSync(zipPath, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]));
    expect(isEncryptedBackupFile(zipPath)).toBe(false);

    const txtPath = makeSourceFile('not a backup');
    expect(isEncryptedBackupFile(txtPath)).toBe(false);

    expect(isEncryptedBackupFile(path.join(tmpDir, 'missing.enc'))).toBe(false);
  });

  it('rejects a file too small to hold the magic', async () => {
    const tiny = path.join(tmpDir, 'tiny.enc');
    fs.writeFileSync(tiny, Buffer.from([0x4e, 0x4f, 0x4d])); // "NOM" only
    expect(isEncryptedBackupFile(tiny)).toBe(false);
  });
});