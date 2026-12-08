"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { usePlatformSession } from "../platform-route-frame";
import SessionRequired from "../../components/ui/SessionRequired";
import "../leads/leads.css";
import "../leads/platform-pages.css";

type Notification = { id: string; eventType: "result_ready" | "action_required"; title: string; message: string; href: string; resultSetId: string; createdAt: string; readAt: string | null };
type Payload = { unreadCount: number; items: Notification[] };

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("pl-PL", { dateStyle: "long", timeStyle: "short" }).format(date);
}

export default function NotificationWorkspace() {
  const pathname = usePathname();
  const { session, sessionError, retrySession, expireSession } = usePlatformSession();
  const authenticated = Boolean(session);
  const csrfToken = session?.csrfToken ?? "";
  const [payload, setPayload] = useState<Payload | null>(null);
  const payloadRef = useRef(payload);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const pendingReads = useRef(new Set<string>());
  const loadController = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    const requestSignal = controller.signal;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/notifications?limit=50", { credentials: "same-origin", cache: "no-store", signal: requestSignal });
      const next = await response.json().catch(() => ({}));
      if (requestSignal.aborted) return;
      if (response.status === 401) { expireSession(); return; }
      if (!response.ok) throw new Error(typeof next.message === "string" ? next.message : "Nie udało się pobrać powiadomień.");
      payloadRef.current = next as Payload;
      setPayload(payloadRef.current);
      window.dispatchEvent(new CustomEvent("goldis:notifications-count", { detail: Number(next.unreadCount) || 0 }));
    } catch (cause) { if (!requestSignal.aborted) setError(cause instanceof Error ? cause.message : "Nie udało się pobrać powiadomień."); }
    finally { if (!requestSignal.aborted) setLoading(false); }
  }, [expireSession]);

  useEffect(() => {
    if (!authenticated) return;
    void load();
    return () => loadController.current?.abort();
  }, [authenticated, load]);

  async function markRead(item: Notification, quiet = false): Promise<boolean> {
    if (item.readAt || pendingReads.current.has(item.id)) return true;
    if (!csrfToken) return false;
    pendingReads.current.add(item.id);
    setBusyId(item.id); setError("");
    try {
      const response = await fetch(`/api/notifications/${encodeURIComponent(item.id)}/read`, {
        method: "POST", credentials: "same-origin", keepalive: true, headers: { "X-CSRF-Token": csrfToken },
      });
      if (response.status === 401) { expireSession(); return false; }
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof result.message === "string" ? result.message : "Nie udało się zapisać powiadomienia.");
      const readAt = typeof result.readAt === "string" ? result.readAt : new Date().toISOString();
      const current = payloadRef.current;
      if (!current) return true;
      const wasUnread = current.items.some((candidate) => candidate.id === item.id && !candidate.readAt);
      const unreadCount = Math.max(0, current.unreadCount - Number(wasUnread));
      payloadRef.current = { unreadCount, items: current.items.map((candidate) => candidate.id === item.id ? { ...candidate, readAt } : candidate) };
      setPayload(payloadRef.current);
      window.dispatchEvent(new CustomEvent("goldis:notifications-count", { detail: unreadCount }));
      return true;
    } catch (cause) { if (!quiet) setError(cause instanceof Error ? cause.message : "Nie udało się zapisać powiadomienia."); }
    finally { pendingReads.current.delete(item.id); setBusyId(""); }
    return false;
  }

  if (session === null) return <SessionRequired returnTo={pathname} title="Sesja wygasła" description="Zaloguj się ponownie, aby wrócić do powiadomień." />;
  if (!session && sessionError) return <main className="lead-auth-required"><h1>Nie udało się sprawdzić sesji</h1><p>{sessionError}</p><button className="lead-primary" type="button" onClick={retrySession}>Spróbuj ponownie</button></main>;
  if (!session) return <main className="lead-loading" role="status">Sprawdzam sesję…</main>;
  return <main className="lead-content platform-content">
        <div className="lead-page-heading"><div><p className="lead-overline">TWOJE KONTO <span>·</span> ALERTY OPERACYJNE</p><h1>Powiadomienia</h1><p>Informacje o uruchomionych przez Ciebie automatyzacjach. Inne osoby nie otrzymują Twoich alertów.</p></div>{payload && <span className="lead-count-tag">{payload.unreadCount} nieprzeczytanych</span>}</div>
        {error && <p className="lead-feedback" role="alert">{error}</p>}
        <section className="lead-panel platform-notifications-panel">
          <div className="lead-section-heading"><div><p className="lead-overline">CENTRUM POWIADOMIEŃ</p><h2>Ostatnie informacje</h2></div><button type="button" className="lead-secondary" disabled={loading} onClick={() => void load()}>Odśwież</button></div>
          {!payload ? (loading && <div className="platform-empty-line" role="status">Pobieram powiadomienia…</div>) : payload.items.length ? <div className="platform-notification-list">{payload.items.map((item) => <article key={item.id} className={`platform-notification-item${item.readAt ? " is-read" : " is-unread"}`}>
            <span className={`notification-mark ${item.eventType}`} aria-hidden="true">{item.eventType === "result_ready" ? "✓" : "!"}</span>
            <div className="notification-copy"><div className="notification-title-row"><h3>{item.title}</h3>{!item.readAt && <span>NOWE</span>}</div><p>{item.message}</p><small>{formatDate(item.createdAt)} · operacja {item.resultSetId.slice(0, 8)}</small></div>
            <div className="notification-actions"><Link className="lead-secondary" href={item.href} onNavigate={() => { if (!item.readAt) void markRead(item, true); }}>Otwórz</Link>{!item.readAt && <button type="button" className="notification-read-button" disabled={busyId === item.id} onClick={() => void markRead(item)}>{busyId === item.id ? "Zapisuję…" : "Oznacz jako przeczytane"}</button>}</div>
          </article>)}</div> : <div className="platform-empty-state"><span aria-hidden="true">◉</span><h2>Na razie jest spokojnie</h2><p>Gdy wynik będzie gotowy albo operacja będzie wymagała działania, powiadomienie pojawi się tutaj.</p><Link className="lead-inline-link" href="/dashboard">Wróć do przeglądu →</Link></div>}
        </section>
  </main>;
}
