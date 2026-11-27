import type { QueryInterface } from "sequelize";

export async function up({ context }: { context: QueryInterface }): Promise<void> {
  await context.sequelize.query(
    `ALTER TABLE business_leads DROP CONSTRAINT business_leads_contact_status_valid;
     ALTER TABLE business_leads ADD CONSTRAINT business_leads_contact_status_valid
       CHECK (contact_status IN ('not_contacted', 'contacted', 'offer_accepted', 'not_interested'));`,
  );
}

export async function down(): Promise<void> {
  throw new Error("LEAD_CONTACTED_STATUS_MIGRATION_IS_NOT_REVERSED_AUTOMATICALLY");
}
