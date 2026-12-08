import Link from "next/link";
import { uiLabels } from "../lib/ui-labels";
import { DashboardHeader, DashboardIcon, DashboardLink, DashboardTools, type DashboardToolAccess } from "./dashboard-ui";
import styles from "./role-dashboard.module.css";

export type TeamLeadMetrics = {
  assigned: number;
  notContacted: number;
  accepted: number;
};

type ManagerDashboardProps = DashboardToolAccess & {
  canView: boolean;
  availableCount: number | null;
  availabilityError: string;
  team: TeamLeadMetrics | null;
};

const number = new Intl.NumberFormat("pl-PL");

export default function ManagerDashboard({
  canView, canRun, canDiscoverTools, canUseCommission, availableCount, availabilityError, team,
}: ManagerDashboardProps) {
  return <div className={styles.content}>
    <DashboardHeader title="Przegląd menedżera" canRun={canRun} />

    <div className={canView ? styles.overview : undefined}>
      {canView && <section className={styles.queue} aria-labelledby="manager-company-pool">
        <h2 id="manager-company-pool">Firmy do przekazania</h2>
        <div role="status">
          {availableCount === null ? <p className={styles.emptyQueue}>
            {availabilityError || "Sprawdzam dostępność Twojej puli…"}
          </p> : <p className={styles.queueCount}>
            <strong>{number.format(availableCount)}</strong>
            <span>dostępnych w Twojej puli OC</span>
          </p>}
        </div>
        <div className={styles.queueActions}>
          <Link className={styles.openQueue} href="/results/oc-policy-verification">
            Otwórz pulę firm <DashboardIcon name="arrow" />
          </Link>
          <Link className={styles.allCompanies} href="/my-results">{uiLabels.myCompanies}</Link>
        </div>
      </section>}

      <section className={styles.inbox} aria-labelledby="manager-shortcuts">
        <h2 id="manager-shortcuts">Zarządzanie</h2>
        <DashboardLink href="/team" label="Pracownicy" icon="people" description="Przydziały i dostęp pracowników" />
        <DashboardLink href="/reports" label="Raporty" icon="report" description="Sprawdź wyniki pracy zespołu" />
        <DashboardLink href="/review" label="Weryfikacja danych" icon="correction" description="Rozpatrz zgłoszone korekty i konflikty" />
      </section>
    </div>

    {canView && team && <section className={styles.team} aria-labelledby="manager-team-metrics">
      <h2 id="manager-team-metrics">Firmy OC w organizacji</h2>
      <dl className={styles.teamMetrics}>
        <div><dt>Przydzielone</dt><dd>{number.format(team.assigned)}</dd></div>
        <div><dt>Przydzielone bez kontaktu</dt><dd>{number.format(team.notContacted)}</dd></div>
        <div><dt>Zaakceptowane oferty</dt><dd>{number.format(team.accepted)}</dd></div>
      </dl>
    </section>}

    <DashboardTools canDiscoverTools={canDiscoverTools} canUseCommission={canUseCommission} />
  </div>;
}
