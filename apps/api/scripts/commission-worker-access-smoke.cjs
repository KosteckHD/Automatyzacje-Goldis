"use strict";

const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const { Client } = require("pg");

const { sequelize } = require("../dist/infrastructure/database/db");
const { claimRunExecution, commitRunResult, commissionExecutionAccessAllowed } = require("../dist/commission-worker");

async function main() {
  if (!process.env.MIGRATOR_DATABASE_URL) throw new Error("COMMISSION_ACCESS_SMOKE_MIGRATOR_URL_REQUIRED");
  const identity = await sequelize.query("SELECT current_user AS role");
  assert.equal(identity[0][0]?.role, "goldis_commission", "smoke must run through the isolated commission role");

  const migrator = new Client({ connectionString: process.env.MIGRATOR_DATABASE_URL, connectionTimeoutMillis: 3_000 });
  const revoker = new Client({ connectionString: process.env.MIGRATOR_DATABASE_URL, connectionTimeoutMillis: 3_000 });
  let tenantId;

  const fixtures = [
    { id: randomUUID(), role: "admin", membership: "active", user: "active", grant: null },
    { id: randomUUID(), role: "operator", membership: "active", user: "active", grant: true },
    { id: randomUUID(), role: "operator", membership: "active", user: "active", grant: null },
    { id: randomUUID(), role: "auditor", membership: "active", user: "active", grant: true },
    { id: randomUUID(), role: "operator", membership: "disabled", user: "active", grant: true },
    { id: randomUUID(), role: "operator", membership: "active", user: "disabled", grant: true },
  ];
  let originalToolStatus;
  try {
    await migrator.connect();
    await revoker.connect();
    const tenantRows = await migrator.query("SELECT tenant_id FROM tenants WHERE slug='goldis'");
    tenantId = tenantRows.rows[0]?.tenant_id;
    if (!tenantId) throw new Error("COMMISSION_ACCESS_SMOKE_TENANT_MISSING");
    const toolRows = await migrator.query("SELECT status FROM tools WHERE tool_id='commission-comparison'");
    originalToolStatus = toolRows.rows[0]?.status;
    if (!originalToolStatus) throw new Error("COMMISSION_ACCESS_SMOKE_TOOL_MISSING");

    await migrator.query("BEGIN");
    for (const fixture of fixtures) {
      const now = new Date();
      await migrator.query(
        `INSERT INTO users (user_id, username, username_normalized, password_hash, status, created_at, updated_at)
         VALUES ($1,$2,$2,'synthetic-not-a-login-password-hash',$3,$4,$4)`,
        [fixture.id, `commission-access-${fixture.id}`, fixture.user, now],
      );
      await migrator.query(
        `INSERT INTO tenant_memberships (tenant_id,user_id,role,status,created_at,updated_at)
         VALUES ($1,$2,$3,$4,$5,$5)`,
        [tenantId, fixture.id, fixture.role, fixture.membership, now],
      );
      if (fixture.grant !== null) {
        await migrator.query(
          `INSERT INTO tool_grants
             (tenant_id,tool_id,user_id,can_discover,can_execute,can_view_results,can_download_results,granted_by,created_at,updated_at,version)
           VALUES ($1,'commission-comparison',$2,true,$3,true,true,NULL,$4,$4,1)`,
          [tenantId, fixture.id, fixture.grant, now],
        );
      }
    }
    await migrator.query("COMMIT");

    const allowed = async (userId) => sequelize.transaction((transaction) =>
      commissionExecutionAccessAllowed(transaction, tenantId, userId));
    assert.equal(await allowed(fixtures[0].id), true, "active tenant admin can execute without an explicit grant");
    assert.equal(await allowed(fixtures[1].id), true, "active operator with execute grant can execute");
    assert.equal(await allowed(fixtures[2].id), false, "operator without execute grant is denied");
    assert.equal(await allowed(fixtures[3].id), false, "legacy grants do not enable auditors");
    assert.equal(await allowed(fixtures[4].id), false, "disabled membership is denied");
    assert.equal(await allowed(fixtures[5].id), false, "disabled account is denied");

    await migrator.query("UPDATE tools SET status='maintenance' WHERE tool_id='commission-comparison'");
    assert.equal(await allowed(fixtures[0].id), false, "admin is denied when the tool is unavailable");
    await migrator.query("UPDATE tools SET status=$1 WHERE tool_id='commission-comparison'", [originalToolStatus]);

    const heldGrantCheck = await sequelize.transaction();
    assert.equal(await commissionExecutionAccessAllowed(heldGrantCheck, tenantId, fixtures[1].id), true);
    await expectRowUpdateToWait(
      revoker,
      `UPDATE tool_grants SET can_execute=false
        WHERE tenant_id=$1 AND tool_id='commission-comparison' AND user_id=$2`,
      [tenantId, fixtures[1].id],
      "a concurrent grant revoke must wait for the authorization snapshot",
    );
    await heldGrantCheck.commit();
    await revoker.query(
      `UPDATE tool_grants SET can_execute=false
        WHERE tenant_id=$1 AND tool_id='commission-comparison' AND user_id=$2`,
      [tenantId, fixtures[1].id],
    );
    assert.equal(await allowed(fixtures[1].id), false, "revoked execute grant is denied on the next check");

    const heldMembershipCheck = await sequelize.transaction();
    assert.equal(await commissionExecutionAccessAllowed(heldMembershipCheck, tenantId, fixtures[1].id), false);
    await expectRowUpdateToWait(
      revoker,
      "UPDATE tenant_memberships SET role='auditor' WHERE tenant_id=$1 AND user_id=$2",
      [tenantId, fixtures[1].id],
      "a concurrent role downgrade must wait for the authorization snapshot",
    );
    await heldMembershipCheck.commit();
    await revoker.query("UPDATE tenant_memberships SET role='auditor' WHERE tenant_id=$1 AND user_id=$2", [tenantId, fixtures[1].id]);
    assert.equal(await allowed(fixtures[1].id), false, "downgraded role is denied on the next check");

    await migrator.query("UPDATE tenant_memberships SET role='operator' WHERE tenant_id=$1 AND user_id=$2", [tenantId, fixtures[1].id]);
    await migrator.query(
      `UPDATE tool_grants SET can_execute=true
        WHERE tenant_id=$1 AND tool_id='commission-comparison' AND user_id=$2`,
      [tenantId, fixtures[1].id],
    );
    const dictionaryVersionId = randomUUID();
    const versionRows = await migrator.query(
      "SELECT COALESCE(MAX(version_number),0)+1 AS next FROM commission_dictionary_versions WHERE tenant_id=$1",
      [tenantId],
    );
    const dictionaryCiphertext = Buffer.from("synthetic-commission-auth-smoke-dictionary");
    await migrator.query(
      `INSERT INTO commission_dictionary_versions
         (dictionary_version_id,tenant_id,version_number,status,is_active,revision,snapshot_ciphertext,snapshot_sha256,
          entry_count,created_by,created_at)
       VALUES ($1,$2,$3,'draft',false,1,$4,$5,0,$6,now())`,
      [dictionaryVersionId, tenantId, Number(versionRows.rows[0].next), dictionaryCiphertext,
        createHash("sha256").update(dictionaryCiphertext).digest("hex"), fixtures[1].id],
    );

    const addRun = async (ownerUserId, status = "queued", activeAttemptToken = null, attemptCount = 0) => {
      const runId = randomUUID();
      const dispatchId = randomUUID();
      const leaseUntil = status === "running" ? new Date(Date.now() + 60_000) : null;
      await migrator.query(
        `INSERT INTO commission_runs
           (run_id,tenant_id,owner_user_id,start_date,end_date,status,progress_stage,dictionary_version_id,
            engine_version,request_hash,idempotency_key,counters,active_attempt_token,error_code,created_at,
            execution_attempt_count,execution_lease_until)
         VALUES ($1,$2,$3,'2026-01-01','2026-01-31',$4,$5,$6,'synthetic-auth-smoke',repeat('a',64),$7,
            '{}'::jsonb,$8,NULL,now(),$9,$10)`,
        [runId, tenantId, ownerUserId, status, status === "running" ? "reading_files" : "queued",
          dictionaryVersionId, `commission-auth-smoke-${runId}`, activeAttemptToken, attemptCount, leaseUntil],
      );
      await migrator.query(
        `INSERT INTO commission_dispatches
           (dispatch_id,tenant_id,run_id,status,attempt_count,next_attempt_at,created_at,updated_at)
         VALUES ($1,$2,$3,'published',1,now(),now(),now())`,
        [dispatchId, tenantId, runId],
      );
      return { runId, dispatchId };
    };

    const deniedClaim = await addRun(fixtures[2].id);
    assert.equal(await claimRunExecution(deniedClaim.dispatchId), null, "a queued run is not claimed after execute rights are absent");
    const deniedClaimState = await migrator.query(
      `SELECT run.status,run.error_code,dispatch.status AS dispatch_status
         FROM commission_runs run JOIN commission_dispatches dispatch USING (tenant_id,run_id)
        WHERE run.run_id=$1`,
      [deniedClaim.runId],
    );
    assert.equal(deniedClaimState.rows[0]?.status, "failed");
    assert.equal(deniedClaimState.rows[0]?.error_code, "COMMISSION_EXECUTION_ACCESS_REVOKED");
    assert.equal(deniedClaimState.rows[0]?.dispatch_status, "failed");

    const publication = await addRun(fixtures[1].id);
    const publicationClaim = await claimRunExecution(publication.dispatchId);
    assert.ok(publicationClaim, "an operator with a current execute grant can claim a run");
    await migrator.query(
      `UPDATE tool_grants SET can_execute=false
        WHERE tenant_id=$1 AND tool_id='commission-comparison' AND user_id=$2`,
      [tenantId, fixtures[1].id],
    );
    const publicationResult = await commitRunResult(
      publicationClaim,
      publication.dispatchId,
      publicationClaim.active_attempt_token,
      Buffer.from("synthetic-encrypted-result"),
      Buffer.from("synthetic-result"),
      { report_records: 1 },
    );
    assert.equal(publicationResult, "access_revoked", "publication rechecks the current grant in its commit transaction");
    const publicationState = await migrator.query(
      `SELECT run.status,run.error_code,dispatch.status AS dispatch_status,
              (SELECT count(*)::int FROM commission_run_snapshots snapshot WHERE snapshot.run_id=run.run_id) AS snapshot_count
         FROM commission_runs run JOIN commission_dispatches dispatch USING (tenant_id,run_id)
        WHERE run.run_id=$1`,
      [publication.runId],
    );
    assert.equal(publicationState.rows[0]?.status, "failed");
    assert.equal(publicationState.rows[0]?.error_code, "COMMISSION_EXECUTION_ACCESS_REVOKED");
    assert.equal(publicationState.rows[0]?.dispatch_status, "failed");
    assert.equal(Number(publicationState.rows[0]?.snapshot_count), 0, "revoked execution publishes no result snapshot");

    console.log("COMMISSION_WORKER_ACCESS_SMOKE_PASS admin=true grant=true claim-denied=true publication-denied=true auditor=true disabled=true revoke-race=serialized");
  } finally {
    await migrator.query("UPDATE tools SET status=$1 WHERE tool_id='commission-comparison'", [originalToolStatus]).catch(() => undefined);
    const ids = fixtures.map(({ id }) => id);
    if (tenantId) {
      await migrator.query("DELETE FROM tool_grants WHERE tenant_id=$1 AND user_id=ANY($2::uuid[])", [tenantId, ids]).catch(() => undefined);
      await migrator.query("DELETE FROM tenant_memberships WHERE tenant_id=$1 AND user_id=ANY($2::uuid[])", [tenantId, ids]).catch(() => undefined);
    }
    await migrator.query("DELETE FROM users WHERE user_id=ANY($1::uuid[])", [ids]).catch(() => undefined);
    await migrator.end().catch(() => undefined);
    await revoker.end().catch(() => undefined);
    await sequelize.close().catch(() => undefined);
  }
}

async function expectRowUpdateToWait(client, sql, parameters, message) {
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout='250ms'");
    await assert.rejects(client.query(sql, parameters), (error) => error.code === "55P03", message);
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
  }
}

main().catch((error) => {
  console.error("COMMISSION_WORKER_ACCESS_SMOKE_FAIL", error instanceof Error ? error.message : "UNKNOWN");
  process.exitCode = 1;
});
