import Link from "next/link";
import { uiLabels } from "../lib/ui-labels";
import styles from "./role-dashboard.module.css";

export type DashboardToolAccess = {
  canRun: boolean;
  canDiscoverTools: boolean;
  canUseCommission: boolean;
};

const iconPaths = {
  arrow: "M4 12h15m-6-6 6 6-6 6",
  bell: "M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Zm-8 12h4",
  correction: "M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6m-9 2 1-4 6-6a2 2 0 0 1 3 3l-6 6-4 1Z",
  automation: "M12 3v4m0 10v4M3 12h4m10 0h4M5.64 5.64l2.83 2.83m7.06 7.06 2.83 2.83m0-12.72-2.83 2.83m-7.06 7.06-2.83 2.83M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  commission: "M4 19h16M6 15V9m6 6V5m6 10v-4",
  people: "M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20m6-9a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm7-6.5a3.5 3.5 0 0 1 0 6.8m1 3.7h1.5a3 3 0 0 1 3 3V20",
  report: "M7 3h7l4 4v14H6V3h1Zm7 0v4h4M9 11h6m-6 4h6m-6 3h4",
  plus: "M12 5v14M5 12h14",
} as const;

export function DashboardIcon({ name }: { name: keyof typeof iconPaths }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={iconPaths[name]} />
  </svg>;
}

export function DashboardLink({ href, label, description, icon }: {
  href: string;
  label: string;
  description: string;
  icon: keyof typeof iconPaths;
}) {
  return <Link className={styles.rowLink} href={href}>
    <span className={styles.rowIcon}><DashboardIcon name={icon} /></span>
    <span className={styles.rowCopy}>
      <strong>{label}</strong>
      <span>{description}</span>
    </span>
    <span className={styles.rowArrow}><DashboardIcon name="arrow" /></span>
  </Link>;
}

export function DashboardHeader({ title, canRun }: { title: string; canRun: boolean }) {
  return <header className={styles.heading}>
    <h1>{title}</h1>
    {canRun && <Link className={styles.newCheck} href="/tools/oc-policy-verification">
      <DashboardIcon name="plus" /> Nowe sprawdzenie OC
    </Link>}
  </header>;
}

export function DashboardTools({ canDiscoverTools, canUseCommission }: Omit<DashboardToolAccess, "canRun">) {
  if (!canDiscoverTools && !canUseCommission) return null;

  return <section className={styles.tools} aria-labelledby="dashboard-tools">
    <h2 id="dashboard-tools">Narzędzia</h2>
    <div className={styles.toolLinks}>
      {canDiscoverTools && <DashboardLink href="/tools" label={uiLabels.automations} icon="automation" description="Otwórz katalog dostępnych narzędzi" />}
      {canUseCommission && <DashboardLink href="/tools/commission-comparison" label="Porównywarka prowizji" icon="commission" description="Porównaj pliki z rozliczeniami prowizji" />}
    </div>
  </section>;
}
