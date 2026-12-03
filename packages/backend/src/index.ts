import { config } from './config';
import { initializeDatabase } from './db/startup';
import { AdminInitService } from './services/admin/admin-init.service';
import { TaxonomyService } from './services/taxonomy/taxonomy.service';
import { ImageStorageService } from './services/image-storage.service';
import { EmailService } from './services/email/email.service';
import { SystemSettingsService } from './services/settings/system-settings.service';
import { createApp } from './app';
import { logger } from './utils/logger';
import { backupScheduler } from './services/backup/backup-scheduler.service';

process.on('unhandledRejection', (reason, promise) => {
  logger.error({ promise, reason }, 'Unhandled Rejection');
});

process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Uncaught Exception');
  process.exit(1);
});

async function bootstrap() {
  // Initialize the database. Migration / corruption / downgrade failures
  // are fail-fast with an actionable error (see db/startup.ts); only
  // transient connection failures are retried. Never serves traffic
  // without a healthy, current-schema database.
  await initializeDatabase();
  logger.info('Database connected');

  // Initialize unified image storage (sync disk <-> PostgreSQL)
  await ImageStorageService.initialize();
  logger.info('Image storage initialized');

  // Initialize SMTP settings table
  await EmailService.initialize();
  logger.info('Email settings initialized');

  // Initialize system settings table (e.g., shared recipe catalog toggle)
  await SystemSettingsService.initialize();
  logger.info('System settings initialized');

  // Only seed admin on boot if SEED_ADMIN_ON_BOOT=true; otherwise fresh installs
  // use the browser Onboarding Wizard at /setup.
  if (process.env.SEED_ADMIN_ON_BOOT === 'true') {
    await AdminInitService.initializeAdminAccount();
  } else {
    logger.info('Onboarding wizard enabled for first-run admin setup (/setup)');
  }

  // Seed per-user taxonomy data (idempotent; covers existing users at every startup)
  const taxonomyService = new TaxonomyService();
  await taxonomyService.seedForAllUsers();
  logger.info('Taxonomy data seeded');

  const app = createApp();

  // Start automated backup scheduler
  backupScheduler.start();

  // Start server
  app.listen(config.port, config.host, () => {
    logger.info(`Server running on http://${config.host}:${config.port}`);
    logger.info(`Environment: ${config.env}`);
  });
}

bootstrap().catch((error) => {
  // Any startup failure (database, image storage, settings, ...) must
  // exit non-zero. Previously a failure here only hit the
  // `unhandledRejection` logger above and left the process hanging
  // without serving traffic — or worse, half-started.
  logger.fatal({ err: error }, 'Fatal startup error');
  process.exit(1);
});
