"use client";

import { useEffect, useMemo, useState } from "react";
import styles from "./workspace.module.css";
import WartaPremiumComparison from "./WartaPremiumComparison";

type Row = Record<string, unknown>;
type Product = { insurer: string; risk: string };
type Section = "correct" | "open" | "reviewed" | "warta";
type Category = "all" | "wrong" | "missing" | "unverified" | "other" | "ignored";
export type ReviewStatus = "open" | "reviewed";
export type FindingReview = { findingKey: string; row: Row; status: ReviewStatus; revision: string | null };
type FindingItem = { row: Row; review?: FindingReview };
type Props = {
  rows: Row[];
  details: Row[];
  reviewFindings?: FindingReview[];
  policies: Row[];
  storageKey: string;
  wartaRows?: Row[];
  wartaTransitionChecked: boolean;
  onReview?: (finding: FindingReview, status: ReviewStatus) => Promise<void>;
};

const labels: Record<string, string> = {
  ZGODNA: "Stawka zgodna",
  BRAK_PROWIZJI: "Brak rozliczenia",
  BLEDNY_PROCENT: "Rozbieżna stawka",
  BRAK_WERYFIKACJI_PROCENTU: "Bez oceny procentu",
  DOPASOWANIE_NUMERU: "Niepewny numer",
  POTENCJALNY_DUPLIKAT_RAPORTU: "Możliwy duplikat raportu",
  DUPLIKAT_ID_WARTY: "Sprzeczne pozycje Warty",
  MOZLIWA_ZMIANA_STATUSU_WARTY: "Możliwa zmiana statusu Warty",
  ROZNI_AGENCI: "Różni OFWCA",
};
const categories: Array<[Category, string]> = [
  ["wrong", "Rozbieżne stawki"], ["missing", "Brak rozliczenia"], ["unverified", "Bez oceny procentu"],
  ["other", "Inne do wyjaśnienia"], ["ignored", "Pominięte produkty"],
];
const pageSize = 100;
const money = new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN" });
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
function displayReason(value: unknown) {
  const reason = text(value);
  const replacements: Array<[string, string]> = [
    ["Klient zadeklarował, że nie oferuje tego produktu", "Brak stawki prowizji dla tej osoby i produktu w słowniku."],
    ["Klient nie rozpoznał kodu / produktu", "Nie udało się ustalić stawki dla tego kodu lub produktu."],
    ["Klient nie podał zdefiniowanej stawki", "Brak określonej stawki prowizji dla tej osoby i produktu."],
    ["Brak stawki w słowniku klienta", "Brak stawki prowizji dla tej osoby i produktu w słowniku."],
    ["Stawka ustalana indywidualnie; brak jednej wartości", "Stawka ustalana indywidualnie; wymaga sprawdzenia."],
  ];
  return reason.includes("Rozliczenie pozostaje w audycie.") ? replacements.find(([prefix]) => reason.startsWith(prefix))?.[1] ?? reason : reason;
}
const dateBasis = (value: unknown) => text(value) === "REPORT_CONTRACT_DATE" ? "data umowy w raporcie" : text(value) === "CRM_ISSUE_DATE" ? "data wystawienia w CRM" : "podstawa daty nieznana";
const confidenceLabel = (value: unknown) => ({ CONFIRMED: "Potwierdzona", TRIAL: "Próbna", LEGACY: "Historyczna", UNVERIFIED: "Niezweryfikowana" } as Record<string, string>)[text(value)] ?? "";
const agentLabel = (row: Row) => text(row.agent) || "Nieustalony";
function product(row: Row): Product | null {
  const insurer = text(row.insurer);
  const risk = text(row.risk) || text(row.risk_name) || text(row.risk_code);
  return insurer && risk ? { insurer, risk } : null;
}
const productKey = (item: Product) => JSON.stringify([item.insurer, item.risk]);
function category(row: Row): Category {
  if (row.kind === "BLEDNY_PROCENT") return "wrong";
  if (row.kind === "BRAK_PROWIZJI") return "missing";
  if (row.kind === "BRAK_WERYFIKACJI_PROCENTU" && row.source_type !== "WARTA") return "unverified";
  return "other";
}

function findingLabel(row: Row) {
  if (row.source_type === "WARTA" && row.kind === "BRAK_WERYFIKACJI_PROCENTU") {
    return row.warta_counted === true ? "Potwierdzona kwota Warty" : "Kwota Warty do wyjaśnienia";
  }
  return labels[text(row.kind)] || text(row.kind) || "Do sprawdzenia";
}

export default function CommissionFindings({ rows, details, reviewFindings, policies, storageKey, wartaRows: classifiedWartaRows, wartaTransitionChecked, onReview }: Props) {
  const [ignored, setIgnored] = useState<Product[]>([]);
  const [storageError, setStorageError] = useState("");
  const [ready, setReady] = useState(false);
  const [person, setPerson] = useState("Wszyscy");
  const [section, setSection] = useState<Section>("open");
  const [selected, setSelected] = useState<Category>("all");
  const [page, setPage] = useState(0);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState("");
  const [reviewNotice, setReviewNotice] = useState("");

  useEffect(() => {
    setReady(false);
    setIgnored([]);
    setStorageError("");
    if (!storageKey) return;
    try {
      const value: unknown = JSON.parse(localStorage.getItem(storageKey) || "[]");
      if (!Array.isArray(value) || !value.every((v) => v && typeof v.insurer === "string" && typeof v.risk === "string")) throw new Error();
      setIgnored(value);
      setReady(true);
    } catch {
      setStorageError("Nie udało się odczytać listy pomijanych produktów w tej przeglądarce.");
    }
  }, [storageKey]);

  const ignoredKeys = useMemo(() => new Set(ignored.map(productKey)), [ignored]);
  const isIgnored = (row: Row) => {
    const item = product(row);
    return item !== null && ignoredKeys.has(productKey(item));
  };
  const wartaRows = classifiedWartaRows ?? rows.filter((row) => row.source_type === "WARTA" &&
    ["BRAK_WERYFIKACJI_PROCENTU", "POTENCJALNY_DUPLIKAT_RAPORTU", "DUPLIKAT_ID_WARTY"].includes(text(row.kind)));
  const positiveItems: FindingItem[] = [...details.filter((row) => row.kind === "ZGODNA"),
    ...wartaRows.filter((row) => row.warta_counted === true)].map((row) => ({ row }));
  const negativeItems: FindingItem[] = reviewFindings
    ? reviewFindings.map((review) => ({ row: review.row, review }))
    : rows.filter((row) => row.source_type !== "WARTA").map((row) => ({ row }));
  const agents = [...new Set([...positiveItems.map(({ row }) => agentLabel(row)), ...negativeItems.map(({ row }) => agentLabel(row)),
    ...wartaRows.map(agentLabel)])].sort((a, b) => a.localeCompare(b, "pl"));
  const matchesPerson = (row: Row) => person === "Wszyscy" || agentLabel(row) === person;
  const positive = positiveItems.filter(({ row }) => matchesPerson(row));
  const positivePolicyCount = new Set(positive.map(({ row }) => text(row.policy_id)).filter(Boolean)).size;
  const negative = negativeItems.filter(({ row }) => matchesPerson(row));
  const open = negative.filter(({ review }) => review?.status !== "reviewed");
  const reviewed = negative.filter(({ review }) => review?.status === "reviewed");
  const wartaCount = new Set(wartaRows.filter(matchesPerson).map((row) => text(row.policy_id)).filter(Boolean)).size;
  const currentNegative = section === "reviewed" ? reviewed : open;
  const matchesCategory = (row: Row, value: Category) => value === "ignored"
    ? isIgnored(row)
    : !isIgnored(row) && (value === "all" || category(row) === value);
  const matching = section === "correct" ? positive : currentNegative.filter(({ row }) => matchesCategory(row, selected));
  const sections: Array<[Section, string, number]> = [
    ["open", "Do sprawdzenia", open.filter(({ row }) => !isIgnored(row)).length],
    ["reviewed", "Obsłużone", reviewed.filter(({ row }) => !isIgnored(row)).length],
    ["correct", "Poprawne pozycje", positive.length],
    ["warta", "Warta — prowizje", wartaCount],
  ];
  const showTracking = section === "open" || section === "reviewed";
  const pages = Math.max(1, Math.ceil(matching.length / pageSize));
  const safePage = Math.min(page, pages - 1);
  const visible = matching.slice(safePage * pageSize, (safePage + 1) * pageSize);

  function updateIgnored(item: Product, remove: boolean) {
    const next = ignored.filter((value) => productKey(value) !== productKey(item));
    if (!remove) next.push(item);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setIgnored(next);
      setStorageError("");
      setPage(0);
    } catch {
      setStorageError("Nie udało się zapisać zmiany w tej przeglądarce. Spróbuj ponownie.");
    }
  }

  async function changeReview(review: FindingReview) {
    if (!onReview || pendingKey) return;
    const status = review.status === "reviewed" ? "open" : "reviewed";
    setPendingKey(review.findingKey);
    setReviewError("");
    setReviewNotice("");
    try {
      await onReview(review, status);
      setReviewNotice(status === "reviewed" ? "Pozycja przeniesiona do obsłużonych." : "Pozycja ponownie do sprawdzenia.");
    } catch (cause) {
      setReviewError(cause instanceof Error ? cause.message : "Nie udało się zapisać statusu.");
    } finally {
      setPendingKey(null);
    }
  }

  return <div>
    <div className={styles.tabs} role="group" aria-label="Sekcje wyników">
      {sections.map(([value, label, count]) => (
        <button key={value} type="button" aria-pressed={section === value}
          className={section === value ? styles.activeTab : ""}
          onClick={() => { setSection(value); setSelected("all"); setPage(0); }}>
          {label} ({count})
        </button>
      ))}
    </div>
    <div className={styles.resultFilters}>
      <label>Osoba prowizyjna<select value={person} onChange={(event) => { setPerson(event.target.value); setPage(0); }}>
        <option>Wszyscy</option>{agents.map((agent) => <option key={agent}>{agent}</option>)}
      </select></label>
      {showTracking && <label>Rodzaj wyniku<select value={selected} onChange={(event) => { setSelected(event.target.value as Category); setPage(0); }}>
        <option value="all">Wszystkie aktywne ({currentNegative.filter(({ row }) => !isIgnored(row)).length})</option>
        {categories.map(([value, label]) => <option key={value} value={value}>
          {label} ({currentNegative.filter(({ row }) => matchesCategory(row, value)).length})
        </option>)}
      </select></label>}
    </div>
    {showTracking && <p className={styles.footnote}>Status obsługi dotyczy jednej pozycji w tej analizie. Liczniki rozliczeń nadal pokazują wynik porównania.</p>}
    {section === "correct" && <p className={styles.footnote}>Poprawne pozycje: {positive.length} · Polisy: {positivePolicyCount}. Jedna polisa może mieć kilka pozycji; zgodność pozycji nie potwierdza kompletności całej polisy.</p>}
    {reviewNotice && <p className={styles.notice} role="status">{reviewNotice}</p>}
    {reviewError && <p className={styles.error} role="alert">{reviewError}</p>}
    {storageError && <p className={styles.error} role="alert">{storageError}</p>}
    {showTracking && ignored.length > 0 && <details className={styles.reverse}>
      <summary>Zarządzaj pominiętymi produktami ({ignored.length})</summary>
      <p>Pominięcie dotyczy widoku w tej przeglądarce.</p>
      <ul>{ignored.map((item) => <li key={productKey(item)}>{item.insurer} · {item.risk} <button type="button"
        className={styles.rowAction} onClick={() => updateIgnored(item, true)}>Przywróć</button></li>)}</ul>
    </details>}
    {section === "warta" ? <WartaPremiumComparison policies={policies} findings={wartaRows} person={person}
      legacy={!classifiedWartaRows} transitionChecked={wartaTransitionChecked} /> : <>
      <div className={`${styles.tableScroll} ${styles.findingsContainer}`}>
        <table className={styles.findings} role="table">
          <thead><tr>
            <th>Wynik</th><th>TU</th><th>Numer CRM</th><th>Numer raportu</th><th>Klient / data CRM</th>
            <th>OFWCA</th><th>Ryzyko</th><th>Otrzymano</th><th>Oczekiwano / słownik</th><th>Powód i źródło</th>
            {showTracking && <><th>Status obsługi</th><th>Produkt</th></>}
          </tr></thead>
          <tbody role="rowgroup">
            {visible.map(({ row, review }, index) => {
              const item = product(row);
              const isWarta = row.source_type === "WARTA";
              const wartaAmount = row.warta_selected_commission;
              const isReviewed = review?.status === "reviewed";
              return <tr role="row" key={review?.findingKey ?? safePage * pageSize + index}>
                <td role="cell" data-label="Wynik">{findingLabel(row)}</td>
                <td role="cell" data-label="TU">{text(row.insurer) || "—"}</td>
                <td role="cell" data-label="Numer CRM" className={styles.mono}>{text(row.number) || "—"}</td>
                <td role="cell" data-label="Numer raportu" className={styles.mono}>{text(row.report_number) || "—"}</td>
                <td role="cell" data-label="Klient / data CRM">{text(row.customer) || "—"}<br />{text(row.issued) || "—"}</td>
                <td role="cell" data-label="OFWCA">{agentLabel(row)}</td>
                <td role="cell" data-label="Ryzyko">{text(row.risk) || "—"}</td>
                <td role="cell" data-label="Otrzymano">{isWarta
                  ? (typeof wartaAmount === "number" ? money.format(wartaAmount) : "—")
                  : (row.actual_rate == null ? "—" : `${row.actual_rate}%`)}</td>
                <td role="cell" data-label="Oczekiwano / słownik">{isWarta ? "Rozliczenie kwotowe" : <>
                  {row.expected_rate == null ? "—" : `${row.expected_rate}%`}<br />
                  {[text(row.rule_label), text(row.rule_source_file), text(row.rule_source)].filter(Boolean).join(" · ")}
                  {confidenceLabel(row.rule_confidence) && <><br />{confidenceLabel(row.rule_confidence)} · {
                    text(row.rule_validity_status) === "UNKNOWN" ? "okres historyczny nieznany"
                      : `${dateBasis(row.rule_date_basis)}: ${text(row.rule_effective_from) || "bez początku"} – ${text(row.rule_effective_to) || "bez końca"}`
                  }</>}
                </>}</td>
                <td role="cell" data-label="Powód i źródło">{text(row.warta_unresolved_reason) || text(row.match_reason) || displayReason(row.reason) || "—"}
                  <br />{[row.file, row.sheet, row.row].filter(Boolean).join(" · ")}
                </td>
                {showTracking && <>
                  <td role="cell" data-label="Status obsługi"><span>{isReviewed ? "Obsłużona" : "Do sprawdzenia"}</span>
                    {review && onReview && <><br /><button type="button" className={styles.rowAction}
                      disabled={pendingKey !== null} onClick={() => void changeReview(review)}>
                      {pendingKey === review.findingKey ? "Zapisuję…" : isReviewed ? "Przywróć do sprawdzenia" : "Oznacz jako obsłużoną"}
                    </button></>}
                  </td>
                  <td role="cell" data-label="Produkt">{item && <button type="button" className={styles.rowAction} disabled={!ready}
                    onClick={() => updateIgnored(item, isIgnored(row))}>{isIgnored(row) ? "Przywróć produkt" : "Pomiń produkt"}</button>}</td>
                </>}
              </tr>;
            })}
            {!matching.length && <tr><td colSpan={showTracking ? 12 : 10} className={styles.empty}>Brak pozycji dla wybranych filtrów.</td></tr>}
          </tbody>
        </table>
      </div>
      {matching.length > 0 && <div className={styles.resultPagination}>
        <span aria-live="polite">Pokazano {safePage * pageSize + 1}–{Math.min((safePage + 1) * pageSize, matching.length)} z {matching.length} pozycji</span>
        {pages > 1 && <div>
          <button type="button" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Poprzednia</button>
          <span>Strona {safePage + 1} z {pages}</span>
          <button type="button" disabled={safePage + 1 >= pages} onClick={() => setPage(safePage + 1)}>Następna</button>
        </div>}
      </div>}
    </>}
  </div>;
}
