"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import LeadSidebar from "./leads/LeadSidebar";
import GoldToolbar from "./gold-toolbar";
import "./leads/leads.css";
import "./leads/platform-pages.css";

type Role = "admin" | "manager" | "operator" | "reviewer" | "auditor";
type Session = {
  role: Role;
  username?: string;
  userId?: string;
  tenantId?: string;
  csrfToken?: string;
  tools?: { toolId: string; canViewResults?: boolean; canDownloadResults?: boolean; canExecute?: boolean }[];
};

export const PlatformRoleContext = createContext<Role | undefined>(undefined);
const PlatformSessionContext = createContext<{
  session: Session | null | undefined;
  sessionError: string;
  retrySession: () => void;
  expireSession: () => void;
} | null>(null);

export function usePlatformSession() {
  const value = useContext(PlatformSessionContext);
  if (!value) throw new Error("PlatformRouteFrame is required");
  return value;
}

const legacyPaths = [
  "/account", "/admin", "/audit", "/imports", "/runs", "/review",
  "/submissions", "/tools", "/results/history", "/",
];
const framedPaths = [...legacyPaths, "/dashboard", "/my-results", "/leads", "/results", "/notifications"];

export default function PlatformRouteFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const section = framedPaths.find((path) => pathname === path || pathname.startsWith(`${path}/`));
  const legacy = section !== undefined && legacyPaths.includes(section);
  const [session, setSession] = useState<Session | null>();
  const [sessionError, setSessionError] = useState("");
  const [sessionRetry, setSessionRetry] = useState(0);
  const [sidebarExpanded, setSidebarExpanded] = useState(true);
  const sessionRequest = useRef<AbortController | null>(null);

  const retrySession = useCallback(() => setSessionRetry((value) => value + 1), []);
  const expireSession = useCallback(() => {
    sessionRequest.current?.abort();
    setSessionError("");
    setSession(null);
  }, []);

  useEffect(() => {
    if (!section) {
      setSession(undefined);
      return;
    }
    const controller = new AbortController();
    sessionRequest.current = controller;
    setSessionError("");
    fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) return null;
        if (!response.ok) throw new Error("Nie udało się sprawdzić sesji.");
        return await response.json() as Session;
      })
      .then((value) => { if (!controller.signal.aborted) setSession(value); })
      .catch(() => { if (!controller.signal.aborted) setSessionError("Nie udało się sprawdzić sesji. Spróbuj ponownie."); });
    return () => controller.abort();
  }, [section, sessionRetry]);

  if (!section) return <>{children}</>;
  if (session === undefined) return <main className="platform-session-loading" role={sessionError ? "alert" : "status"}>
    {sessionError ? <><p>{sessionError}</p><button type="button" onClick={retrySession}>Spróbuj ponownie</button></> : <p>Ładowanie strony…</p>}
  </main>;
  const role = session?.role;
  const authenticated = Boolean(role);
  const isRoleDashboard = section === "/dashboard" && (role === "manager" || role === "operator");
  const dashboardTools = section === "/dashboard" ? session?.tools : undefined;
  const canViewResults = dashboardTools?.some((tool) => tool.canViewResults && (!isRoleDashboard || tool.toolId === "oc-policy-verification"));

  return <div className={authenticated
    ? `lead-app-shell${legacy ? " legacy-platform-frame" : ""}${sidebarExpanded ? "" : " is-collapsed"}${isRoleDashboard ? " gold-role-dashboard-shell" : ""}`
    : "platform-route-frame"}>
    <div className="route-frame-sidebar-slot">
      {role && <LeadSidebar role={role} pathname={pathname} onExpandedChange={setSidebarExpanded}
        canViewResults={canViewResults} canDiscoverTools={dashboardTools && dashboardTools.length > 0} />}
    </div>
    <div className={authenticated ? (legacy ? "lead-main legacy-main" : "lead-main") : "route-frame-main"}>
      <div className="route-frame-toolbar-slot">
        {role && <GoldToolbar role={role} sessionUsername={session?.username ?? ""} onSessionExpired={expireSession}
          className={legacy ? "legacy-topbar" : undefined} />}
      </div>
      <PlatformSessionContext.Provider value={{ session, sessionError, retrySession, expireSession }}>
        <PlatformRoleContext.Provider value={role}>{children}</PlatformRoleContext.Provider>
      </PlatformSessionContext.Provider>
    </div>
  </div>;
}
