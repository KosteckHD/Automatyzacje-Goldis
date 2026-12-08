"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import SessionRequired from "../../components/ui/SessionRequired";
import { usePlatformSession } from "../platform-route-frame";
import ManagerDashboard, { type TeamLeadMetrics } from "./ManagerDashboard";
import OperatorDashboard from "./OperatorDashboard";
import "../leads/leads.css";
import "../leads/platform-pages.css";
import "./dashboard.css";

type Role = "admin" | "manager" | "operator" | "reviewer" | "auditor";
type Operation = { id: string; resultSetId: string; toolName: string; fileName: string | null; status: string; createdAt: string; updatedAt: string; finishedAt: string | null; readyCount: number; failedCount: number };
type Dashboard = { role: Role; tools: { toolId: string; canExecute: boolean; canViewResults: boolean; canDownloadResults: boolean }[]; metrics: { operations: { total: number; active: number; attention: number; completed: number }; myLeads: { total: number; notContacted: number }; team: TeamLeadMetrics | null }; operations: Operation[]; actionRequired: { id: string; href: string }[]; unreadNotifications: number };
const statuses: Record<string, string> = { queued: "W kolejce", running: "W trakcie", waiting_attention: "Wymaga działania", completed: "Zakończona", cancelled: "Anulowana", failed: "Błąd" };
function date(value: string) { const d = new Date(value); return Number.isNaN(d.getTime()) ? value : new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeStyle: "short" }).format(d); }

export default function DashboardWorkspace() {
  const { session, sessionError, retrySession, expireSession } = usePlatformSession();
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [filter, setFilter] = useState("all");
  const [availability, setAvailability] = useState<number | null>(null);
  const [availabilityError, setAvailabilityError] = useState("");


  useEffect(() => {
    const controller = new AbortController();
    setError("");
    fetch("/api/dashboard", { credentials: "same-origin", cache: "no-store", signal: controller.signal }).then(async response => {
      if (response.status === 401) { if (!controller.signal.aborted) expireSession(); return; }
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message || "Nie udało się pobrać przeglądu.");
      setData(payload); setSelectedId(payload.operations[0]?.id ?? "");
    }).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Nie udało się pobrać przeglądu."); });
    return () => controller.abort();
  }, [retry, expireSession]);
  const manager = data?.role === "manager";
  const admin = data?.role === "admin";
  const operator = data?.role === "operator";
  const oc = data?.tools.find(tool => tool.toolId === "oc-policy-verification");
  const canView = data?.role !== "auditor" && oc?.canViewResults === true;
  const canRun = ["admin", "manager", "operator"].includes(data?.role ?? "") && oc?.canExecute === true;
  const selected = data?.operations.find(operation => operation.id === selectedId) ?? null;
  let availabilityUrl: string | null = null;
  if (canView && manager) {
    availabilityUrl = "/api/leads/allocation-summary";
  } else if (canView && admin && selected?.status === "completed") {
    availabilityUrl = `/api/leads/allocation-summary?resultSetId=${encodeURIComponent(selected.resultSetId)}`;
  }
  useEffect(() => {
    setAvailability(null); setAvailabilityError("");
    if (!availabilityUrl) return;
    const controller = new AbortController();
    fetch(availabilityUrl, { credentials: "same-origin", cache: "no-store", signal: controller.signal }).then(async response => {
      if (response.status === 401) { if (!controller.signal.aborted) expireSession(); return; }
      if (!response.ok) throw new Error("Nie udało się pobrać stanu przydziału.");
      const payload = await response.json();
      if (!Number.isSafeInteger(payload.availableCount) || payload.availableCount < 0) throw new Error("Nie udało się pobrać stanu przydziału.");
      setAvailability(payload.availableCount);
    }).catch(cause => { if (!controller.signal.aborted) setAvailabilityError(cause instanceof Error ? cause.message : "Nie udało się pobrać stanu przydziału."); });
    return () => controller.abort();
  }, [availabilityUrl, expireSession]);
  if (session === null) return <SessionRequired returnTo="/dashboard" title="Sesja wygasła" description="Zaloguj się ponownie, aby wrócić do przeglądu." />;
  if (!session && sessionError) return <main className="lead-auth-required"><h1>Nie udało się sprawdzić sesji</h1><p>{sessionError}</p><button className="lead-primary" type="button" onClick={retrySession}>Spróbuj ponownie</button></main>;
  if (!data) return <main className="gold-dashboard"><p className="lead-loading" role={error ? "alert" : "status"}>{error ? <>{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Spróbuj ponownie</button></> : "Wczytuję dane przeglądu…"}</p></main>;
  const canUseCommission = data?.tools.some(tool => tool.toolId === "commission-comparison" && (tool.canExecute || tool.canViewResults || tool.canDownloadResults)) ?? false;
  const visible = data?.operations.filter(operation => filter === "all" || (filter === "active" ? ["running", "queued"].includes(operation.status) : operation.status === filter)) ?? [];
  const operationHref = selected && (data?.actionRequired.find(item => item.id === selected.resultSetId)?.href ?? `/tools/oc-policy-verification?resultSetId=${encodeURIComponent(selected.resultSetId)}&step=results`);
  return <main className="gold-dashboard">
      {!session ? <p className="lead-loading" role="status">Wczytuję dane przeglądu…</p> : operator ? <OperatorDashboard
        companies={canView ? data.metrics.myLeads : null}
        initialUnread={data.unreadNotifications}
        canRun={canRun}
        canDiscoverTools={data.tools.length > 0}
        canUseCommission={canUseCommission}
      /> : manager ? <ManagerDashboard
        canView={canView}
        canRun={canRun}
        canDiscoverTools={data.tools.length > 0}
        canUseCommission={canUseCommission}
        availableCount={availability}
        availabilityError={availabilityError}
        team={data.metrics.team}
      /> : <div className="gold-content"><div className="gold-heading"><div><h1>Przegląd operacji</h1><p>Uruchamiaj automatyzacje, analizuj wyniki i zarządzaj firmami.</p></div>{canRun && <a className="gold-button" href="/tools/oc-policy-verification">＋ Nowe sprawdzenie OC</a>}</div>
      {error ? <div role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Spróbuj ponownie</button></div> : !data ? <p role="status">Wczytuję dane przeglądu…</p> : <>
        <nav className="gold-flow" aria-label="Etapy pracy">{data.tools.length > 0 && <Link href="/tools"><strong>⚙ Automatyzacje</strong><span>Uruchom narzędzie</span></Link>}{canView && <Link href="/results/oc-policy-verification"><strong>▤ Wyniki OC</strong><span>Przejrzyj gotowe zestawy</span></Link>}{admin && canView ? <Link href="/results/oc-policy-verification"><strong>♙ Przydział firm</strong><span>Przekazuj firmy ze swojej puli</span></Link> : canView && <Link href="/my-results"><strong>♙ Moje firmy</strong><span>{data.metrics.myLeads.notContacted} do kontaktu</span></Link>}</nav>
        {data.role === "admin" && canView && <section className="gold-operations"><div className="gold-section-heading"><h2>Ostatnie sprawdzenia OC</h2><a href="/runs">Wszystkie zadania firmowe →</a></div><div className="gold-workspace"><div className="gold-list"><div className="gold-filters" aria-label="Filtr statusu">{[["all", "Wszystkie"], ["waiting_attention", "Wymagają działania"], ["active", "W trakcie"], ["completed", "Zakończone"]].map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label} <span>{value === "all" ? data.operations.length : data.operations.filter(operation => value === "active" ? ["running", "queued"].includes(operation.status) : operation.status === value).length}</span></button>)}</div><div className="gold-table-scroll"><table><thead><tr><th>Plik</th><th>Status</th><th>Gotowe wyniki</th></tr></thead><tbody>{visible.map(operation => <tr key={operation.id} className={selectedId === operation.id ? "selected" : ""}><td><button type="button" onClick={() => setSelectedId(operation.id)} aria-pressed={selectedId === operation.id}><strong>{operation.fileName || operation.toolName}</strong><small>{date(operation.updatedAt)}</small></button></td><td><span className={`gold-status ${operation.status}`}>● {statuses[operation.status] ?? operation.status}</span></td><td>{operation.readyCount}</td></tr>)}</tbody></table></div>{!visible.length && <p className="gold-empty">Brak sprawdzeń w tym widoku.</p>}</div><section className="gold-details" aria-label="Szczegóły sprawdzenia">{selected ? <><p>Wybrane sprawdzenie</p><h3>{selected.fileName || selected.toolName}</h3><small>{statuses[selected.status] ?? selected.status} · {date(selected.updatedAt)}</small><div className="gold-summary"><span>{selected.readyCount} gotowych wyników</span><span>{selected.failedCount} z błędem</span></div>{admin && selected.status === "completed" && <div className="gold-allocation"><strong>Przydział firm z tego zestawu</strong><p>{availabilityError || (availability === null ? "Sprawdzam dostępność…" : `${availability} firm w Twojej puli do przekazania`)}</p></div>}<div className="gold-actions">{operationHref && <a className="gold-button" href={operationHref}>{selected.status === "waiting_attention" ? "Dokończ sprawdzanie" : "Otwórz wyniki"}</a>}{admin && selected.status === "completed" && <a className="gold-button primary" href={`/results/oc-policy-verification?resultSetId=${encodeURIComponent(selected.resultSetId)}`}>Przydziel firmy →</a>}</div></> : <p>Wybierz sprawdzenie, aby zobaczyć szczegóły.</p>}</section></div></section>}
        <section className="gold-tools"><h2>Narzędzia i sekcje</h2><nav>{canUseCommission && <a href="/tools/commission-comparison">Porównywarka prowizji →</a>}{data.role === "admin" && canView && <a href="/imports">Historia importów →</a>}{admin && <a href="/reports">Raporty →</a>}{data.role === "reviewer" && <a href="/review">Weryfikacja danych →</a>}{data.role === "auditor" && <a href="/audit">Dziennik aktywności →</a>}</nav></section>
      </>}</div>}
  </main>;
}
