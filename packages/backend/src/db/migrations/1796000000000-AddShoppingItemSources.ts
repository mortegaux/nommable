import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Shopping list provenance — issue #22.
 *
 * shopping_list_items.sources stores a JSON array of provenance entries
 * ([{ recipeId, name }]) so a merged item can show every recipe it came
 * from, not just the first one.
 */
export class AddShoppingItemSources1796000000000 implements MigrationInterface {
    name = 'AddShoppingItemSources1796000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "shopping_list_items" ADD COLUMN "sources" text`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "shopping_list_items" DROP COLUMN "sources"`);
    }
}