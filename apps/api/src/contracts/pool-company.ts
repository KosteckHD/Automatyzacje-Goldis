export function uniquePoolCompanyPredicate(alias: "lead" | "l" = "lead"): string {
  // Select before applying owner, search or operation filters: filtering must
  // never turn a historical copy into another assignable company.
  return `NOT EXISTS (
    SELECT 1 FROM business_leads prior
    JOIN result_sets prior_set ON prior_set.result_set_id = prior.result_set_id AND prior_set.tenant_id = prior.tenant_id
    WHERE prior.tenant_id = lead.tenant_id AND prior.tool_id = lead.tool_id
      AND prior.canonical_entity_id = lead.canonical_entity_id AND prior.result_status = 'ready'
      AND prior_set.batch_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM resource_tombstones removed
        WHERE removed.tenant_id = prior.tenant_id AND removed.resource_type = 'import'
          AND removed.resource_id = prior_set.batch_id AND removed.state <> 'completed')
      AND (prior.pool_published_at, prior.lead_id) < (lead.pool_published_at, lead.lead_id)
  )`.replaceAll("lead.", `${alias}.`);
}

