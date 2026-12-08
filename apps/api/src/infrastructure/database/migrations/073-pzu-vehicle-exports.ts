import type { QueryInterface } from "sequelize";

export async function up({ context }: { context: QueryInterface }) {
  await context.sequelize.transaction(async (transaction) => {
    await context.sequelize.query(`
      CREATE TABLE pzu_vehicle_exports (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL, lead_id uuid NOT NULL, run_id uuid NOT NULL,
        live_run_id uuid REFERENCES automation_runs(id) ON DELETE CASCADE,
        snapshot_id uuid REFERENCES lead_result_snapshots(snapshot_id) ON DELETE CASCADE,
        requested_by uuid NOT NULL, execution_user uuid NOT NULL, request_key uuid NOT NULL,
        status text NOT NULL CHECK (status IN ('queued','running','paused','ready','empty')),
        reason text, generation integer NOT NULL DEFAULT 1,
        lease_id uuid, lease_until timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
        workbook bytea, checksum text,
        FOREIGN KEY (lead_id, tenant_id) REFERENCES business_leads(lead_id, tenant_id) ON DELETE CASCADE,
        UNIQUE (tenant_id, lead_id, run_id, requested_by, request_key),
        CHECK ((live_run_id IS NULL) <> (snapshot_id IS NULL))
      );
      CREATE INDEX pzu_exports_lead_run ON pzu_vehicle_exports(lead_id, run_id, created_at DESC);
      CREATE INDEX pzu_exports_live_run ON pzu_vehicle_exports(live_run_id) WHERE live_run_id IS NOT NULL;
      CREATE INDEX pzu_exports_snapshot ON pzu_vehicle_exports(snapshot_id) WHERE snapshot_id IS NOT NULL;
      CREATE UNIQUE INDEX pzu_exports_one_active ON pzu_vehicle_exports(lead_id, run_id)
        WHERE status IN ('queued','running','paused');
      CREATE UNIQUE INDEX pzu_exports_one_portal_session ON pzu_vehicle_exports((1)) WHERE status = 'running';
      CREATE INDEX pzu_exports_dispatch ON pzu_vehicle_exports(created_at) WHERE status = 'queued';
      CREATE TABLE pzu_vehicle_export_items (
        id uuid PRIMARY KEY, export_id uuid NOT NULL REFERENCES pzu_vehicle_exports(id) ON DELETE CASCADE,
        ordinal integer NOT NULL, registration text, registration_key text,
        status text NOT NULL CHECK (status IN ('pending','complete','missing_registration','duplicate','not_found','registration_mismatch','incomplete')),
        fields text[], result bytea
      );
      CREATE INDEX pzu_export_items_order ON pzu_vehicle_export_items(export_id, ordinal, id);
      CREATE UNIQUE INDEX pzu_export_registration_key ON pzu_vehicle_export_items(export_id, registration_key)
        WHERE registration_key IS NOT NULL;
    `, { transaction });
  });
}

export async function down({ context }: { context: QueryInterface }) {
  await context.sequelize.transaction(async (transaction) => {
    await context.dropTable("pzu_vehicle_export_items", { transaction });
    await context.dropTable("pzu_vehicle_exports", { transaction });
  });
}
