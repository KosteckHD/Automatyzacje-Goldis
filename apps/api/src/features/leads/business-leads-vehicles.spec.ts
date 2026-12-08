import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { buildBasicVehicleWorkbook } from "./basic-vehicle-workbook";
import { AutomationRun, LeadResultSnapshot, OcPolicyRecord, SourceRow, sequelize } from "../../infrastructure/database/db";
import { BusinessLeadService, selectVehicleRegistrations } from "./business-leads.service";

test("basic workbook preserves its external reference and writes registration as literal text", async () => {
  const bytes = await buildBasicVehicleWorkbook(["001ABC", "=1+1", "C&<D", "X4", "X5", "X6"]);
  const archive = await JSZip.loadAsync(bytes);
  assert.ok(archive.file("xl/externalLinks/externalLink1.xml"));
  const workbookXml = await archive.file("xl/workbook.xml")!.async("string");
  assert.match(workbookXml, /W_adres.*?\[1\]Robocze/);
  assert.match(workbookXml, /W_typ.*?\[1\]Robocze/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  const sheet = workbook.getWorksheet("Wzór wykazu")!;
  assert.equal(sheet.getCell("A4").value, "001ABC");
  assert.equal(sheet.getCell("A5").value, "=1+1");
  assert.equal(sheet.getCell("A6").value, "C&<D");
  assert.equal(sheet.getCell("A9").value, "X6");
});

test("vehicle export keeps unique registrations and reports missing entries", () => {
  assert.deepEqual(selectVehicleRegistrations([
    { sourceOrdinal: 1, registration: " 001abc " },
    { sourceOrdinal: 2, registration: "001 ABC" },
    { sourceOrdinal: 3, registration: null },
    { sourceOrdinal: 4, registration: " brak " },
    { sourceOrdinal: 5, registration: "WA1234" },
  ]), { registrations: ["001abc", "WA1234"], skipped: [3, 4], duplicates: 1 });
});

const actor = {
  tenantId: "11111111-1111-4111-8111-111111111111",
  userId: "22222222-2222-4222-8222-222222222222",
  role: "operator",
};
const leadId = "33333333-3333-4333-8333-333333333333";
const runId = "44444444-4444-4444-8444-444444444444";
const referenceDate = "2026-10-11";
const policies = [
  { sourceOrdinal: 1, vehicleRegistration: "TEST-1", coverageFrom: "2025-10-11", coverageTo: "2026-10-10" },
  { sourceOrdinal: 2, vehicleRegistration: "TEST-2", coverageFrom: "2025-10-12", coverageTo: "2026-10-11" },
  { sourceOrdinal: 3, vehicleRegistration: "TEST-3", coverageFrom: "2026-10-12", coverageTo: "2027-10-11" },
];

for (const fromSavedSnapshot of [true, false]) {
  test(`vehicle details apply the run date filter to ${fromSavedSnapshot ? "saved" : "live"} policies`, async (t) => {
    if (process.env.DATABASE_URL === undefined) {
      process.env.DATABASE_URL = "postgres://goldis:unused@127.0.0.1:1/goldis";
      t.after(() => { delete process.env.DATABASE_URL; });
    }
    const leads = new BusinessLeadService();
    t.mock.method(leads, "get", async () => ({
      runs: [runId],
      referenceDate: "2026-10-12",
      sourceImportDeleted: fromSavedSnapshot,
    }));
    t.mock.method(LeadResultSnapshot, "findOne", async () => fromSavedSnapshot ? { referenceDate, policies } : null);
    t.mock.method(AutomationRun, "findByPk", async () => ({ referenceDate }));
    t.mock.method(OcPolicyRecord, "findAll", async () => policies);

    const result = await leads.vehicleDetails(actor, leadId, runId);

    assert.equal(result.referenceDate, referenceDate);
    assert.equal(result.policyCount, 2);
    assert.deepEqual(result.items.map(({ sourceOrdinal, registration }) => [sourceOrdinal, registration]), [
      [2, "TEST-2"], [3, "TEST-3"],
    ]);
  });
}

test("company detail includes completed runs without a saved snapshot", async (t) => {
  if (process.env.DATABASE_URL === undefined) {
    process.env.DATABASE_URL = "postgres://goldis:unused@127.0.0.1:1/goldis";
    t.after(() => { delete process.env.DATABASE_URL; });
  }
  const leads = new BusinessLeadService();
  t.mock.method(leads as any, "requireReadAccess", async () => {});
  const originalQuery = sequelize.query;
  t.after(() => { sequelize.query = originalQuery; });
  sequelize.query = (async (sql: string) => sql.includes("resource_tombstones") && !sql.includes("business_leads lead")
    ? [{ exists: false }]
    : [{ leadId, tenantId: actor.tenantId, batchId: "55555555-5555-4555-8555-555555555555", sourceImportDeleted: false,
        assignedToUserId: actor.userId, createdAt: "2026-10-11T00:00:00Z", referenceDate, companyName: "Firma",
        runIds: [runId], savedSnapshots: [], contactStatus: "not_contacted" }]) as typeof sequelize.query;
  t.mock.method(SourceRow, "findAll", async () => []);
  t.mock.method(AutomationRun, "findAll", async () => [{ id: runId, referenceDate }]);

  const result = await leads.get(actor, leadId);
  assert.deepEqual(result.vehicleResults, [{ runId, referenceDate }]);
});
