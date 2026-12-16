import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds a scope column to api_tokens (audit finding M-4).
 *
 * 'full' (default) tokens authenticate the general API via
 * Authorization: Bearer. 'feed' tokens are read-only and only accepted by
 * the iCal feed routes (?token=...), so a feed URL leaking into logs or
 * browser history cannot be replayed against the rest of the API.
 */
export class AddApiTokenScope1799000000000 implements MigrationInterface {
  name = 'AddApiTokenScope1799000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "api_tokens" ADD COLUMN "scope" varchar NOT NULL DEFAULT 'full'`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "api_tokens" DROP COLUMN "scope"`);
  }
}