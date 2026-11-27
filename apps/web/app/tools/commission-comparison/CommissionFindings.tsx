"use client";

import { useEffect, useMemo, useState } from "react";
import styles from "./workspace.module.css";

type Row = Record<string, unknown>;
type Product = { insurer: string; risk: string };
type Category = "all" | "wrong" | "missing" | "unverified" | "other" | "ignored";
const labels: Record<string, string> = { BRAK_PROWIZJI: "Brak rozliczenia", BLEDNY_PROCENT: "Niepasujący procent", BRAK_WERYFIKACJI_PROCENTU: "Bez oceny procentu", DOPASOWANIE_NUMERU: "Niepewny numer", ROZNI_AGENCI: "Różni OFWCA" };
const categories: Array<[Category, string]> = [["wrong", "Rozbieżne stawki"], ["missing", "Brak rozliczenia"], ["unverified", "Bez oceny procentu"], ["other", "Inne do wyjaśnienia"], ["ignored", "Pominięte produkty"]];
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
function product(row: Row): Product | null {
  const insurer = text(row.insurer), risk = text(row.risk) || text(row.risk_name) || text(row.risk_code);
  return insurer && risk ? { insurer, risk } : null;
}
const key = (item: Product) => JSON.stringify([item.insurer, item.risk]);
function category(row: Row): Category {
  if (row.kind === "BLEDNY_PROCENT") return "wrong";
  if (row.kind === "BRAK_PROWIZJI") return "missing";
  if (row.kind === "BRAK_WERYFIKACJI_PROCENTU") return "unverified";
  return "other";
}

export default function CommissionFindings({ rows, storageKey }: { rows: Row[]; storageKey: string }) {
  const [ignored, setIgnored] = useState<Product[]>([]);
  const [storageError, setStorageError] = useState("");
  const [ready, setReady] = useState(false);
  const [person, setPerson] = useState("Wszyscy");
  const [selected, setSelected] = useState<Category>("all");
  const [page, setPage] = useState(0);
  useEffect(() => {
    setReady(false); setIgnored([]); setStorageError("");
    if (!storageKey) { setStorageError("Nie można zapisać listy pomijanych produktów dla tego konta."); return; }
    try {
      const value: unknown = JSON.parse(localStorage.getItem(storageKey) || "[]");
      if (!Array.isArray(value) || !value.every((v) => v && typeof v.insurer === "string" && typeof v.risk === "string")) throw new Error();
      setIgnored(value);
    } catch { setStorageError("Nie udało się odczytać listy pomijanych produktów w tej przeglądarce."); return; }
    setReady(true);
  }, [storageKey]);
  const ignoredKeys = useMemo(() => new Set(ignored.map(key)), [ignored]);
  const isIgnored = (row: Row) => { const p = product(row); return p !== null && ignoredKeys.has(key(p)); };
  const personRows = rows.filter((row) => person === "Wszyscy" || text(row.agent) === person);
  const matching = personRows.filter((row) => selected === "ignored" ? isIgnored(row) : !isIgnored(row) && (selected === "all" || category(row) === selected));
  const pages = Math.max(1, Math.ceil(matching.length / 100));
  const safePage = Math.min(page, pages - 1);
  const visible = matching.slice(safePage * 100, (safePage + 1) * 100);
  const update = (p: Product, remove: boolean) => {
    const next = remove ? ignored.filter((v) => key(v) !== key(p)) : [...ignored.filter((v) => key(v) !== key(p)), p];
    try { localStorage.setItem(storageKey, JSON.stringify(next)); setIgnored(next); setStorageError(""); setPage(0); }
    catch { setStorageError("Nie udało się zapisać zmiany w tej przeglądarce. Spróbuj ponownie."); }
  };
  return <div>
    <div className={styles.resultFilters}>
      <label>Osoba prowizyjna<select value={person} onChange={(e) => { setPerson(e.target.value); setPage(0); }}><option>Wszyscy</option><option>Ola</option><option>Maciek</option><option>Nieustalony</option></select></label>
      <label>Rodzaj wyniku<select value={selected} onChange={(e) => { setSelected(e.target.value as Category); setPage(0); }}><option value="all">Wszystkie aktywne ({personRows.filter((r) => !isIgnored(r)).length})</option>{categories.map(([id, label]) => <option key={id} value={id}>{label} ({personRows.filter((r) => id === "ignored" ? isIgnored(r) : !isIgnored(r) && category(r) === id).length})</option>)}</select></label>
    </div>
    <p className={styles.footnote}>Filtr osoby obejmuje tylko pozycje przypisane do tej osoby; brak rozliczenia często ma osobę nieustaloną. Pominięcie dotyczy tej samej nazwy ryzyka w danym TU, dla obu osób i wszystkich wariantów. Lista jest zapisywana tylko w tej przeglądarce dla tego konta. Liczniki podsumowania i eksport obejmują wszystkie pozycje, również pominięte.</p>
    {storageError && <p className={styles.error} role="alert">{storageError}</p>}
    {ignored.length > 0 && <details className={styles.reverse}><summary>Zarządzaj pominiętymi produktami ({ignored.length})</summary><ul>{ignored.map((p) => <li key={key(p)}>{p.insurer} · {p.risk} <button type="button" className={styles.rowAction} onClick={() => update(p, true)}>Przywróć</button></li>)}</ul></details>}
    <div className={styles.tableScroll}><table className={styles.findings}><thead><tr><th>Wynik</th><th>TU</th><th>Numer CRM</th><th>Numer raportu</th><th>Klient / data CRM</th><th>OFWCA</th><th>Ryzyko</th><th>Otrzymano</th><th>Oczekiwano / słownik</th><th>Powód i źródło</th><th>Produkt</th></tr></thead><tbody>
      {visible.map((row, index) => { const p = product(row); return <tr key={`${String(row.policy_id)}-${String(row.kind)}-${index}`}><td>{labels[text(row.kind)] || text(row.kind) || "Do sprawdzenia"}</td><td>{text(row.insurer) || "—"}</td><td className={styles.mono}>{text(row.number) || "—"}</td><td className={styles.mono}>{text(row.report_number) || "—"}</td><td>{text(row.customer) || "—"}<br />{text(row.issued) || "—"}</td><td>{text(row.agent) || "Nieustalony"}</td><td>{text(row.risk) || "—"}</td><td>{row.actual_rate == null ? "—" : `${row.actual_rate}%`}</td><td>{row.expected_rate == null ? "—" : `${row.expected_rate}%`}<br />{text(row.rule_label)} {text(row.rule_source)}</td><td>{text(row.reason) || "—"}<br />{[row.file, row.sheet, row.row].filter(Boolean).join(" · ")}</td><td>{p && <button type="button" className={styles.rowAction} disabled={!ready} onClick={() => update(p, isIgnored(row))}>{isIgnored(row) ? "Przywróć" : "Pomiń produkt"}</button>}</td></tr>; })}
      {!matching.length && <tr><td colSpan={11} className={styles.empty}>Brak pozycji dla wybranych filtrów.</td></tr>}
    </tbody></table></div>
    {matching.length > 0 && <div className={styles.resultPagination}><span aria-live="polite">Pokazano {safePage * 100 + 1}–{Math.min((safePage + 1) * 100, matching.length)} z {matching.length} pozycji</span>{pages > 1 && <div><button type="button" disabled={!safePage} onClick={() => setPage(safePage - 1)}>Poprzednia</button><span>Strona {safePage + 1} z {pages}</span><button type="button" disabled={safePage + 1 >= pages} onClick={() => setPage(safePage + 1)}>Następna</button></div>}</div>}
  </div>;
}
