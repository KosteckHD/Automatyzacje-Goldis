import type { QueryInterface } from "sequelize";

/** Give formerly unassigned leads to the actor who launched their result set. */
export async function up({ context }: { context: QueryInterface }): Promise<void> {
  await context.sequelize.query(`
    UPDATE business_leads lead
       SET assigned_to_user_id = result_set.actor_user_id,
           assigned_by_user_id = result_set.actor_user_id,
           assigned_at = COALESCE(lead.created_at, now()),
           assignment_version = lead.assignment_version + 1,
           updated_at = now()
      FROM result_sets result_set
     WHERE result_set.result_set_id = lead.result_set_id
       AND result_set.tenant_id = lead.tenant_id
       AND lead.assigned_to_user_id IS NULL
       AND lead.tool_id = 'oc-policy-verification'
  `);
}

export async function down(): Promise<void> {
  throw new Error("PERSONAL_LEAD_POOLS_CANNOT_BE_SAFELY_REVERSED");
}
