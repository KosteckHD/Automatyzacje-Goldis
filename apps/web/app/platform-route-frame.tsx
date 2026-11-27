"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import LeadSidebar from "./leads/LeadSidebar";
import GoldToolbar from "./gold-toolbar";
import "./leads/leads.css";
import "./leads/platform-pages.css";

type Role = "admin" | "manager" | "operator" | "reviewer" | "auditor";
type Session = { role?: Role; username?: string };

const framedPaths = [
  "/account", "/admin", "/audit", "/imports", "/runs", "/review",
  "/submissions", "/tools", "/results/history", "/",
];

function sectionFor(pathname: string) {
  return framedPaths.find((path) => pathname === path || pathname.startsWith(`${path}/`)) ?? "";
}

export default function PlatformRouteFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const section = sectionFor(pathname);
  const [session, setSession] = useState<Session | null>(null);
  const [checked, setChecked] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(true);

  useEffect(() => {
    if (!section) return;
    let active = true;
    fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => response.ok ? response.json() as Promise<Session> : null)
      .then((value) => { if (active) setSession(value); })
      .catch(() => { if (active) setSession(null); })
      .finally(() => { if (active) setChecked(true); });
    return () => { active = false; };
  }, [section]);

  if (!section || !checked || !session?.role) return <>{children}</>;
  return <div className={`lead-app-shell legacy-platform-frame${sidebarExpanded ? "" : " is-collapsed"}`}>
    <LeadSidebar role={session.role} pathname={pathname} onExpandedChange={setSidebarExpanded} />
    <div className="lead-main legacy-main">
      <GoldToolbar role={session.role} className="legacy-topbar" />
      {children}
    </div>
  </div>;
}
