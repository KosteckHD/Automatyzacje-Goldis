"use client";

import { Fragment, useCallback, useEffect, useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";
import { performPrivilegedMutation } from "../lib/privileged-action";
import { polishCount } from "../lib/ui-labels";
import LeadSidebar from "../leads/LeadSidebar";
import GoldToolbar from "../gold-toolbar";
import "../leads/leads.css";
import "../leads/platform-pages.css";
import "./team.css";

type Employee = {
  userId: string; username: string; status: "active" | "disabled"; membershipStatus: string;
  createdAt: string; lastLoginAt: string | null; activeSessionCount: number; leadCount: number; canExecuteOc: boolean;
  hasVerifiedRecoveryEmail: boolean;
};
type Me = { role: string; csrfToken: string };
type Access = { canExecute: boolean; version: number; resultsShared: boolean; canDownloadResults: boolean };
type ToolId = "oc-policy-verification" | "commission-comparison";
const managedTools: { id: ToolId; name: string; description: string }[] = [
  { id: "oc-policy-verification", name: "Weryfikacja polis OC", description: "Uruchamianie automatyzacji OC" },
  { id: "commission-comparison", name: "Porównywarka prowizji", description: "Analizy, wyniki i pobieranie plików" },
];

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({})) as T & { message?: string };
  if (!response.ok) throw new Error(data.message || `Żądanie nie powiodło się (${response.status})`);
  return data;
}

function dateLabel(value: string | null) {
  if (!value) return "Jeszcze się nie logował";
  return new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium" }).format(new Date(value));
}

export default function TeamWorkspace() {
  const pathname = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  const [items, setItems] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState({ username: "", temporaryPassword: "" });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [passwordDraft, setPasswordDraft] = useState("");
  const [recoveryEmailDraft, setRecoveryEmailDraft] = useState("");
  const [sidebarExpanded, setSidebarExpanded] = useState(true);
  const [access, setAccess] = useState<Partial<Record<ToolId, Access>>>({});
  const [panelTab, setPanelTab] = useState<"tools" | "account">("tools");
  const [accessLoading, setAccessLoading] = useState(false);
  const [accessError, setAccessError] = useState("");
  const [accessRefresh, setAccessRefresh] = useState(0);

  const load = useCallback(async (search: string) => {
    setLoading(true); setError("");
    try {
      const user = await readJson<Me>(await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" }));
      setMe(user);
      if (user.role !== "manager" && user.role !== "admin") { setAccessDenied(true); return; }
      setAccessDenied(false);
      const params = new URLSearchParams(); if (search.trim()) params.set("q", search.trim());
      const result = await readJson<{ items: Employee[] }>(await fetch(`/api/team/users${params.size ? `?${params}` : ""}`, { credentials: "same-origin", cache: "no-store" }));
      setItems(result.items);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Nie udało się pobrać pracowników."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(""); }, [load]);

  useEffect(() => {
    if (!expandedId) return;
    let active = true;
    setAccess({}); setAccessError(""); setAccessLoading(true);
    void Promise.all(managedTools.map(async (tool) => [tool.id, await readJson<Access>(await fetch(`/api/team/users/${encodeURIComponent(expandedId)}/access?toolId=${tool.id}`, { credentials: "same-origin", cache: "no-store" }))] as const))
      .then((result) => { if (active) setAccess(Object.fromEntries(result)); })
      .catch((cause) => { if (active) setAccessError(cause instanceof Error ? cause.message : "Nie udało się pobrać uprawnień."); })
      .finally(() => { if (active) setAccessLoading(false); });
    return () => { active = false; };
  }, [expandedId, accessRefresh]);

  async function changeAccess(employee: Employee, toolId: ToolId) {
    const current = access[toolId];
    if (!current || !me?.csrfToken || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const next = await performPrivilegedMutation<Access>({ csrfToken: me.csrfToken, action: "team.user.access", targetId: employee.userId,
        url: `/team/users/${encodeURIComponent(employee.userId)}/access`, method: "PUT",
        payload: { toolId, canExecute: !current.canExecute, expectedVersion: current.version } });
      setAccess((previous) => ({ ...previous, [toolId]: next }));
      if (toolId === "oc-policy-verification") setItems((current) => current.map((item) => item.userId === employee.userId ? { ...item, canExecuteOc: next.canExecute } : item));
      setNotice(`Zapisano uprawnienie uruchamiania dla ${employee.username}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Nie udało się zmienić dostępu.");
      setAccessRefresh((value) => value + 1);
    } finally { setBusy(false); }
  }

  async function createEmployee(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!me?.csrfToken) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await performPrivilegedMutation({ csrfToken: me.csrfToken, action: "team.user.create", targetId: null,
        url: "/team/users", method: "POST", payload: draft });
      setDraft({ username: "", temporaryPassword: "" }); setNotice("Konto pracownika zostało utworzone. Przy pierwszym logowaniu zmieni hasło."); await load("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Nie udało się utworzyć pracownika."); }
    finally { setBusy(false); }
  }

  async function updateStatus(employee: Employee) {
    if (!me?.csrfToken) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await performPrivilegedMutation({ csrfToken: me.csrfToken, action: "team.user.status", targetId: employee.userId,
        url: `/team/users/${encodeURIComponent(employee.userId)}/status`, method: "PATCH",
        payload: { status: employee.status === "active" ? "disabled" : "active" } });
      setNotice(employee.status === "active" ? "Konto wyłączone, aktywne sesje zostały cofnięte." : "Konto pracownika zostało aktywowane."); await load(query);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Nie udało się zmienić statusu konta."); }
    finally { setBusy(false); }
  }

  async function resetPassword(event: FormEvent<HTMLFormElement>, employee: Employee) {
    event.preventDefault(); if (!me?.csrfToken) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await performPrivilegedMutation<{ revokedSessions: number }>({ csrfToken: me.csrfToken,
        action: "team.user.password", targetId: employee.userId,
        url: `/team/users/${encodeURIComponent(employee.userId)}/password`, method: "POST",
        payload: { temporaryPassword: passwordDraft } });
      setPasswordDraft(""); setNotice(`Ustawiono hasło tymczasowe i cofnięto ${result.revokedSessions} sesji.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Nie udało się zresetować hasła."); }
    finally { setBusy(false); }
  }

  async function setRecoveryEmail(event: FormEvent<HTMLFormElement>, employee: Employee) {
    event.preventDefault(); if (!me?.csrfToken) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await performPrivilegedMutation({ csrfToken: me.csrfToken, action: "team.user.recovery-email", targetId: employee.userId,
        url: `/team/users/${encodeURIComponent(employee.userId)}/recovery-email`, method: "POST", payload: { email: recoveryEmailDraft } });
      setRecoveryEmailDraft(""); setNotice("Link potwierdzający został zlecony. Dotychczasowy adres pozostaje aktywny do potwierdzenia nowego."); await load(query);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Nie udało się zlecić zmiany adresu."); }
    finally { setBusy(false); }
  }

  async function sendResetLink(employee: Employee) {
    if (!me?.csrfToken) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await performPrivilegedMutation({ csrfToken: me.csrfToken, action: "team.user.recovery-link", targetId: employee.userId,
        url: `/team/users/${encodeURIComponent(employee.userId)}/password-reset-link`, method: "POST", payload: {} });
      setNotice("Link do ustawienia hasła został zlecony. Status nie oznacza jeszcze dostarczenia wiadomości.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Nie udało się zlecić linku."); }
    finally { setBusy(false); }
  }

  if (accessDenied) return <main className="lead-auth-required"><h1>Ta sekcja jest dostępna dla menedżera</h1><a className="lead-primary" href="/dashboard">Wróć do przeglądu</a></main>;

  return <div className={`lead-app-shell${sidebarExpanded ? "" : " is-collapsed"}`}>
    <LeadSidebar role={(me?.role as "admin" | "manager" | "operator" | "reviewer" | "auditor") ?? null} pathname={pathname} onExpandedChange={setSidebarExpanded} />
    <main className="lead-main">
      <GoldToolbar role={me?.role} />
      <div className="lead-content platform-content team-page">
        <div className="lead-page-heading"><div><h1>Pracownicy</h1><p>Twórz konta pracowników i zarządzaj ich dostępem do uruchamiania automatyzacji.</p></div></div>
        {error && <p className="lead-feedback" role="alert">{error}</p>}{notice && <p className="team-notice" role="status">{notice}</p>}

        <section className="lead-panel team-create-panel">
          <div className="lead-section-heading"><div><h2>Dodaj pracownika</h2><p>Nowe konto otrzyma rolę pracownika i będzie wymagać zmiany hasła przy pierwszym logowaniu.</p></div></div>
          <form className="team-create-form" onSubmit={(event) => void createEmployee(event)}>
            <label className="admin-field">Login<input autoComplete="off" maxLength={128} value={draft.username} onChange={(event) => setDraft({ ...draft, username: event.target.value })} required /></label>
            <label className="admin-field">Hasło tymczasowe<input type="password" autoComplete="new-password" minLength={15} maxLength={1024} value={draft.temporaryPassword} onChange={(event) => setDraft({ ...draft, temporaryPassword: event.target.value })} required /><small>Minimum 15 znaków.</small></label>
            <button className="lead-primary" disabled={busy || !me}>Utwórz konto</button>
          </form>
        </section>

        <section className="lead-panel team-list-panel">
          <div className="lead-section-heading"><div><h2>Lista pracowników</h2><p>{polishCount(items.length, "konto", "konta", "kont")} · zarządzanie dotyczy wyłącznie kont o roli pracownika.</p></div></div>
          <form className="team-search" onSubmit={(event) => { event.preventDefault(); void load(query); }}><label className="admin-field">Szukaj pracownika<input type="search" maxLength={128} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Wpisz login" /></label><button className="lead-secondary" disabled={loading}>Szukaj</button></form>
          <div className="team-table-wrap" role="region" aria-label="Pracownicy; przewiń poziomo, aby zobaczyć pełną tabelę" tabIndex={0}>
            <table className="team-table"><thead><tr><th>Pracownik</th><th>Status konta</th><th>Adres odzyskiwania</th><th>Ostatnie logowanie</th><th>Przydzielone leady</th><th>Uruchamianie OC</th><th /></tr></thead>
              <tbody>{items.map((employee) => <Fragment key={employee.userId}><tr>
                <td><strong>{employee.username}</strong><small>Utworzono {dateLabel(employee.createdAt)} · {employee.activeSessionCount} aktywnych sesji</small></td>
                <td data-label="Status konta"><span className={`team-status ${employee.status}`}>{employee.status === "active" ? "Aktywne" : "Wyłączone"}</span></td>
                <td data-label="Adres odzyskiwania">{employee.hasVerifiedRecoveryEmail ? "Zweryfikowany" : "Brak"}</td>
                <td data-label="Ostatnie logowanie">{dateLabel(employee.lastLoginAt)}</td><td data-label="Przydzielone firmy">{employee.leadCount}</td><td data-label="Uruchamianie OC">{employee.canExecuteOc ? "Dozwolone" : "Brak dostępu"}</td>
                <td><button type="button" className="lead-secondary team-manage-button" aria-expanded={expandedId === employee.userId} onClick={() => { setExpandedId(expandedId === employee.userId ? null : employee.userId); setPasswordDraft(""); setRecoveryEmailDraft(""); setPanelTab("tools"); }} aria-controls={`employee-settings-${employee.userId}`}>{expandedId === employee.userId ? "Zamknij" : "Zarządzaj"}</button></td>
              </tr>{expandedId === employee.userId && <tr><td className="team-edit-cell" colSpan={7}>
                <div className="team-edit-panel" id={`employee-settings-${employee.userId}`}>
                  <div className="team-edit-heading"><div><h3>{employee.username}</h3><p>Zarządzanie pracownikiem</p></div><span className={`team-status ${employee.status}`}>{employee.status === "active" ? "Konto aktywne" : "Konto wyłączone"}</span></div>
                  <div className="team-edit-tabs" aria-label="Sekcje zarządzania"><button type="button" className={panelTab === "tools" ? "is-active" : ""} aria-pressed={panelTab === "tools"} onClick={() => setPanelTab("tools")}>Dostęp do narzędzi</button><button type="button" className={panelTab === "account" ? "is-active" : ""} aria-pressed={panelTab === "account"} onClick={() => setPanelTab("account")}>Konto i hasło</button></div>
                  <div className="team-edit-content">
                  <div className="team-edit-view" inert={panelTab !== "tools"} aria-hidden={panelTab !== "tools"}><section className="team-edit-section team-tools-section" aria-label="Uprawnienia do narzędzi">
                    <div><h4>Uprawnienia do narzędzi</h4><p>Wybierz narzędzia, z których może korzystać pracownik. Każda zmiana wymaga potwierdzenia.</p></div>
                    {accessLoading ? <p>Wczytywanie uprawnień…</p> : accessError ? <div role="alert">{accessError} <button type="button" className="lead-secondary" onClick={() => setAccessRefresh((value) => value + 1)}>Spróbuj ponownie</button></div> : <div className="team-tool-list">{managedTools.map((tool) => <div className="team-tool-access" key={tool.id}><div><strong>{tool.name}</strong><p>{tool.description}</p></div><label className="team-access-toggle"><input type="checkbox" aria-label={`Dostęp: ${tool.name}`} checked={Boolean(access[tool.id]?.canExecute)} disabled={!access[tool.id] || busy || employee.status !== "active"} onChange={() => void changeAccess(employee, tool.id)} /><span>{access[tool.id]?.canExecute ? "Dozwolone" : "Brak dostępu"}</span></label></div>)}</div>}
                    <p>Wyniki OC są widoczne dla aktywnych pracowników; ich pobieranie wymaga osobnego uprawnienia.{employee.status !== "active" ? " Aby zmienić dostęp, najpierw aktywuj konto." : ""}</p>
                  </section></div>
                  <div className="team-edit-view team-account-sections" inert={panelTab !== "account"} aria-hidden={panelTab !== "account"}><section className="team-edit-section" aria-label="Ustawienia konta"><div><h4>Konto</h4><p>Zmiana statusu nie przenosi przypisanych leadów.</p></div><div className="team-account-actions">
                    <button type="button" className="lead-secondary" disabled={busy} onClick={() => void updateStatus(employee)}>{employee.status === "active" ? "Wyłącz konto" : "Aktywuj konto"}</button>
                    <button type="button" className="lead-secondary" disabled={busy || !employee.hasVerifiedRecoveryEmail} onClick={() => void sendResetLink(employee)}>Wyślij link do resetu</button>
                  </div>{!employee.hasVerifiedRecoveryEmail && <p>Link do resetu wymaga zweryfikowanego adresu odzyskiwania.</p>}</section>
                  <section className="team-edit-section" aria-label="Odzyskiwanie konta"><div><h4>Odzyskiwanie konta</h4><p>Ustaw adres odzyskiwania lub nowe hasło tymczasowe.</p></div><div className="team-recovery-grid">
                    <form className="team-password-form" onSubmit={(event) => void setRecoveryEmail(event, employee)}><label className="admin-field">Adres odzyskiwania<input type="email" autoComplete="email" maxLength={254} value={recoveryEmailDraft} onChange={(event) => setRecoveryEmailDraft(event.target.value)} required /></label><button className="lead-secondary" disabled={busy}>Ustaw adres i wyślij weryfikację</button></form>
                    <form className="team-password-form" onSubmit={(event) => void resetPassword(event, employee)}><label className="admin-field">Nowe hasło tymczasowe<input type="password" autoComplete="new-password" minLength={15} maxLength={1024} value={passwordDraft} onChange={(event) => setPasswordDraft(event.target.value)} required /></label><button className="lead-secondary" disabled={busy}>Resetuj hasło</button></form>
                  </div></section></div>
                  </div>
                </div>
              </td></tr>}</Fragment>)}
              {!loading && items.length === 0 && <tr><td colSpan={7}><div className="team-empty">Nie znaleziono pracowników. Dodaj konto lub zmień wyszukiwaną frazę.</div></td></tr>}
              {loading && <tr><td colSpan={7}><div className="team-empty">Pobieram listę pracowników…</div></td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  </div>;
}
