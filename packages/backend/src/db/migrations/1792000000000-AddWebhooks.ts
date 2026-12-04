import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddWebhooks1792000000000 implements MigrationInterface {
  name = 'AddWebhooks1792000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "webhooks" (
        "id" varchar PRIMARY KEY NOT NULL,
        "user_id" varchar NOT NULL,
        "name" varchar NOT NULL,
        "url" varchar NOT NULL,
        "secret_prefix" varchar NOT NULL,
        "secret_encrypted" text NOT NULL,
        "events" text NOT NULL,
        "enabled" boolean NOT NULL DEFAULT (1),
        "created_at" datetime NOT NULL DEFAULT (datetime('now')),
        "updated_at" datetime NOT NULL DEFAULT (datetime('now')),
        CONSTRAINT "FK_webhooks_user" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_webhooks_user_id" ON "webhooks" ("user_id")`
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "webhook_deliveries" (
        "id" varchar PRIMARY KEY NOT NULL,
        "webhook_id" varchar NOT NULL,
        "event" varchar NOT NULL,
        "payload" text NOT NULL,
        "status" varchar NOT NULL,
        "status_code" integer,
        "error" text,
        "attempts" integer NOT NULL DEFAULT (1),
        "created_at" datetime NOT NULL DEFAULT (datetime('now')),
        CONSTRAINT "FK_webhook_deliveries_webhook" FOREIGN KEY ("webhook_id") REFERENCES "webhooks" ("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_webhook_deliveries_webhook_id" ON "webhook_deliveries" ("webhook_id")`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_webhook_deliveries_webhook_id"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "webhook_deliveries"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_webhooks_user_id"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "webhooks"`);
  }
}
