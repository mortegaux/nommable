import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Public recipe share link limits - issue #29.
 *
 * Adds the columns the share-link feature needs on top of the table shipped
 * by 1793000000000-AddRecipeShareAndImportStatus (which must not be edited):
 *
 * - recipe_shares.maxAccesses: optional view limit (null = unlimited)
 * - recipe_shares.accessCount: successful guest views so far
 * - recipe_shares.revokedAt: soft-revoke timestamp (revoked links stop
 *   working immediately; soft revoke keeps view counts for the owner)
 *
 * Columns are added conditionally (PRAGMA-guarded, same posture as
 * 1797000000000) so the migration is safe against databases that already
 * carry any of them.
 */
export class AddRecipeShareLimits1798000000000 implements MigrationInterface {
    name = 'AddRecipeShareLimits1798000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        const columns = await queryRunner.query(`PRAGMA table_info("recipe_shares")`);
        const names = new Set((columns as Array<{ name: string }>).map((c) => c.name));

        if (!names.has('maxAccesses')) {
            await queryRunner.query(`ALTER TABLE "recipe_shares" ADD COLUMN "maxAccesses" integer`);
        }
        if (!names.has('accessCount')) {
            await queryRunner.query(`ALTER TABLE "recipe_shares" ADD COLUMN "accessCount" integer NOT NULL DEFAULT (0)`);
        }
        if (!names.has('revokedAt')) {
            await queryRunner.query(`ALTER TABLE "recipe_shares" ADD COLUMN "revokedAt" datetime`);
        }
    }

    public async down(_queryRunner: QueryRunner): Promise<void> {
        // SQLite cannot reliably DROP COLUMN across supported versions; the
        // additive columns are harmless if a downgrade is ever needed
        // (same posture as 1793000000000's down()).
    }
}