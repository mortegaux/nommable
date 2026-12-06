import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Issue #20 — import confidence review & repair queue.
 *
 * - `import_confidence` on `recipes`: the persisted confidence report
 *   (score + per-field issues) so the review UI can show per-field
 *   indicators without re-running the evaluator.
 * - `source_snapshot` on `recipes`: the raw source text/URL an import was
 *   captured from, enabling the side-by-side source vs. captured view.
 * - `failed_imports` table: retry queue for imports that could not be
 *   read, with a clear error message and retry count.
 */
export class AddImportReview1795000000000 implements MigrationInterface {
    name = 'AddImportReview1795000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "recipes" ADD COLUMN "import_confidence" text`);
        await queryRunner.query(`ALTER TABLE "recipes" ADD COLUMN "source_snapshot" text`);

        await queryRunner.query(`CREATE TABLE "failed_imports" (
            "id" varchar PRIMARY KEY NOT NULL,
            "user_id" varchar NOT NULL,
            "sourceType" varchar NOT NULL,
            "sourceRef" text,
            "errorMessage" text NOT NULL,
            "retryCount" integer NOT NULL DEFAULT (0),
            "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
            "updatedAt" datetime NOT NULL DEFAULT (datetime('now')),
            CONSTRAINT "FK_failed_imports_user" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
        )`);
        await queryRunner.query(`CREATE INDEX "IDX_failed_imports_user" ON "failed_imports" ("user_id")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "failed_imports"`);
        // SQLite: drop columns via table rebuild is not attempted here; the
        // added columns are nullable and harmless if left behind.
    }
}