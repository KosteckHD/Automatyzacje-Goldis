import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuditService } from "../audit/public";
import { encryptArtifactBytes } from "../results/public";
import { CommissionResolutionModel, CommissionRunModel, CommissionRunSnapshotModel } from "./commissions.model";
import type { CommissionsRepository } from "./commissions.repository";
import { CommissionsService } from "./commissions.service";

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const actor = { tenantId, userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", role: "admin" } as const;
const runId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const otherId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const key = Buffer.alloc(32, 7).toString("base64");
const crypto = {
  APP_ENV: "test",
  ARTIFACT_REQUIRE_ENCRYPTION: "1",
  ARTIFACT_ENCRYPTION_ACTIVE_KEY_VERSION: "1",
  ARTIFACT_ENCRYPTION_KEYS_BASE64: Buffer.from(JSON.stringify({ "1": key }), "utf8").toString("base64"),
};
const warta = {
  source_type: "WARTA", kind: "BRAK_WERYFIKACJI_PROCENTU", warta_counted: true,
  warta_position_type: "INVOICED", warta_selected_commission: 20, warta_period_status: "UNKNOWN_PERIOD",
};
const wartaFinding = { ...warta, warta_counted: false, warta_position_type: "UNRESOLVED" };
const uncertainPolicy = { kind: "DOPASOWANIE_NUMERU" };
const issue = { kind: "BLEDNY_PROCENT", number: "synthetic-1" };
const snapshot = {
  schema_version: 1, engine_version: "test", request_id: "r", execution_id: "e", attempt_token: "t",
  start: "2026-06-01", end: "2026-09-30", preset_version: "test",
  summary: { policies: 2, missing_policies: 0, candidate_policies: 1, matched_policies: 1,
    wrong_rate_rows: 1, wrong_rate_policies: 1, checked_rate_rows: 2, unverified_rate_rows: 2, report_records: 4, duplicate_files: 0 },
  issues: [issue], unresolved: [uncertainPolicy, warta, wartaFinding],
  policies: [], details: [{ kind: "ZGODNA" }],
  warta_reconciliation: { invoiced_total: "20.00", pending_total: "0.00", unresolved_count: 2, position_count: 3,
    known_period_count: 0, unknown_period_count: 3, rows: [warta, wartaFinding, { ...wartaFinding, kind: "DOPASOWANIE_NUMERU" }] },
  reverse_audit: { crm_policies_all_dates: 2, report_record_status_counts: {}, rows: [], note: "synthetic" },
  warnings: [], assumptions: [],
};
type Stored = { findingKey: string; decisionCode: string; resolutionId: string; createdAt: Date };
const hasStatus = (status: number) => (error: { getStatus?: () => number }) => error.getStatus?.() === status;

function setup() {
  for (const [name, value] of Object.entries(crypto)) {
    const previous = process.env[name];
    process.env[name] = value;
    restore.push(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  const run = { runId, tenantId, status: "completed_with_findings" };
  const ciphertext = encryptArtifactBytes(runId, Buffer.from(JSON.stringify(snapshot)), crypto);
  const transaction = { LOCK: { UPDATE: Symbol("update") } };
  const events: Stored[] = [];
  let audits = 0;
  let failAudit = false;
  const repository = {
    transaction: async <T>(fn: (tx: typeof transaction) => Promise<T>) => {
      const size = events.length;
      try { return await fn(transaction); } catch (error) { events.length = size; throw error; }
    },
    findOne: async (model: unknown, options: { where: { tenantId: string; runId: string }; transaction?: unknown; lock?: unknown }) => {
      if (options.where.tenantId !== tenantId || options.where.runId !== runId) return null;
      if (model === CommissionRunModel) {
        if (options.transaction) assert.equal(options.lock, transaction.LOCK.UPDATE);
        return run;
      }
      assert.equal(model, CommissionRunSnapshotModel);
      return { snapshotCiphertext: ciphertext };
    },
    listFindingReviews: async (tenant: string, run: string, tx?: unknown, findingKey?: string) => {
      assert.equal(tenant, tenantId);
      assert.equal(run, runId);
      if (findingKey) assert.equal(tx, transaction);
      const latest = new Map(events.map((entry) => [entry.findingKey, entry]));
      return [...latest.values()].filter((entry) => !findingKey || findingKey === entry.findingKey);
    },
    create: async (model: unknown, entry: Stored, options: { transaction: unknown }) => {
      assert.equal(model, CommissionResolutionModel);
      assert.equal(options.transaction, transaction);
      events.push(entry);
    },
  } as unknown as CommissionsRepository;
  const audit = { record: async (event: { resourceId: string; actorUserId: string }, tx: unknown) => {
    assert.equal(tx, transaction);
    assert.equal(event.resourceId, runId);
    assert.equal(event.actorUserId, actor.userId);
    if (failAudit) throw new Error("audit unavailable");
    audits += 1;
  } } as unknown as AuditService;
  return { service: new CommissionsService(repository, audit), run, events, audits: () => audits,
    failAudit: () => { failAudit = true; } };
}

const restore: Array<() => void> = [];
function resetEnvironment() { for (const reset of restore.splice(0).reverse()) reset(); }

test("return and update the current review for one finding while keeping the original result", async () => {
  const { service, events, audits } = setup();
  try {
    const result = await service.getRun(actor, runId);
    assert.deepEqual(result.reviewFindings.map(({ findingKey, status }) => [findingKey, status]), [
      ["review:issue:0", "open"], ["review:unresolved:0", "open"], ["review:warta:1", "open"],
    ]);
    const finding = "review:issue:0";
    const updated = await service.reviewFinding(actor, runId, finding, { status: "reviewed", expectedRevision: null });
    assert.ok(updated.revision);
    assert.deepEqual(await service.reviewFinding(actor, runId, finding, { status: "reviewed", expectedRevision: null }), updated);
    assert.equal((await service.getRun(actor, runId)).reviewFindings[0].status, "reviewed");
    await assert.rejects(service.reviewFinding(actor, runId, finding, { status: "open", expectedRevision: null }), hasStatus(409));
    const reopened = await service.reviewFinding(actor, runId, finding, { status: "open", expectedRevision: updated.revision });
    assert.equal(reopened.status, "open");
    assert.equal(events.length, 2);
    assert.equal(audits(), 2);
    const fresh = await service.getRun(actor, runId);
    assert.deepEqual(fresh.result, snapshot);
    assert.equal(fresh.reviewFindings[0].revision, reopened.revision);
  } finally { resetEnvironment(); }
});

test("reject unrelated findings, unfinished analyses and invalid status changes, and roll back with the audit", async () => {
  const harness = setup();
  const { service, events, run } = harness;
  const finding = "review:issue:0";
  const input = { status: "reviewed", expectedRevision: null };
  try {
    await assert.rejects(service.reviewFinding({ ...actor, tenantId: otherId }, runId, finding, input), hasStatus(404));
    await assert.rejects(service.reviewFinding(actor, otherId, finding, input), hasStatus(404));
    await assert.rejects(service.reviewFinding(actor, runId, "review:warta:0", input), hasStatus(404));
    await assert.rejects(service.reviewFinding(actor, runId, finding, { ...input, assignee: otherId }), hasStatus(400));
    await assert.rejects(service.addResolution(actor, runId, { findingKey: finding, decisionCode: "review_reviewed" }), hasStatus(400));
    run.status = "running";
    await assert.rejects(service.reviewFinding(actor, runId, finding, input), hasStatus(409));
    run.status = "completed_with_findings";
    harness.failAudit();
    await assert.rejects(service.reviewFinding(actor, runId, finding, input), /audit unavailable/);
    assert.equal(events.length, 0);
  } finally { resetEnvironment(); }
});
