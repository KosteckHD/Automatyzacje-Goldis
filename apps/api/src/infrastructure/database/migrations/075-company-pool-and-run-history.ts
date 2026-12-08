import type { QueryInterface } from "sequelize";

export async function up({ context }: { context: QueryInterface }): Promise<void> {
  await context.sequelize.transaction(async (transaction) => {
    await context.sequelize.query(`
      ALTER TABLE business_leads ADD COLUMN pool_published_at timestamptz;
      UPDATE business_leads SET pool_published_at = updated_at WHERE result_status = 'ready';
      CREATE FUNCTION stamp_lead_pool_publication() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.result_status = 'ready' AND NEW.pool_published_at IS NULL THEN
          NEW.pool_published_at := clock_timestamp();
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER lead_pool_publication BEFORE INSERT OR UPDATE OF result_status ON business_leads
        FOR EACH ROW EXECUTE FUNCTION stamp_lead_pool_publication();
      CREATE INDEX business_leads_company_publication_idx
        ON business_leads (tenant_id, tool_id, canonical_entity_id, pool_published_at, lead_id)
        WHERE result_status = 'ready';
      CREATE INDEX automation_runs_identity_history_idx
        ON automation_runs (canonical_entity_id, lead_identity_key, created_at DESC)
        WHERE status <> 'cancelled';
      CREATE UNIQUE INDEX automation_runs_identity_active_global_uidx
        ON automation_runs (canonical_entity_id, lead_identity_key)
        WHERE canonical_entity_id IS NOT NULL AND lead_identity_key IS NOT NULL
          AND status NOT IN ('completed', 'failed', 'no_matching_policies', 'cancelled');
    `, { transaction });
  });
}

export async function down({ context }: { context: QueryInterface }): Promise<void> {
  await context.sequelize.transaction(async (transaction) => {
    await context.sequelize.query(`
      DROP INDEX automation_runs_identity_active_global_uidx;
      DROP INDEX automation_runs_identity_history_idx;
      DROP INDEX business_leads_company_publication_idx;
      DROP TRIGGER lead_pool_publication ON business_leads;
      DROP FUNCTION stamp_lead_pool_publication();
      ALTER TABLE business_leads DROP COLUMN pool_published_at;
    `, { transaction });
  });
}
