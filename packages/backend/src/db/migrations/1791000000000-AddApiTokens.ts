import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddApiTokens1791000000000 implements MigrationInterface {
  name = 'AddApiTokens1791000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "api_tokens" (
        "id" varchar PRIMARY KEY NOT NULL,
        "user_id" varchar NOT NULL,
        "name" varchar NOT NULL,
        "token_prefix" varchar NOT NULL,
        "token_hash" varchar NOT NULL,
        "last_used_at" datetime,
        "expires_at" datetime,
        "revoked_at" datetime,
        "created_at" datetime NOT NULL DEFAULT (datetime('now')),
        CONSTRAINT "UQ_api_tokens_token_hash" UNIQUE ("token_hash"),
        CONSTRAINT "FK_api_tokens_user" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_api_tokens_user_id" ON "api_tokens" ("user_id")`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_api_tokens_user_id"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "api_tokens"`);
  }
}
