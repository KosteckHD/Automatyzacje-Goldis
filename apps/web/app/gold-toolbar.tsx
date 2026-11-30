"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import "./gold-toolbar.css";

type Notification = { id: string; title: string; message: string; href: string; createdAt: string; readAt: string | null; eventType: string };
function date(value: string) { const d = new Date(value); return Number.isNaN(d.getTime()) ? value : new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeStyle: "short" }).format(d); }

export default function GoldToolbar({ role, sessionUsername, onSessionExpired, className = "" }: { role?: string | null; sessionUsername?: string; onSessionExpired?: () => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [notificationError, setNotificationError] = useState("");
  const [busy, setBusy] = useState("");
  const [accountOpen, setAccountOpen] = useState(false);
  const [fetchedUsername, setFetchedUsername] = useState("");
  const username = sessionUsername ?? fetchedUsername;
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const popover = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const account = useRef<HTMLDivElement>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (sessionUsername !== undefined) return;
    const controller = new AbortController();
    fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(payload => { if (typeof payload?.username === "string") setFetchedUsername(payload.username); })
      .catch(() => {});
    return () => controller.abort();
  }, [sessionUsername]);
  useEffect(() => {
    if (!accountOpen) return;
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { setAccountOpen(false); accountTrigger.current?.focus(); } };
    const outside = (event: MouseEvent) => { if (!account.current?.contains(event.target as Node)) setAccountOpen(false); };
    document.addEventListener("keydown", key); document.addEventListener("mousedown", outside);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("mousedown", outside); };
  }, [accountOpen]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/notifications?limit=1", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(payload => { if (payload && Number.isSafeInteger(payload.unreadCount)) setUnread(payload.unreadCount); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const update = (event: Event) => { const count = (event as CustomEvent<unknown>).detail; if (typeof count === "number") setUnread(count); };
    window.addEventListener("goldis:notifications-count", update); return () => window.removeEventListener("goldis:notifications-count", update);
  }, []);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController(); setNotificationError("");
    fetch("/api/notifications?limit=50", { credentials: "same-origin", cache: "no-store", signal: controller.signal }).then(async response => {
      if (controller.signal.aborted) return;
      if (response.status === 401) { onSessionExpired?.(); setNotificationError("Sesja wygasła. Zaloguj się ponownie."); return; }
      if (!response.ok) throw new Error("Nie udało się pobrać powiadomień.");
      const payload = await response.json();
      if (controller.signal.aborted) return;
      setItems(payload.items); setUnread(payload.unreadCount);
      window.dispatchEvent(new CustomEvent("goldis:notifications-count", { detail: payload.unreadCount }));
    }).catch(cause => { if (!controller.signal.aborted) setNotificationError(cause instanceof Error ? cause.message : "Nie udało się pobrać powiadomień."); });
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); } };
    const outside = (event: MouseEvent) => { if (!popover.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("keydown", key); document.addEventListener("mousedown", outside);
    return () => { controller.abort(); document.removeEventListener("keydown", key); document.removeEventListener("mousedown", outside); };
  }, [open, onSessionExpired]);
  async function markRead(item: Notification) {
    if (item.readAt || busy) return;
    setBusy(item.id); setNotificationError("");
    try {
      const session = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
      if (session.status === 401) { onSessionExpired?.(); setNotificationError("Sesja wygasła. Zaloguj się ponownie."); return; }
      if (!session.ok) throw new Error("Nie udało się sprawdzić sesji.");
      const { csrfToken } = await session.json();
      const response = await fetch(`/api/notifications/${encodeURIComponent(item.id)}/read`, { method: "POST", credentials: "same-origin", keepalive: true, headers: { "X-CSRF-Token": csrfToken } });
      if (response.status === 401) { onSessionExpired?.(); setNotificationError("Sesja wygasła. Zaloguj się ponownie."); return; }
      if (!response.ok) throw new Error("Nie udało się oznaczyć powiadomienia.");
      const result = await response.json();
      setItems(current => current?.map(entry => entry.id === item.id ? { ...entry, readAt: result.readAt } : entry) ?? null);
      const count = Math.max(0, unread - 1); setUnread(count); window.dispatchEvent(new CustomEvent("goldis:notifications-count", { detail: count }));
    } catch (cause) { setNotificationError(cause instanceof Error ? cause.message : "Nie udało się oznaczyć powiadomienia."); }
    finally { setBusy(""); }
  }
  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true); setLogoutError("");
    try {
      const session = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
      if (session.status === 401) { window.location.assign("/"); return; }
      if (!session.ok) throw new Error("Nie udało się sprawdzić sesji.");
      const { csrfToken } = await session.json();
      if (typeof csrfToken !== "string" || !csrfToken) throw new Error("Nie udało się sprawdzić sesji.");
      const response = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", headers: { "X-CSRF-Token": csrfToken } });
      if (!response.ok && response.status !== 401) throw new Error("Nie udało się wylogować. Spróbuj ponownie.");
      window.location.assign("/");
    } catch (cause) {
      setLogoutError(cause instanceof Error ? cause.message : "Nie udało się wylogować. Spróbuj ponownie.");
      setLoggingOut(false);
    }
  }
  return <header className={`gold-toolbar ${className}`}>
    <div className="gold-notifications" ref={popover}>
      <button ref={trigger} type="button" className="gold-bell" aria-label="Powiadomienia" aria-expanded={open} aria-controls="dashboard-notifications" onClick={() => { setAccountOpen(false); setOpen(value => !value); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Zm-8 12h4" /></svg>
        <span>Powiadomienia</span>
        {unread > 0 && <b aria-label={`${unread} nieprzeczytanych`}>{unread > 99 ? "99+" : unread}</b>}
      </button>
      {open && <section id="dashboard-notifications" className="gold-notification-panel" aria-label="Powiadomienia">
        <h2>Powiadomienia</h2>
        <div className="gold-notification-scroll" tabIndex={0}>
          {notificationError && <p role="alert">{notificationError}</p>}
          {items === null ? (!notificationError && <p role="status">Wczytuję powiadomienia…</p>) : items.length ? items.map(item => <article className={item.readAt ? "" : "unread"} key={item.id}>
            <strong>{item.title}</strong><p>{item.message}</p><time>{date(item.createdAt)}</time>
            <div>
              <Link href={item.href} onNavigate={() => { setOpen(false); if (!item.readAt) void markRead(item); }}>Otwórz</Link>
              {!item.readAt && <button type="button" disabled={Boolean(busy)} onClick={() => void markRead(item)}>Oznacz jako przeczytane</button>}
            </div>
          </article>) : <p>Nie masz jeszcze powiadomień.</p>}
        </div>
        <Link className="gold-notification-footer" href="/notifications" onNavigate={() => setOpen(false)}>Wszystkie powiadomienia →</Link>
      </section>}
    </div>
    <div className="gold-account" ref={account}>
      <button ref={accountTrigger} type="button" className="gold-account-trigger" aria-label={username ? `Konto: ${username}` : "Menu konta"} aria-expanded={accountOpen} aria-controls="gold-account-menu" onClick={() => { setOpen(false); setAccountOpen(value => !value); }}>
        <span className="gold-avatar" aria-hidden="true">{username ? Array.from(username)[0].toLocaleUpperCase("pl-PL") : role === "admin" ? "A" : role === "manager" ? "M" : "P"}</span>
        {username && <span className="gold-account-name">{username}</span>}
        <svg className="gold-account-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {accountOpen && <div className="gold-account-menu" id="gold-account-menu">
        <Link href="/account" onNavigate={() => setAccountOpen(false)}>Moje konto</Link>
        <button type="button" onClick={() => void logout()} disabled={loggingOut}>{loggingOut ? "Wylogowywanie…" : "Wyloguj"}</button>
        {logoutError && <p role="alert">{logoutError}</p>}
      </div>}
    </div>
  </header>;
}
