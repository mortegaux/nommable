import fs from 'node:fs';
import path from 'node:path';
import { logger } from '../../utils/logger';
import { createBackupArchive, getBackupsDir } from './backup.service';

export interface BackupSchedulerOptions {
  enabled?: boolean;
  intervalHours?: number;
  retentionCount?: number;
  backupsDir?: string;
  createArchiveFn?: typeof createBackupArchive;
}

export class BackupSchedulerService {
  private timer: NodeJS.Timeout | null = null;
  private inProgress = false;

  private readonly enabled: boolean;
  private readonly intervalMs: number;
  private readonly retentionCount: number;
  private readonly backupsDir: string;
  private readonly createArchiveFn: typeof createBackupArchive;

  constructor(options: BackupSchedulerOptions = {}) {
    this.enabled =
      options.enabled ??
      (process.env.AUTO_BACKUP_ENABLED !== 'false' && process.env.NODE_ENV !== 'test');
    const hours =
      options.intervalHours ??
      Math.max(1, parseInt(process.env.AUTO_BACKUP_INTERVAL_HOURS || '24', 10) || 24);
    this.intervalMs = hours * 60 * 60 * 1000;
    this.retentionCount =
      options.retentionCount ??
      Math.max(1, parseInt(process.env.AUTO_BACKUP_RETENTION_COUNT || '7', 10) || 7);
    this.backupsDir = options.backupsDir ?? getBackupsDir();
    this.createArchiveFn = options.createArchiveFn ?? createBackupArchive;
  }

  start(): void {
    if (!this.enabled) {
      logger.info('Automated backup scheduler is disabled');
      return;
    }
    if (this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.runOnce();
    }, this.intervalMs);
    this.timer.unref();

    logger.info(
      { intervalMs: this.intervalMs, retentionCount: this.retentionCount, backupsDir: this.backupsDir },
      'Automated backup scheduler started'
    );
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runOnce(): Promise<string | null> {
    if (this.inProgress) {
      logger.warn('Skipping scheduled backup because a previous backup is still running');
      return null;
    }

    this.inProgress = true;
    let tmpDirToClean: string | null = null;

    try {
      fs.mkdirSync(this.backupsDir, { recursive: true });
      const { archivePath, tmpDir } = await this.createArchiveFn();
      tmpDirToClean = tmpDir;

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const targetName = `auto-${stamp}.zip`;
      const targetPath = path.join(this.backupsDir, targetName);
      fs.copyFileSync(archivePath, targetPath);

      this.pruneOldAutoBackups();
      logger.info({ file: targetName, backupsDir: this.backupsDir }, 'Scheduled backup completed');
      return targetPath;
    } catch (err) {
      logger.error({ err }, 'Scheduled backup failed');
      return null;
    } finally {
      if (tmpDirToClean) {
        try {
          fs.rmSync(tmpDirToClean, { recursive: true, force: true });
        } catch {
          // Best-effort cleanup
        }
      }
      this.inProgress = false;
    }
  }

  private pruneOldAutoBackups(): void {
    let entries: string[];
    try {
      entries = fs.readdirSync(this.backupsDir);
    } catch {
      return;
    }

    const autoBackups = entries
      .filter((name) => name.startsWith('auto-') && name.endsWith('.zip'))
      .sort()
      .reverse();

    const toDelete = autoBackups.slice(this.retentionCount);
    for (const name of toDelete) {
      try {
        fs.unlinkSync(path.join(this.backupsDir, name));
      } catch (err) {
        logger.warn({ err, file: name }, 'Failed to prune old scheduled backup');
      }
    }
  }
}

export const backupScheduler = new BackupSchedulerService();
