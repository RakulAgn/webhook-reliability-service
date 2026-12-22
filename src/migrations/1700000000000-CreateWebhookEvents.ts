import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateWebhookEvents1700000000000 implements MigrationInterface {
  name = 'CreateWebhookEvents1700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "webhook_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "provider" character varying(80) NOT NULL,
        "event_id" character varying(200) NOT NULL,
        "type" character varying(120),
        "payload" jsonb NOT NULL,
        "status" character varying(20) NOT NULL DEFAULT 'received',
        "attempts" integer NOT NULL DEFAULT 0,
        "last_error" text,
        "processed_at" TIMESTAMP WITH TIME ZONE,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "uq_provider_event" UNIQUE ("provider", "event_id"),
        CONSTRAINT "PK_webhook_events" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_webhook_events_provider" ON "webhook_events" ("provider")`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_webhook_events_status" ON "webhook_events" ("status")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "webhook_events"`);
  }
}
