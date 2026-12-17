import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * First-class cuisine field — issue #170.
 *
 * recipes.cuisine: curated-enum cuisine (see CUISINES in shared types),
 * replacing the old practice of smuggling schema.org recipeCuisine into
 * `categories`. Nullable; unset means "no cuisine", so no backfill.
 */
export class AddRecipeCuisine1801000000000 implements MigrationInterface {
    name = 'AddRecipeCuisine1801000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        const columns = await queryRunner.query(`PRAGMA table_info("recipes")`);
        const names = new Set((columns as Array<{ name: string }>).map((c) => c.name));
        if (!names.has('cuisine')) {
            await queryRunner.query(`ALTER TABLE "recipes" ADD COLUMN "cuisine" varchar`);
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "recipes" DROP COLUMN "cuisine"`);
    }
}