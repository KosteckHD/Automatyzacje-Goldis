"use client";

import { useMemo, useState } from "react";
import styles from "./workspace.module.css";

type Row = Record<string, unknown>;
const money = new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN" });
const str = (value: unknown) => typeof value === "string" ? value : "";
const positionLabel = (value: unknown) => ({ INVOICED: "Zafakturowana", PENDING: "Do zafakturowania", ZERO: "Kwota zerowa", UNRESOLVED: "Do wyjaśnienia", CORRECTION_INVOICED: "Korekta zafakturowana", CORRECTION_PENDING: "Korekta do zafakturowania", WYBRANA: "Kwota wybrana", DWIE_KWOTY: "Dwie kwoty do wyjaśnienia", NIEPRAWIDLOWA_KWOTA: "Nieprawidłowa kwota", BRAK_KOLUMN: "Brak kolumn prowizji" } as Record<string, string>)[str(value)] || "Do sprawdzenia";
const identityLabel = (value: unknown) => ({ NO_ID: "brak identyfikatora", DUPLICATE_COLLAPSED: "scalono identyczne pozycje", IDENTIFIER_CONFLICT: "sprzeczne dane identyfikatora", POSSIBLE_STATUS_TRANSITION: "możliwa zmiana statusu" } as Record<string, string>)[str(value)] || "brak dodatkowych informacji";
function cents(value: unknown): number | null {
  const amount = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(amount) || Math.abs(amount) > 1e10) return null;
  const scaled = amount * 100;
  return Math.abs(scaled - Math.round(scaled)) < 0.00001 ? Math.round(scaled) : null;
}
function counted(row: Row) {
  if (typeof row.warta_counted === "boolean") return row.warta_counted;
  const amount = cents(row.warta_selected_commission);
  return str(row.warta_commission_status) === "ZERO" && amount === 0 || str(row.warta_commission_status) === "WYBRANA" && amount !== null && amount >= 0;
}
function positionType(row: Row) {
  if (str(row.warta_position_type)) return str(row.warta_position_type);
  if (str(row.warta_commission_status) === "ZERO") return "ZERO";
  return cents(row.warta_invoiced) !== null && cents(row.warta_invoiced) !== 0 ? "INVOICED" : "PENDING";
}
function source(row: Row) {
  return [row.file, row.sheet, row.row].filter((value) => value !== null && value !== undefined && value !== "").join(" · ");
}

export default function WartaPremiumComparison({ policies, findings, person, legacy, transitionChecked }: {
  policies: Row[]; findings: Row[]; person: string; legacy: boolean; transitionChecked: boolean;
}) {
  const [page, setPage] = useState(0);
  const [period, setPeriod] = useState("ALL");
  const checkedRows = useMemo(() => findings.map((row) => {
    const type = positionType(row);
    const amount = cents(row.warta_selected_commission);
    const possibleTransition = amount !== null && ["INVOICED", "PENDING"].includes(type) && findings.some((other) =>
      other !== row && str(other.policy_id) === str(row.policy_id) && str(other.agent) === str(row.agent) &&
      cents(other.warta_selected_commission) === amount && str(other.file) !== str(row.file) &&
      ["INVOICED", "PENDING"].includes(positionType(other)) && positionType(other) !== type &&
      (!str(row.warta_transaction_id) || !str(other.warta_transaction_id) || str(row.warta_transaction_id) === str(other.warta_transaction_id)));
    return possibleTransition ? { ...row, warta_counted: false, warta_unresolved_reason: "Możliwa zmiana statusu tej samej prowizji między raportami; wymaga wyjaśnienia." } : row;
  }), [findings]);
  const rechecked = checkedRows.some((row, index) => row !== findings[index]);
  const personRows = useMemo(() => checkedRows.filter((row) => person === "Wszyscy" || str(row.agent) === person), [checkedRows, person]);
  const filtered = useMemo(() => {
    if (period === "UNKNOWN") return personRows.filter((row) => str(row.warta_period_status) !== "KNOWN_PERIOD" || !str(row.warta_period));
    if (period === "ALL") return personRows;
    return personRows.filter((row) => str(row.warta_period) === period && str(row.warta_period_status) === "KNOWN_PERIOD");
  }, [personRows, period]);
  const periods = useMemo(() => [...new Set(personRows
    .filter((row) => str(row.warta_period_status) === "KNOWN_PERIOD" && str(row.warta_period))
    .map((row) => str(row.warta_period)))].sort(), [personRows]);
  const summary = useMemo(() => filtered.reduce<{ invoiced: number; pending: number; unresolved: number }>((value, row) => {
    if (!counted(row)) { value.unresolved += 1; return value; }
    const amount = cents(row.warta_selected_commission);
    if (amount === null) { value.unresolved += 1; return value; }
    const type = positionType(row);
    if (type === "INVOICED" || type === "CORRECTION_INVOICED") value.invoiced += amount;
    if (type === "PENDING" || type === "CORRECTION_PENDING") value.pending += amount;
    return value;
  }, { invoiced: 0, pending: 0, unresolved: 0 }), [filtered]);
  const groups = useMemo(() => {
    const entriesByPolicy = new Map<string, Row[]>();
    for (const row of filtered) {
      const id = str(row.policy_id);
      if (id) entriesByPolicy.set(id, [...(entriesByPolicy.get(id) ?? []), row]);
    }
    const policyById = new Map(policies.map((policy) => [str(policy.id), policy]));
    return [...entriesByPolicy].map(([id, entries]) => {
      const policy = policyById.get(id) ?? entries[0];
      const invoiced = entries.reduce((total, entry) => counted(entry) && ["INVOICED", "CORRECTION_INVOICED"].includes(positionType(entry)) ? total + (cents(entry.warta_selected_commission) ?? 0) : total, 0);
      const pending = entries.reduce((total, entry) => counted(entry) && ["PENDING", "CORRECTION_PENDING"].includes(positionType(entry)) ? total + (cents(entry.warta_selected_commission) ?? 0) : total, 0);
      return { policy, entries, invoiced, pending };
    }).sort((a, b) => str(a.policy.number).localeCompare(str(b.policy.number), "pl"));
  }, [filtered, policies]);
  const pages = Math.max(1, Math.ceil(groups.length / 100));
  const current = Math.min(page, pages - 1);
  const display = (value: number | null) => value === null ? "—" : money.format(value / 100);
  const periodLabel = period === "ALL" ? "Wszystkie dostarczone raporty" : period === "UNKNOWN" ? "Nieznany okres" : period;

  return <div>
    {legacy && <p className={styles.error} role="alert">Ta analiza powstała w starszej wersji. Aby zobaczyć sumy Warty, uruchom analizę ponownie na tych samych plikach.</p>}
    {!legacy && !transitionChecked && <p className={styles.error} role="alert">Ta analiza powstała przed kontrolą zmian statusu prowizji Warty. Uruchom ją ponownie, aby sprawdzić, czy pozycje z kolejnych raportów dotyczą tego samego rozliczenia.</p>}
    {rechecked && <p className={styles.error} role="alert">W zapisanym wyniku wykryto dodatkową możliwą zmianę statusu prowizji. Powiązane pozycje wyłączono z poniższych sum. Aby poprawić również eksport Excel i pozostałe liczniki, uruchom analizę ponownie na tych samych plikach.</p>}
    {legacy ? null : <>
    <div className={styles.resultFilters}>
      <label>Okres raportu Warty<select value={period} onChange={(event) => { setPeriod(event.target.value); setPage(0); }}>
        <option value="ALL">Wszystkie dostarczone raporty ({personRows.length} pozycji)</option>
        <option value="UNKNOWN">Nieznany okres ({personRows.filter((row) => str(row.warta_period_status) !== "KNOWN_PERIOD" || !str(row.warta_period)).length})</option>
        {periods.map((value) => <option key={value} value={value}>{value}</option>)}
      </select></label>
    </div>
    <div className={styles.summaryStrip}>
      <div><strong>{display(summary.invoiced)}</strong><span>Zafakturowane · suma pozycji ujętych · {periodLabel}</span></div>
      <div><strong>{display(summary.pending)}</strong><span>Do zafakturowania · suma pozycji ujętych</span></div>
      <div><strong>{summary.unresolved}</strong><span>Pozycji wyłączonych z sum — wymagają wyjaśnienia</span></div>
    </div>
    <p className={styles.footnote}>Sumy są niepełne, gdy są pozycje wyłączone. Kreska oznacza brak ustalonej kwoty, nie zerową prowizję. Okres analizy dotyczy daty wystawienia polis CRM. Kwoty obejmują wybrane raporty Warty, również z innych okresów. Filtr OFWCA działa przed grupowaniem i sumowaniem. Składka CRM ma charakter informacyjny.</p>
    <div className={styles.tableScroll}><table><thead><tr><th>Polisa / klient</th><th>OFWCA</th><th>Składka CRM</th><th>Zafakturowane</th><th>Do zafakturowania</th><th>Status i pozycje</th></tr></thead><tbody>
      {groups.slice(current * 100, (current + 1) * 100).map(({ policy, entries, invoiced, pending }) => <tr key={str(policy.id)}>
        <td>{str(policy.number)}<br />{str(policy.customer)}<br />{str(policy.issued)}</td>
        <td>{[...new Set(entries.map((entry) => str(entry.agent) || "Nieustalony"))].join(", ")}</td>
        <td>{display(cents(policy.premium))}</td>
        <td>{display(entries.some((entry) => !counted(entry)) ? null : invoiced)}</td><td>{display(entries.some((entry) => !counted(entry)) ? null : pending)}</td>
        <td><details><summary>Pozycje Warty ({entries.length})</summary><ul>{entries.map((entry, index) => {
          const refs = Array.isArray(entry.warta_duplicate_refs) ? entry.warta_duplicate_refs.map((ref) => ref && typeof ref === "object" ? source(ref as Row) : "").filter(Boolean) : [];
          return <li key={`${str(entry.warta_transaction_id)}-${source(entry)}-${index}`}>
            {str(entry.agent) || "Nieustalony"} · {str(entry.warta_period) || "Okres nieznany"} · ID: {str(entry.warta_transaction_id) || "brak"} · Zafakturowana: {display(cents(entry.warta_invoiced))}; do zafakturowania: {display(cents(entry.warta_pending))}; wybrana: {display(cents(entry.warta_selected_commission))} · {positionLabel(entry.warta_position_type || entry.warta_commission_status)} · {identityLabel(entry.warta_identity_status)} · {source(entry)}
            {!counted(entry) && <strong> · Do wyjaśnienia: {str(entry.warta_unresolved_reason) || str(entry.warta_identity_reason) || str(entry.reason) || "brak potwierdzonej kwoty"}</strong>}
            {str(entry.match_reason) && <span> · Numer w raporcie: {str(entry.report_number)} · {str(entry.match_reason)}</span>}
            {refs.length > 0 && <span> · Powiązane kopie: {refs.join("; ")}</span>}
          </li>;
        })}</ul></details></td>
      </tr>)}
      {!groups.length && <tr><td colSpan={6}>Brak pozycji Warty dla wybranych filtrów.</td></tr>}
    </tbody></table></div>
    {groups.length > 100 && <div className={styles.resultPagination}><span>Pokazano {current * 100 + 1}–{Math.min((current + 1) * 100, groups.length)} z {groups.length}</span><div><button type="button" disabled={current === 0} onClick={() => setPage(current - 1)}>Poprzednia</button><span>Strona {current + 1} z {pages}</span><button type="button" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Następna</button></div></div>}
    </>}
  </div>;
}
