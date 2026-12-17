import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * User-selectable default landing page — issue #178.
 *
 * user_preferences.defaultLandingPage: the top-level route to redirect to
 * when the user visits `/`. Nullable; unset means the default (dashboard),
 * so no backfill is needed.
 */
export class AddDefaultLandingPage1800000000000 implements MigrationInterface {
    name = 'AddDefaultLandingPage1800000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        const prefColumns = await queryRunner.query(`PRAGMA table_info("user_preferences")`);
        const names = new Set((prefColumns as Array<{ name: string }>).map((c) => c.name));
        if (!names.has('defaultLandingPage')) {
            await queryRunner.query(`ALTER TABLE "user_preferences" ADD COLUMN "defaultLandingPage" varchar`);
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "user_preferences" DROP COLUMN "defaultLandingPage"`);
    }
}