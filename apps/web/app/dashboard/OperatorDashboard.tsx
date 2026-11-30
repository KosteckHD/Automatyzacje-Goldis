import Link from "next/link";
import { useEffect, useState } from "react";
import { polishCount, uiLabels } from "../lib/ui-labels";
import { DashboardHeader, DashboardIcon, DashboardLink, DashboardTools, type DashboardToolAccess } from "./dashboard-ui";
import styles from "./role-dashboard.module.css";

type OperatorDashboardProps = DashboardToolAccess & {
  companies: { total: number; notContacted: number } | null;
  initialUnread: number;
};

const number = new Intl.NumberFormat("pl-PL");

export default function OperatorDashboard({
  companies, initialUnread, canRun, canDiscoverTools, canUseCommission,
}: OperatorDashboardProps) {
  const [unread, setUnread] = useState(initialUnread);

  useEffect(() => {
    function updateUnread(event: Event) {
      const count = (event as CustomEvent<unknown>).detail;
      if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0) setUnread(count);
    }

    window.addEventListener("goldis:notifications-count", updateUnread);
    return () => window.removeEventListener("goldis:notifications-count", updateUnread);
  }, []);

  return <div className={styles.content}>
    <DashboardHeader title="Przegląd operacji" canRun={canRun} />

    <div className={companies ? styles.overview : undefined}>
      {companies && <section className={styles.queue} aria-labelledby="operator-company-queue">
        <h2 id="operator-company-queue">Firmy do kontaktu</h2>
        {companies.total > 0 ? <>
          <p className={styles.queueCount}>
            <strong>{number.format(companies.notContacted)}</strong>
            <span>z {polishCount(companies.total, "przypisanej firmy", "przypisanych firm", "przypisanych firm")}</span>
          </p>
          <progress className={styles.queueProgress} value={companies.notContacted} max={companies.total} aria-hidden="true" />
          {companies.notContacted === 0 && <p className={styles.emptyQueue}>Kolejka pierwszego kontaktu jest pusta.</p>}
        </> : <p className={styles.emptyQueue}>Nie masz jeszcze przypisanych firm.</p>}

        <div className={styles.queueActions}>
          {companies.notContacted > 0 && <Link className={styles.openQueue} href="/my-results?contactStatus=not_contacted">
            Otwórz kolejkę <DashboardIcon name="arrow" />
          </Link>}
          <Link className={companies.notContacted > 0 ? styles.allCompanies : styles.openQueue} href="/my-results">
            {uiLabels.myCompanies}{companies.notContacted === 0 && <DashboardIcon name="arrow" />}
          </Link>
        </div>
      </section>}

      <section className={styles.inbox} aria-labelledby="operator-inbox">
        <h2 id="operator-inbox">Do sprawdzenia</h2>
        <DashboardLink href="/notifications" label={uiLabels.notifications} icon="bell" description={
          unread > 0
            ? polishCount(unread, "nieprzeczytane powiadomienie", "nieprzeczytane powiadomienia", "nieprzeczytanych powiadomień")
            : "Brak nieprzeczytanych"
        } />
        <DashboardLink href="/review" label="Moje korekty" icon="correction" description="Sprawdź status zgłoszonych korekt" />
      </section>
    </div>

    <DashboardTools canDiscoverTools={canDiscoverTools} canUseCommission={canUseCommission} />
  </div>;
}
