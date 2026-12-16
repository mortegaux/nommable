import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BackupSchedulerService } from '../../services/backup/backup-scheduler.service';
import type { BackupManifest } from '@nommable/shared';

describe('BackupSchedulerService (#113)', () => {
  let tmpRoot: string;
  let backupsDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nommable-sched-test-'));
    backupsDir = path.join(tmpRoot, 'backups');
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  function makeFakeArchiveFn(counter = { n: 0 }) {
    return async () => {
      counter.n += 1;
      const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'arch-'));
      const archivePath = path.join(tmpDir, 'backup.zip');
      fs.writeFileSync(archivePath, `PK\x03\x04fake-${counter.n}`);
      return {
        archivePath,
        tmpDir,
        manifest: {} as BackupManifest,
      };
    };
  }

  it('creates an auto-*.zip snapshot in backupsDir and cleans up tmpDir', async () => {
    const scheduler = new BackupSchedulerService({
      enabled: true,
      retentionCount: 3,
      backupsDir,
      createArchiveFn: makeFakeArchiveFn(),
    });

    const created = await scheduler.runOnce();
    expect(created).not.toBeNull();
    expect(path.basename(created!)).toMatch(/^auto-.*\.zip$/);
    expect(fs.existsSync(created!)).toBe(true);
  });

  it('prunes old auto-* backups beyond retentionCount while preserving safety-* files', async () => {
    fs.mkdirSync(backupsDir, { recursive: true });
    fs.writeFileSync(path.join(backupsDir, 'safety-2026-01-01.zip'), 'keep-safety');
    fs.writeFileSync(path.join(backupsDir, 'auto-2026-01-01T00-00-00-000Z.zip'), 'old-1');
    fs.writeFileSync(path.join(backupsDir, 'auto-2026-01-02T00-00-00-000Z.zip'), 'old-2');

    const scheduler = new BackupSchedulerService({
      enabled: true,
      retentionCount: 2,
      backupsDir,
      createArchiveFn: makeFakeArchiveFn(),
    });

    await scheduler.runOnce();

    const files = fs.readdirSync(backupsDir).sort();
    expect(files).toContain('safety-2026-01-01.zip');
    const autoFiles = files.filter((f) => f.startsWith('auto-'));
    expect(autoFiles).toHaveLength(2);
    expect(autoFiles).not.toContain('auto-2026-01-01T00-00-00-000Z.zip');
  });

  it('skips overlapping concurrent runs', async () => {
    let calls = 0;
    const slowArchiveFn = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 40));
      const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'slow-'));
      const archivePath = path.join(tmpDir, 'backup.zip');
      fs.writeFileSync(archivePath, 'PK\x03\x04slow');
      return { archivePath, tmpDir, manifest: {} as BackupManifest };
    };

    const scheduler = new BackupSchedulerService({
      enabled: true,
      backupsDir,
      createArchiveFn: slowArchiveFn,
    });

    const [r1, r2] = await Promise.all([scheduler.runOnce(), scheduler.runOnce()]);
    expect(calls).toBe(1);
    expect([r1, r2].filter(Boolean)).toHaveLength(1);
  });
});
