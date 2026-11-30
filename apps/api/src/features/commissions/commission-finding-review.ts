import type { CommissionEngineResultV1 } from "@goldis/core";

export type CommissionReviewStatus = "open" | "reviewed";
type ResultRow = Readonly<Record<string, unknown>>;
export type CommissionReviewState = {
  findingKey: string;
  status: CommissionReviewStatus;
  revision: string | null;
};

export const reviewKeyPattern = /^review:(issue|unresolved|warta):(?:0|[1-9]\d{0,8})$/;
export const commissionRunIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const reviewDecisions = { open: "review_open", reviewed: "review_reviewed" } as const;

export function commissionReviewFindings(result: CommissionEngineResultV1) {
  const findings: Array<{ findingKey: string; row: ResultRow }> = [];
  result.issues.forEach((row, index) => {
    if (row.kind !== "ZGODNA") findings.push({ findingKey: `review:issue:${index}`, row });
  });
  result.unresolved.forEach((row, index) => {
    if (row.kind === "ZGODNA") return;
    if (row.source_type === "WARTA" && (result.warta_reconciliation || row.kind === "BRAK_WERYFIKACJI_PROCENTU")) return;
    findings.push({ findingKey: `review:unresolved:${index}`, row });
  });
  result.warta_reconciliation?.rows.forEach((row, index) => {
    // Uncertain policy numbers already have one policy-level finding in unresolved.
    if (row.warta_counted === false && row.kind !== "DOPASOWANIE_NUMERU") {
      findings.push({ findingKey: `review:warta:${index}`, row });
    }
  });
  return findings;
}
