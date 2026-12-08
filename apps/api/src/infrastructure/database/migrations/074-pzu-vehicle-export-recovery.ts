import type { QueryInterface } from "sequelize";

export async function up({ context }: { context: QueryInterface }): Promise<void> {
  await context.sequelize.query(`
    ALTER TABLE pzu_vehicle_exports
      ADD COLUMN queued_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN lease_recoveries integer NOT NULL DEFAULT 0,
      ADD COLUMN portal_retry_after timestamptz;
    CREATE INDEX pzu_exports_portal_cooldown ON pzu_vehicle_exports(portal_retry_after)
      WHERE portal_retry_after IS NOT NULL;
  `);
}

export async function down({ context }: { context: QueryInterface }): Promise<void> {
  await context.sequelize.query(`
    ALTER TABLE pzu_vehicle_exports DROP COLUMN queued_at, DROP COLUMN lease_recoveries, DROP COLUMN portal_retry_after;
  `);
}
