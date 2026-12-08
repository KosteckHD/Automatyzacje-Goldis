"use client";

import { useEffect, useRef, useState } from "react";

type ExportJob = { id: string; status: string };
type ExportStatus = ExportJob & {
  reason: string | null;
  total: number;
  processed: number;
  exported: number;
  skipped: { ordinal: number; registration: string | null; status: string; fields: string[] | null }[];
};

const reasons: Record<string, string> = {
  missing_registration: "Brak lub nieprawidłowa rejestracja", duplicate: "Powtórzona rejestracja",
  not_found: "Nie znaleziono pojazdu", registration_mismatch: "Portal zwrócił inną rejestrację",
  incomplete: "Brak danych lub nieprawidłowa wartość",
  configuration: "Brak konfiguracji eAgent", portal_unavailable: "Nie udało się odczytać danych z eAgent",
  portal_authentication_failed: "Nie udało się zalogować do eAgent. Po błędzie kolejka robi 5 minut przerwy.",
  publication_failed: "Nie udało się przygotować XLSX", source_unavailable: "Utracono dostęp do wyniku OC",
  checkpoint_failed: "Nie udało się zapisać postępu eksportu",
  worker_interrupted: "Przerwano pracę po ponowieniach", queue_timeout: "Przekroczono czas oczekiwania na uruchomienie",
};
const fields: Record<string, string> = {
  registration: "rejestracja", vehicleType: "rodzaj pojazdu", make: "marka", model: "model",
  vin: "VIN", productionYear: "rok produkcji", engineCapacity: "pojemność silnika", payload: "ładowność",
};
const statusNames: Record<string, string> = {
  queued: "W kolejce", running: "W trakcie", paused: "Wstrzymano",
  ready: "Plik gotowy", empty: "Brak pojazdów spełniających warunki eksportu",
};

export default function PzuVehicleExport({ leadId, runId, csrfToken, canExecute, onUnauthorized }: {
  leadId: string; runId: string; csrfToken: string; canExecute: boolean; onUnauthorized: () => void;
}) {
  const path = `/api/leads/${encodeURIComponent(leadId)}/snapshots/${encodeURIComponent(runId)}/vehicles/pzu-exports`;
  const [enabled, setEnabled] = useState(false);
  const [jobId, setJobId] = useState("");
  const [job, setJob] = useState<ExportStatus>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestKey = useRef("");

  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]);
        const response = await fetch(path, { cache: "no-store", signal });
        if (response.status === 401) return onUnauthorized();
        if (response.status === 403 || response.status === 404) {
          setError("Eksport PZU jest niedostępny.");
          return;
        }
        if (!response.ok) throw new Error();
        const state = await response.json() as { enabled: boolean; jobs: ExportJob[] };
        if (abort.signal.aborted) return;
        setError("");
        setEnabled(state.enabled);
        setJobId(state.jobs[0]?.id ?? "");
      } catch {
        if (abort.signal.aborted) return;
        setError("Nie udało się pobrać stanu eksportu PZU.");
        timer = setTimeout(() => void load(), 5000);
      }
    };
    void load();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [path, onUnauthorized]);

  useEffect(() => {
    if (!jobId) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]);
        const response = await fetch(`${path}/${jobId}`, { cache: "no-store", signal });
        if (response.status === 401) return onUnauthorized();
        if (response.status === 403 || response.status === 404) {
          setJob(undefined);
          setError("Eksport PZU jest niedostępny.");
          return;
        }
        if (!response.ok) throw new Error();
        const data = await response.json() as ExportStatus;
        if (abort.signal.aborted) return;
        setJob(data);
        setError("");
        if (data.status === "queued" || data.status === "running") timer = setTimeout(() => void poll(), 2500);
      } catch {
        if (abort.signal.aborted) return;
        setError("Nie udało się odświeżyć stanu eksportu PZU.");
        timer = setTimeout(() => void poll(), 5000);
      }
    };
    void poll();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [path, jobId, revision, onUnauthorized]);

  async function submit(resume: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    if (!resume && !requestKey.current) requestKey.current = crypto.randomUUID();
    try {
      const response = await fetch(resume ? `${path}/${jobId}/resume` : path, {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify(resume ? {} : { requestKey: requestKey.current }),
      });
      if (response.status === 401) return onUnauthorized();
      if (!response.ok) throw new Error();
      const data = await response.json() as ExportJob;
      requestKey.current = "";
      setJob(undefined);
      setJobId(data.id);
      setRevision((value) => value + 1);
    } catch { setError("Nie udało się uruchomić eksportu PZU."); }
    finally { setBusy(false); }
  }

  const active = job?.status === "queued" || job?.status === "running" || (jobId && !job);
  if (!enabled && !jobId && !error) return null;
  return <div className="lead-vehicle-pzu">
    {enabled && canExecute && !active && (job?.status === "paused"
      ? <button className="lead-secondary" type="button" disabled={busy} onClick={() => void submit(true)}>Wznów eksport PZU</button>
      : <button className="lead-secondary" type="button" disabled={busy} onClick={() => void submit(false)}>Eksport PZU</button>)}
    {!!error && <p role="alert">{error}</p>}
    {job && <>
      <p role="status">{statusNames[job.status]} · Rozpatrzone auta {job.processed} / {job.total}
        {job.reason && ` · ${reasons[job.reason] ?? job.reason}`}</p>
      {job.status === "ready" && <a className="lead-secondary" href={`${path}/${job.id}/workbook`}>Pobierz XLSX PZU ({job.exported})</a>}
      {!!job.skipped.length && <details>
        <summary>Pominięte pozycje ({job.skipped.length})</summary>
        <ul>{job.skipped.map((item, index) => <li key={index}>
          {item.registration || `Pozycja ${item.ordinal}`} – {reasons[item.status]}
          {!!item.fields?.length && ` (${item.fields.map((field) => fields[field] ?? field).join(", ")})`}
        </li>)}</ul>
      </details>}
    </>}
  </div>;
}
