import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Shopping-list pantry & category-order support — issue #22.
 *
 * - shopping_list_items.in_pantry: persists the "pantry already covers this"
 *   flag set during meal-plan generation (mark mode) so the badge survives
 *   reloads.
 * - user_preferences.shoppingCategoryOrder: per-user category ordering for
 *   shopping lists (store-layout flow).
 *
 * Also repairs a latent schema gap: the UserPreferences entity declared a
 * `dashboardLayout` column (added in 81c39f9, dashboard customization #83)
 * but no migration ever created it, so persisting a dashboard layout failed
 * at runtime with "table user_preferences has no column named
 * dashboardLayout". The column is added here conditionally so fresh and
 * existing databases both end up correct.
 */
export class AddPantryFlagAndCategoryOrder1797000000000 implements MigrationInterface {
    name = 'AddPantryFlagAndCategoryOrder1797000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "shopping_list_items" ADD COLUMN "in_pantry" boolean NOT NULL DEFAULT (0)`);

        const prefColumns = await queryRunner.query(`PRAGMA table_info("user_preferences")`);
        const names = new Set((prefColumns as Array<{ name: string }>).map((c) => c.name));
        if (!names.has('dashboardLayout')) {
            await queryRunner.query(`ALTER TABLE "user_preferences" ADD COLUMN "dashboardLayout" text`);
        }
        if (!names.has('shoppingCategoryOrder')) {
            await queryRunner.query(`ALTER TABLE "user_preferences" ADD COLUMN "shoppingCategoryOrder" text`);
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "shopping_list_items" DROP COLUMN "in_pantry"`);
        // dashboardLayout is intentionally NOT dropped: it predates this
        // migration's knowledge of it and other code depends on it.
        await queryRunner.query(`ALTER TABLE "user_preferences" DROP COLUMN "shoppingCategoryOrder"`);
    }
}
