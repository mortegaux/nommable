import { MigrationInterface, QueryRunner } from "typeorm";

export class AddRecipeShareAndImportStatus1793000000000 implements MigrationInterface {
    name = 'AddRecipeShareAndImportStatus1793000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Add import_status to recipes
        await queryRunner.query(`ALTER TABLE \"recipes\" ADD COLUMN \"import_status\" varchar NOT NULL DEFAULT ('confirmed')`);
        
        // Create recipe_shares table
        await queryRunner.query(`CREATE TABLE \"recipe_shares\" (\"id\" varchar PRIMARY KEY NOT NULL, \"token\" varchar NOT NULL, \"recipeId\" varchar NOT NULL, \"user_id\" varchar NOT NULL, \"accessLevel\" varchar NOT NULL DEFAULT ('public'), \"expiresAt\" datetime, \"created_at\" datetime NOT NULL DEFAULT (datetime('now')), \"recipe_id\" varchar, CONSTRAINT \"UQ_b14fb4a61e995d565e7ab8d0533\" UNIQUE (\"token\"), CONSTRAINT \"FK_da9c9b94d5d6df69856d09dc6f\" FOREIGN KEY (\"recipe_id\") REFERENCES \"recipes\" (\"id\") ON DELETE CASCADE ON UPDATE NO ACTION, CONSTRAINT \"FK_62b4fbab5cac6c62e0b5d7b00d4\" FOREIGN KEY (\"user_id\") REFERENCES \"users\" (\"id\") ON DELETE CASCADE ON UPDATE NO ACTION)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE \"recipe_shares\"`);
        // SQLite does not support DROP COLUMN, so we can't easily revert the add column without recreating the table.
    }
}