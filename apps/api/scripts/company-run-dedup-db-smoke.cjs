const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

module.exports = async function verifyCompanyRunDedup(seed) {
  const m = require("../dist/infrastructure/database/db");
  const { CanonicalRunService, createLeadIdentityKey } = require("../dist/features/runs/canonical-run-service");
  const service = new CanonicalRunService();
  const now = new Date();
  const entity = await m.CanonicalEntity.create({ canonicalEntityId: randomUUID(), tenantId: seed.goldisTenantId,
    nipNormalized: null, regon: "123456785", businessName: "Synthetic Dedup Company", createdAt: now, updatedAt: now });
  const sources = [];
  for (let i = 0; i < 2; i++) {
    const batch = await m.ImportBatch.create({ id: randomUUID(), tenantId: seed.goldisTenantId,
      ownerUserId: seed.goldisActorId, toolId: "oc-policy-verification", fileName: "synthetic-dedup.xlsx",
      sha256: "a".repeat(64), totalRows: 1, invalidRows: 0, createdAt: now });
    const row = await m.SourceRow.create({ id: randomUUID(), batchId: batch.id, rowNumber: 2,
      companyName: entity.businessName, decisionMakerName: null, nipRaw: "", regonRaw: entity.regon,
      regon: entity.regon, effectiveRegon: entity.regon, issues: [], address: "", postalCode: "", city: "" });
    await m.SourceEntityLink.create({ sourceRowId: row.id, tenantId: seed.goldisTenantId,
      canonicalEntityId: entity.canonicalEntityId, matchMethod: "identifier_and_name_exact", linkedAt: now });
    sources.push({ batch, row });
  }
  const key = createLeadIdentityKey(entity.canonicalEntityId, null);
  const start = (source, date = "2026-12-07") => service.createOrGet(source.batch.id, entity.canonicalEntityId,
    key, [source.row], undefined, undefined, { referenceDate: date });
  const concurrent = await Promise.allSettled(sources.map((source) => start(source)));
  assert.equal(concurrent.filter((r) => r.status === "fulfilled").length, 1, "two imports cannot start the same identity concurrently");
  const winner = concurrent.findIndex((r) => r.status === "fulfilled");
  const run = concurrent[winner].value;
  await assert.rejects(m.AutomationRun.create({ ...run.get({ plain: true }), id: randomUUID(),
    batchId: sources[1 - winner].batch.id, sourceRowId: sources[1 - winner].row.id }),
    (error) => error.parent?.constraint === "automation_runs_identity_active_global_uidx",
    "database rejects a competing active task even if the application guard is bypassed");
  assert.equal((await start(sources[winner])).id, run.id, "same active request is idempotent");
  await assert.rejects(start(sources[winner], "2026-12-08"), /inną datą/);
  for (const status of ["completed", "no_matching_policies", "failed"]) {
    await m.AutomationRun.update({ status }, { where: { id: run.id } });
    await assert.rejects(start(sources[winner]), /mają już zadanie/);
    await assert.rejects(start(sources[1 - winner]), /mają już zadanie/);
  }
  assert.equal(await m.AutomationRun.count({ where: { canonicalEntityId: entity.canonicalEntityId } }), 1,
    "repeated completed and failed work cannot silently create another portal task");
  const { RunSubmissionPreviewRepository } = require("../dist/features/submissions/run-submission-preview.repository");
  const signals = await new RunSubmissionPreviewRepository().loadSignals(sources[1 - winner].batch.id,
    seed.goldisTenantId, [sources[1 - winner].row], [], [entity.regon]);
  assert.ok(signals.identityRuns.some((item) => item.id === run.id), "preview sees previously used identities in other imports");
  await m.AutomationRun.update({ status: "cancelled" }, { where: { id: run.id } });
  const replacement = await start(sources[1 - winner]);
  assert.notEqual(replacement.id, run.id, "cancellation does not permanently block later work");
  console.log("COMPANY_RUN_DEDUP_PASS concurrent_imports replay date completed failed no_matching");
};
