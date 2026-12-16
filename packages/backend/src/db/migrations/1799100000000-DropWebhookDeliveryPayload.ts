import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Drops webhook_deliveries.payload (audit finding M-5).
 *
 * Delivery history kept a full copy of every event payload (recipe and
 * meal-plan data) for up to 50 deliveries per webhook. The delivery-log UI
 * only shows event/status metadata, so the stored payloads were pure
 * data-at-rest exposure: a database leak or an unencrypted backup copied
 * historical recipe/meal-plan data. Outbound delivery is unaffected — the
 * payload is still sent to the receiver, it is just no longer retained.
 *
 * The down migration restores the column shape but cannot recover the
 * dropped payload data.
 */
export class DropWebhookDeliveryPayload1799100000000 implements MigrationInterface {
  name = 'DropWebhookDeliveryPayload1799100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "webhook_deliveries" DROP COLUMN "payload"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // NOT NULL requires a default when adding to a table with existing rows.
    await queryRunner.query(
      `ALTER TABLE "webhook_deliveries" ADD COLUMN "payload" text NOT NULL DEFAULT ''`
    );
  }
}