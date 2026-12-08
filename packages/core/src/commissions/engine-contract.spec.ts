import assert from "node:assert/strict";
import test from "node:test";
import {
  CommissionEngineContractError,
  validateCommissionEngineRequestV1,
  validateCommissionEngineResultV1,
  validateCommissionDictionarySnapshotV1,
} from "./engine-contract";

test("commission engine request rejects non-allowlisted sources and malformed file hashes", () => {
  assert.throws(() => validateCommissionEngineRequestV1({
    schemaVersion: 1, requestId: "r1", executionId: "e1", attemptToken: "t1", engineVersion: "v1",
    start: "2026-06-01", end: "2026-09-30", preset: {},
    files: [{ sourceType: "Other", fileName: "a.xlsx", sha256: "bad", contentBase64: "YQ==" }],
  }), CommissionEngineContractError);
});

test("Warta result totals must reconcile to the classified rows exactly to the cent", () => {
  const valid = {
    schema_version: 1, engine_version: "v1", request_id: "r1", execution_id: "e1", attempt_token: "t1",
    start: "2026-06-01", end: "2026-09-30", preset_version: "d1",
    summary: { policies: 1, missing_policies: 0, candidate_policies: 0, matched_policies: 1,
      wrong_rate_rows: 0, wrong_rate_policies: 0, checked_rate_rows: 0, unverified_rate_rows: 2,
      report_records: 2, duplicate_files: 0 },
    issues: [], unresolved: [], details: [], policies: [],
    warta_reconciliation: { invoiced_total: "10.25", pending_total: "0.00", unresolved_count: 1,
      position_count: 2, known_period_count: 1, unknown_period_count: 1, rows: [
        { source_type: "WARTA", warta_counted: true, warta_position_type: "INVOICED", warta_selected_commission: 10.25, warta_period_status: "KNOWN_PERIOD" },
        { source_type: "WARTA", warta_counted: false, warta_position_type: "UNRESOLVED", warta_selected_commission: null, warta_period_status: "UNKNOWN_PERIOD" },
      ] },
    reverse_audit: { crm_policies_all_dates: 1, report_record_status_counts: {}, rows: [], note: "synthetic" },
    warnings: [], assumptions: [],
  };
  assert.equal(validateCommissionEngineResultV1(valid).warta_reconciliation?.unresolved_count, 1);
  assert.throws(() => validateCommissionEngineResultV1({ ...valid,
    warta_reconciliation: { ...valid.warta_reconciliation, invoiced_total: "10.24" } }), CommissionEngineContractError);
  const [invoiced, unresolved] = valid.warta_reconciliation.rows;
  assert.throws(() => validateCommissionEngineResultV1({ ...valid,
    warta_reconciliation: { ...valid.warta_reconciliation, rows: [{ ...invoiced, kind: "DOPASOWANIE_NUMERU" }, unresolved] },
  }), CommissionEngineContractError);
});

test("dictionary publication rejects same-rank overlapping rates", () => {
  const base = { insurer: "PZU", risk: "PZU Auto OC", variant: "NOWY", ofwca: "Ola", priority: 4,
    effective_from: "2026-01-01", effective_to: "2026-02-01", date_basis: "CRM_ISSUE_DATE" };
  const snapshot = { version: "draft", confirmed_formats: [], client_dictionary: { entries: [] }, rules: {
    first: { ...base, rate: 10 }, second: { ...base, rate: 12 },
  } };
  assert.throws(() => validateCommissionDictionarySnapshotV1(snapshot), CommissionEngineContractError);
});

test("published dictionary rules use the insurer and risk of their owning entry", () => {
  const first = { entry_id: "SL-1", variant: "Nowy", owner: "Ola", origin: "client_dictionary", rate: 25 };
  const entries = [
    { id: "SL-1", tu: "GENERALI", risk: "GRUPA OTWARTA", variant: "Nowy" },
    { id: "SL-2", tu: "PZU", risk: "AC", variant: "Nowy" },
  ];
  const snapshot = { version: "published", confirmed_formats: [], client_dictionary: { entries },
    rules: { first, second: { ...first, entry_id: "SL-2", rate: 11 } } };
  assert.equal(validateCommissionDictionarySnapshotV1(snapshot), snapshot);
  entries[1] = { ...entries[0], id: "SL-2" };
  assert.throws(() => validateCommissionDictionarySnapshotV1(snapshot), CommissionEngineContractError);
});

test("commission result enforces unambiguous complete policy counters", () => {
  const valid = {
    schema_version: 1, engine_version: "v1", request_id: "r1", execution_id: "e1", attempt_token: "t1",
    start: "2026-06-01", end: "2026-09-30", preset_version: "d1",
    summary: { policies: 2, missing_policies: 1, candidate_policies: 0, matched_policies: 1,
      wrong_rate_rows: 0, wrong_rate_policies: 0, checked_rate_rows: 1, unverified_rate_rows: 0,
      report_records: 1, duplicate_files: 0 },
    issues: [], unresolved: [], details: [], policies: [],
    reverse_audit: { crm_policies_all_dates: 2, report_record_status_counts: {}, rows: [], note: "synthetic" },
    warnings: [], assumptions: [],
  };
  assert.equal(validateCommissionEngineResultV1(valid).summary.policies, 2);
  assert.throws(() => validateCommissionEngineResultV1({ ...valid,
    summary: { ...valid.summary, asf_unverified_rate_rows: 1 },
  }), CommissionEngineContractError);
  assert.throws(() => validateCommissionEngineResultV1({ ...valid, summary: { ...valid.summary, matched_policies: 0 } }),
    CommissionEngineContractError);
  assert.throws(() => validateCommissionEngineResultV1({ ...valid, reverse_audit: [] }), CommissionEngineContractError);
});
