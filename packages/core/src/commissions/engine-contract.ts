export const COMMISSION_ENGINE_SCHEMA_VERSION = 1 as const;
export const COMMISSION_TOOL_ID = "commission-comparison" as const;

export type CommissionSourceTypeV1 = "CRM" | "ASF" | "WARTA";

export type CommissionInputFileV1 = Readonly<{
  sourceType: CommissionSourceTypeV1;
  fileName: string;
  sha256: string;
  contentBase64: string;
}>;

export type CommissionEngineRequestV1 = Readonly<{
  schemaVersion: typeof COMMISSION_ENGINE_SCHEMA_VERSION;
  requestId: string;
  executionId: string;
  attemptToken: string;
  engineVersion: string;
  start: string;
  end: string;
  preset: Readonly<Record<string, unknown>>;
  files: readonly CommissionInputFileV1[];
}>;

export type CommissionDictionaryImportRequestV1 = Readonly<{
  schemaVersion: typeof COMMISSION_ENGINE_SCHEMA_VERSION;
  requestId: string;
  executionId: string;
  attemptToken: string;
  version: string;
  fileName: string;
  sha256: string;
  contentBase64: string;
  previousPreset?: Readonly<Record<string, unknown>>;
}>;

export type CommissionEngineSummaryV1 = Readonly<{
  policies: number;
  missing_policies: number;
  candidate_policies: number;
  matched_policies: number;
  wrong_rate_rows: number;
  wrong_rate_policies: number;
  checked_rate_rows: number;
  unverified_rate_rows: number;
  asf_unverified_rate_rows?: number;
  report_records: number;
  duplicate_files: number;
  warta_invoiced_confirmed_total?: string;
  warta_pending_confirmed_total?: string;
  warta_unresolved_rows?: number;
  warta_position_count?: number;
}>;

export type CommissionEngineResultV1 = Readonly<{
  schema_version: typeof COMMISSION_ENGINE_SCHEMA_VERSION;
  engine_version: string;
  request_id: string;
  execution_id: string;
  attempt_token: string;
  start: string;
  end: string;
  summary: CommissionEngineSummaryV1;
  preset_version: string;
  issues: readonly Readonly<Record<string, unknown>>[];
  unresolved: readonly Readonly<Record<string, unknown>>[];
  details: readonly Readonly<Record<string, unknown>>[];
  policies: readonly Readonly<Record<string, unknown>>[];
  warta_reconciliation?: Readonly<{
    invoiced_total: string;
    pending_total: string;
    unresolved_count: number;
    position_count: number;
    known_period_count: number;
    unknown_period_count: number;
    rows: readonly Readonly<Record<string, unknown>>[];
  }>;
  reverse_audit: Readonly<{
    crm_policies_all_dates: number;
    report_record_status_counts: Readonly<Record<string, number>>;
    rows: readonly Readonly<Record<string, unknown>>[];
    note: string;
  }>;
  warnings: readonly string[];
  assumptions: readonly string[];
  [key: string]: unknown;
}>;

export class CommissionEngineContractError extends Error {
  constructor(readonly code: "INVALID_ENGINE_REQUEST" | "INVALID_ENGINE_RESULT" | "INVALID_DICTIONARY_SNAPSHOT") {
    super(code);
    this.name = "CommissionEngineContractError";
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function nonEmpty(value: unknown, max = 160): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

export function validateCommissionEngineRequestV1(value: unknown): CommissionEngineRequestV1 {
  if (!record(value) || value.schemaVersion !== COMMISSION_ENGINE_SCHEMA_VERSION ||
      !nonEmpty(value.requestId, 80) || !nonEmpty(value.executionId, 80) || !nonEmpty(value.attemptToken, 80) ||
      !nonEmpty(value.engineVersion, 80) || !/^\d{4}-\d{2}-\d{2}$/.test(String(value.start)) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(String(value.end)) || !record(value.preset) || !Array.isArray(value.files) ||
      value.files.length < 1 || value.files.length > 40) throw new CommissionEngineContractError("INVALID_ENGINE_REQUEST");
  for (const file of value.files) {
    if (!record(file) || !["CRM", "ASF", "WARTA"].includes(String(file.sourceType)) ||
        !nonEmpty(file.fileName, 255) || !/^[a-f0-9]{64}$/i.test(String(file.sha256)) ||
        !nonEmpty(file.contentBase64, 25 * 1024 * 1024)) throw new CommissionEngineContractError("INVALID_ENGINE_REQUEST");
  }
  return value as unknown as CommissionEngineRequestV1;
}

export function validateCommissionEngineResultV1(value: unknown): CommissionEngineResultV1 {
  if (!record(value) || value.schema_version !== COMMISSION_ENGINE_SCHEMA_VERSION ||
      !nonEmpty(value.engine_version, 80) || !nonEmpty(value.request_id, 80) ||
      !nonEmpty(value.execution_id, 80) || !nonEmpty(value.attempt_token, 80) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(String(value.start)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(value.end)) ||
      !nonEmpty(value.preset_version, 80) || !record(value.summary) || !Array.isArray(value.issues) ||
      !Array.isArray(value.unresolved) || !Array.isArray(value.details) || !Array.isArray(value.policies) ||
      !record(value.reverse_audit) || !Array.isArray(value.reverse_audit.rows) ||
      !Number.isSafeInteger(value.reverse_audit.crm_policies_all_dates) ||
      !record(value.reverse_audit.report_record_status_counts) || typeof value.reverse_audit.note !== "string" ||
      !Array.isArray(value.warnings) || value.warnings.some((item) => typeof item !== "string") ||
      !Array.isArray(value.assumptions) || value.assumptions.some((item) => typeof item !== "string")) throw new CommissionEngineContractError("INVALID_ENGINE_RESULT");
  if ([...value.issues, ...value.unresolved, ...value.details, ...value.policies, ...value.reverse_audit.rows].some((item) => !record(item)))
    throw new CommissionEngineContractError("INVALID_ENGINE_RESULT");
  const summary = value.summary as Record<string, unknown>;
  const counters = ["policies", "missing_policies", "candidate_policies", "matched_policies", "wrong_rate_rows",
    "wrong_rate_policies", "checked_rate_rows", "unverified_rate_rows", "report_records", "duplicate_files"];
  if (counters.some((key) => !Number.isSafeInteger(summary[key]) || Number(summary[key]) < 0))
    throw new CommissionEngineContractError("INVALID_ENGINE_RESULT");
  if (summary.asf_unverified_rate_rows !== undefined &&
      (!Number.isSafeInteger(summary.asf_unverified_rate_rows) || Number(summary.asf_unverified_rate_rows) < 0 ||
        Number(summary.asf_unverified_rate_rows) > Number(summary.unverified_rate_rows)))
    throw new CommissionEngineContractError("INVALID_ENGINE_RESULT");
  if (Number(value.summary.policies) !== Number(value.summary.missing_policies) +
      Number(value.summary.candidate_policies) + Number(value.summary.matched_policies))
    throw new CommissionEngineContractError("INVALID_ENGINE_RESULT");
  if (value.warta_reconciliation !== undefined) {
    const warta = value.warta_reconciliation;
    const amountCents = (amount: unknown): bigint | null => {
      if (typeof amount !== "number" && typeof amount !== "string") return null;
      const text = String(amount);
      const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
      if (!match) return null;
      const whole = BigInt(match[2]);
      const fraction = BigInt((match[3] ?? "").padEnd(2, "0"));
      const cents = whole * 100n + fraction;
      return match[1] ? -cents : cents;
    };
    if (!record(warta) || !Array.isArray(warta.rows) ||
        typeof warta.invoiced_total !== "string" || amountCents(warta.invoiced_total) === null ||
        typeof warta.pending_total !== "string" || amountCents(warta.pending_total) === null ||
        ["unresolved_count", "position_count", "known_period_count", "unknown_period_count"].some((key) => !Number.isSafeInteger(warta[key]) || Number(warta[key]) < 0) ||
        warta.position_count !== warta.rows.length || Number(warta.known_period_count) + Number(warta.unknown_period_count) !== Number(warta.position_count) ||
        warta.rows.some((row) => !record(row) || row.source_type !== "WARTA" || typeof row.warta_counted !== "boolean" ||
          !["KNOWN_PERIOD", "UNKNOWN_PERIOD"].includes(String(row.warta_period_status))))
      throw new CommissionEngineContractError("INVALID_ENGINE_RESULT");
    const knownRows = warta.rows.filter((row) => record(row) && row.warta_period_status === "KNOWN_PERIOD").length;
    if (knownRows !== Number(warta.known_period_count) || warta.rows.length - knownRows !== Number(warta.unknown_period_count))
      throw new CommissionEngineContractError("INVALID_ENGINE_RESULT");
    let invoiced = 0n, pending = 0n, unresolved = 0;
    for (const rowValue of warta.rows) {
      const row = rowValue as Record<string, unknown>;
      if (!row.warta_counted) { unresolved += 1; continue; }
      if (row.kind === "DOPASOWANIE_NUMERU") throw new CommissionEngineContractError("INVALID_ENGINE_RESULT");
      const cents = amountCents(row.warta_selected_commission);
      if (cents === null) throw new CommissionEngineContractError("INVALID_ENGINE_RESULT");
      if (["INVOICED", "CORRECTION_INVOICED"].includes(String(row.warta_position_type))) invoiced += cents;
      else if (["PENDING", "CORRECTION_PENDING"].includes(String(row.warta_position_type))) pending += cents;
      else if (row.warta_position_type !== "ZERO") throw new CommissionEngineContractError("INVALID_ENGINE_RESULT");
    }
    if (invoiced !== amountCents(warta.invoiced_total) || pending !== amountCents(warta.pending_total) || unresolved !== warta.unresolved_count)
      throw new CommissionEngineContractError("INVALID_ENGINE_RESULT");
    if (summary.warta_invoiced_confirmed_total !== undefined && summary.warta_invoiced_confirmed_total !== warta.invoiced_total ||
        summary.warta_pending_confirmed_total !== undefined && summary.warta_pending_confirmed_total !== warta.pending_total ||
        summary.warta_unresolved_rows !== undefined && summary.warta_unresolved_rows !== warta.unresolved_count ||
        summary.warta_position_count !== undefined && summary.warta_position_count !== warta.position_count)
      throw new CommissionEngineContractError("INVALID_ENGINE_RESULT");
  }
  return value as unknown as CommissionEngineResultV1;
}

export function validateCommissionDictionarySnapshotV1(value: unknown): Readonly<Record<string, unknown>> {
  if (!record(value) || !nonEmpty(value.version, 80) || !record(value.client_dictionary) ||
      !Array.isArray(value.client_dictionary.entries) || !record(value.rules) ||
      !Array.isArray(value.confirmed_formats)) throw new CommissionEngineContractError("INVALID_DICTIONARY_SNAPSHOT");
  const dateValue = (candidate: unknown): candidate is string => {
    if (typeof candidate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return false;
    const parsed = new Date(`${candidate}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate;
  };
  const rules = value.rules as Record<string, unknown>;
  const entries = new Map<string, Record<string, unknown>>();
  for (const entry of value.client_dictionary.entries) {
    if (record(entry) && typeof entry.id === "string") entries.set(entry.id, entry);
  }
  const selectors = ["insurer", "profile", "risk_code", "risk", "variant", "ofwca"] as const;
  const prepared: Array<{ id: string; rule: Record<string, unknown>; selector: Record<string, string>; specificity: number; priority: number; from: string | null; to: string | null }> = [];
  for (const [id, item] of Object.entries(rules)) {
    if (!record(item)) throw new CommissionEngineContractError("INVALID_DICTIONARY_SNAPSHOT");
    const rule = item;
    if (rule.rate !== undefined && (typeof rule.rate !== "number" || !Number.isFinite(rule.rate) || rule.rate < 0 || rule.rate > 100))
      throw new CommissionEngineContractError("INVALID_DICTIONARY_SNAPSHOT");
    const from = rule.effective_from ?? null;
    const to = rule.effective_to ?? null;
    if (from !== null && !dateValue(from) || to !== null && !dateValue(to) || typeof from === "string" && typeof to === "string" && from > to)
      throw new CommissionEngineContractError("INVALID_DICTIONARY_SNAPSHOT");
    const basis = rule.date_basis;
    if (basis !== undefined && basis !== "CRM_ISSUE_DATE" && basis !== "REPORT_CONTRACT_DATE")
      throw new CommissionEngineContractError("INVALID_DICTIONARY_SNAPSHOT");
    if ((from !== null || to !== null) && basis !== "CRM_ISSUE_DATE" && basis !== "REPORT_CONTRACT_DATE")
      throw new CommissionEngineContractError("INVALID_DICTIONARY_SNAPSHOT");
    if (rule.confidence !== undefined && !["CONFIRMED", "TRIAL", "LEGACY", "UNVERIFIED"].includes(String(rule.confidence)))
      throw new CommissionEngineContractError("INVALID_DICTIONARY_SNAPSHOT");
    if (rule.validity_status !== undefined && rule.validity_status !== ((from !== null || to !== null) ? "KNOWN" : "UNKNOWN"))
      throw new CommissionEngineContractError("INVALID_DICTIONARY_SNAPSHOT");
    const priority = rule.priority ?? 0;
    if (!Number.isSafeInteger(priority) || Number(priority) < -10000 || Number(priority) > 10000)
      throw new CommissionEngineContractError("INVALID_DICTIONARY_SNAPSHOT");
    const entry = typeof rule.entry_id === "string" ? entries.get(rule.entry_id) : undefined;
    const scope = entry && rule.origin === "client_dictionary"
      ? { insurer: entry.tu, risk: entry.risk, variant: entry.variant, ofwca: rule.owner, ...rule }
      : rule;
    const selector: Record<string, string> = {};
    for (const field of selectors) {
      const raw = scope[field];
      if (raw !== undefined && raw !== null && typeof raw !== "string")
        throw new CommissionEngineContractError("INVALID_DICTIONARY_SNAPSHOT");
      if (typeof raw === "string" && raw.trim() && !(field === "variant" && ["NIE WSKAZANO", "*", "ALL"].includes(raw.trim().toUpperCase())))
        selector[field] = raw.trim().toUpperCase();
    }
    if (Object.keys(selector).length) {
      if (rule.rate === undefined) throw new CommissionEngineContractError("INVALID_DICTIONARY_SNAPSHOT");
      prepared.push({ id, rule, selector, specificity: Object.keys(selector).length, priority: Number(priority), from: from as string | null, to: to as string | null });
    }
  }
  for (let i = 0; i < prepared.length; i += 1) {
    const left = prepared[i];
    for (const right of prepared.slice(i + 1)) {
      if (left.specificity !== right.specificity || left.priority !== right.priority) continue;
      if (Object.entries(left.selector).some(([key, expected]) => right.selector[key] !== undefined && right.selector[key] !== expected)) continue;
      if (left.to && right.from && left.to < right.from || right.to && left.from && right.to < left.from) continue;
      if (Number(left.rule.rate) !== Number(right.rule.rate)) throw new CommissionEngineContractError("INVALID_DICTIONARY_SNAPSHOT");
    }
  }
  return value;
}
