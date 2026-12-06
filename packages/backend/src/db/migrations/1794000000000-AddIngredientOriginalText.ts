import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Issue #21 — ingredient normalization engine.
 *
 * Adds an optional `originalText` column to `ingredients` so every
 * normalized ingredient stays traceable to the source text it was parsed
 * from (imported recipes, scraped pages, AI extraction). Nullable: manually
 * entered ingredients simply have no source text.
 */
export class AddIngredientOriginalText1794000000000 implements MigrationInterface {
    name = 'AddIngredientOriginalText1794000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "ingredients" ADD COLUMN "originalText" text`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "ingredients" DROP COLUMN "originalText"`);
    }
}