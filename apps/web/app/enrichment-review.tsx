"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

type ReviewRow = {
  rowNumber: number;
  companyName: string;
  decisionMakerName: string | null;
  regonRaw: string;
  effectiveRegon: string | null;
  rowVersion: number;
  issues: string[];
  state: "conflict" | "correction_pending" | "validation_review" | "missing_regon" | "ready";
  correction: { correctionId: string; proposedRegon: string; status: "pending" | "approved" | "rejected"; reason: string; createdAt: string } | null;
  lookup: { status: string; reasonCode: string | null; providerName: string; providerVersion: string; checkedAt: string } | null;
  conflict: { reasonCode: string; candidateCount: number; createdAt: string } | null;
};

type ReviewData = {
  page: number;
  pageSize: number;
  totalRows: number;
  rows: ReviewRow[];
};

type EnrichmentJob = {
  id: string;
  batchId: string;
  status: "queued" | "processing" | "completed" | "partial" | "failed" | "cancelled";
  selectedCount: number;
  completedCount: number;
  excludedCount: number;
  failedCount: number;
  cancelledCount: number;
  version: number;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
};

type EnrichmentRuntimeHealth = {
  status: "ready" | "not_ready";
  available: boolean;
  worker: "disabled" | "ready" | "degraded" | "offline";
  provider: "disabled" | "configured" | "unknown";
  providerName: string | null;
  message: string;
};

const stateLabels: Record<ReviewRow["state"], string> = {
  conflict: "Konflikt podmiotu",
  correction_pending: "Korekta oczekuje",
  validation_review: "Dane do sprawdzenia",
  missing_regon: "Brak REGON-u",
  ready: "Gotowy",
};

const lookupLabels: Record<string, string> = {
  matched: "Dopasowano",
  not_found: "Brak wyniku",
  ambiguous: "Wiele możliwych wyników",
  manual_review: "Wymaga kontroli",
  unavailable: "Rejestr niedostępny",
};

const conflictLabels: Record<string, string> = {
  INVALID_NIP: "NIP ma nieprawidłowy format lub sumę kontrolną.",
  INVALID_REGON: "REGON ma nieprawidłowy format.",
  IDENTIFIER_MISSING: "Brakuje wspólnego, poprawnego identyfikatora firmy.",
  SOURCE_NAME_MISSING: "Brakuje nazwy firmy w źródle.",
  CANONICAL_IDENTITY_INVALID: "Zapisana grupa ma nieprawidłowy identyfikator.",
  SAME_NIP_DIFFERENT_REGON: "Ten sam NIP wskazuje różne numery REGON.",
  SAME_REGON_DIFFERENT_NIP: "Ten sam REGON wskazuje różne numery NIP.",
  NAME_MISMATCH: "Identyfikator pasuje, ale nazwa firmy jest inna.",
  MULTIPLE_CANONICAL_MATCHES: "W bazie istnieje więcej niż jedna pasująca grupa.",
  SOURCE_LINK_MISMATCH: "Powiązanie źródła z grupą wymaga ręcznej kontroli.",
};

const jobStatusLabels: Record<EnrichmentJob["status"], string> = {
  queued: "Oczekuje na workera",
  processing: "W trakcie",
  completed: "Zakończono",
  partial: "Zakończono częściowo",
  failed: "Nie udało się wykonać",
  cancelled: "Anulowano",
};

const runtimeStatusLabels: Record<EnrichmentRuntimeHealth["worker"], string> = {
  disabled: "worker działa, lookup wyłączony",
  ready: "worker działa",
  degraded: "worker wymaga uwagi",
  offline: "worker nie odpowiada",
};

const providerLabels: Record<string, string> = {
  "mf-vat": "MF VAT — wykaz podatników VAT",
  "gus-bir": "GUS BIR — rejestr REGON",
};

const providerCoverage: Record<string, string> = {
  "mf-vat": "Wykaz MF obejmuje podmioty ujęte w wykazie VAT; brak wyniku nie dowodzi, że firma nie istnieje.",
  "gus-bir": "GUS BIR wyszukuje w rejestrze REGON po NIP; produkcyjne użycie wymaga klucza wydanego przez GUS.",
};

const jobReasonLabels: Record<string, string> = {
  PROVIDER_UNCONFIGURED: "Dostawca rejestru nie jest skonfigurowany.",
  ROW_VERSION_CHANGED: "Wiersz zmienił się przed rozpoczęciem sprawdzania.",
  ROW_NO_LONGER_ELIGIBLE: "Dane wiersza zmieniły się w trakcie sprawdzania.",
  CORRECTION_PENDING: "Najpierw rozstrzygnij oczekującą korektę.",
  GROUPING_CONFLICT: "Najpierw rozstrzygnij konflikt podmiotu.",
  RUN_EXISTS: "Wiersz należy już do zadania automatyzacji.",
  REGON_PRESENT: "Wiersz ma już REGON.",
  REGON_REQUIRES_REVIEW: "Format REGON-u wymaga ręcznej kontroli.",
  NIP_INVALID: "NIP wymaga poprawy przed wyszukiwaniem.",
  RATE_LIMITED: "Dostawca ograniczył liczbę zapytań; zadanie ponowi próbę po wskazanym czasie.",
  REGISTRY_PROVIDER_UNAVAILABLE: "Dostawca rejestru jest chwilowo niedostępny; zadanie oczekuje na ponowienie.",
};

function jobSelectionStorageKey(batchId: string): string {
  return `goldis.enrichment.selected-job.${batchId}`;
}

function readStoredJobSelection(batchId: string): string | null {
  try { return window.sessionStorage.getItem(jobSelectionStorageKey(batchId)); }
  catch { return null; }
}

function storeJobSelection(batchId: string, jobId: string): void {
  try { window.sessionStorage.setItem(jobSelectionStorageKey(batchId), jobId); }
  catch { /* The server remains the source of job state when storage is unavailable. */ }
}

function CorrectionProposal({ row, batchId, csrfToken, onUnauthorized, onConflict, onSubmitted }: {
  row: ReviewRow;
  batchId: string;
  csrfToken: string;
  onUnauthorized: () => void;
  onConflict: () => void;
  onSubmitted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [regon, setRegon] = useState("");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!csrfToken || pending) return;
    setPending(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/imports/${batchId}/rows/${row.rowNumber}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({ proposedRegon: regon, reason, expectedVersion: row.rowVersion }),
      });
      const payload = await response.json().catch(() => ({})) as { message?: string };
      if (response.status === 401) { onUnauthorized(); return; }
      if (response.status === 409) {
        setOpen(false);
        onConflict();
        onSubmitted();
        return;
      }
      if (!response.ok) throw new Error(payload.message || "Nie udało się zapisać propozycji korekty.");
      setMessage("Propozycja została zapisana do kontroli. Nie zmienia jeszcze wartości używanej przez zadania.");
      setRegon("");
      setReason("");
      setOpen(false);
      onSubmitted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Nie udało się zapisać propozycji korekty.");
    } finally {
      setPending(false);
    }
  }

  if (row.correction?.status === "pending") return <p className="review-note">Propozycja {row.correction.proposedRegon} oczekuje na rozstrzygnięcie. Powód: {row.correction.reason} <a href={`/review?batchId=${encodeURIComponent(batchId)}&toolId=oc-policy-verification`}>Zobacz moje korekty</a></p>;

  return <div className="correction-action">
    {row.correction && <p className="review-note">Ostatnia propozycja: {row.correction.proposedRegon} · {row.correction.status === "approved" ? "zatwierdzona" : "odrzucona"}. {row.correction.reason}</p>}
    {message && <p className="review-success" role="status">{message}</p>}
    {!open ? <button className="review-button" type="button" onClick={() => setOpen(true)}>Zaproponuj korektę</button> : <form className="correction-form" onSubmit={submit}>
      <label>Proponowany REGON<input aria-label={`Proponowany REGON dla wiersza ${row.rowNumber}`} inputMode="numeric" autoComplete="off" pattern="[0-9]{9}([0-9]{5})?" maxLength={14} value={regon} onChange={(event) => setRegon(event.target.value.replace(/\D/g, "").slice(0, 14))} required /></label>
      <label>Powód<textarea value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} maxLength={1000} rows={2} required /></label>
      <div className="review-actions"><button type="submit" disabled={pending || !csrfToken}>{pending ? "Zapisywanie…" : "Zapisz propozycję"}</button><button type="button" className="quiet-button" onClick={() => setOpen(false)} disabled={pending}>Anuluj</button></div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>}
  </div>;
}

export default function EnrichmentReviewPanel({ batchId, csrfToken, canStart, onUnauthorized }: { batchId: string; csrfToken: string; canStart: boolean; onUnauthorized: () => void }) {
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [data, setData] = useState<ReviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [jobs, setJobs] = useState<EnrichmentJob[]>([]);
  const [selectedJobId, setSelectedJobId] = useState("");
  const [count, setCount] = useState("");
  const lastJobProgress = useRef("");
  const pendingRequest = useRef<{ count: number; idempotencyKey: string } | null>(null);
  const [jobRefreshKey, setJobRefreshKey] = useState(0);
  const [jobBusy, setJobBusy] = useState(false);
  const [jobError, setJobError] = useState("");
  const [jobNotice, setJobNotice] = useState("");
  const [correctionNotice, setCorrectionNotice] = useState("");
  const [runtimeHealth, setRuntimeHealth] = useState<EnrichmentRuntimeHealth | null>(null);
  const [runtimeHealthUnavailable, setRuntimeHealthUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    fetch(`/api/imports/${batchId}/enrichment?page=${page}&missingOnly=1`, { credentials: "same-origin" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({})) as ReviewData & { message?: string };
        if (response.status === 401) { onUnauthorized(); return; }
        if (!response.ok) throw new Error(payload.message || "Nie udało się pobrać statusu REGON.");
        if (!active) return;
        const lastPage = Math.max(1, Math.ceil(payload.totalRows / payload.pageSize));
        if (page > lastPage) setPage(lastPage);
        else setData(payload);
      })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Nie udało się pobrać statusu REGON."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [batchId, page, refreshKey, onUnauthorized]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const response = await fetch("/api/health/enrichment", { credentials: "same-origin", signal: controller.signal });
        const payload = await response.json().catch(() => null) as EnrichmentRuntimeHealth | null;
        if (!payload || typeof payload.message !== "string"
          || !["disabled", "ready", "degraded", "offline"].includes(payload.worker)
          || !["disabled", "configured", "unknown"].includes(payload.provider)
          || !(payload.providerName === null || typeof payload.providerName === "string")) {
          throw new Error("ENRICHMENT_HEALTH_INVALID");
        }
        if (active) {
          setRuntimeHealth((previous) => previous
            && previous.worker === payload.worker && previous.provider === payload.provider
            && previous.providerName === payload.providerName && previous.message === payload.message
            ? previous : payload);
          setRuntimeHealthUnavailable(false);
        }
      } catch {
        if (active && !controller.signal.aborted) setRuntimeHealthUnavailable(true);
      } finally {
        if (active) timer = setTimeout(() => void refresh(), 15_000);
      }
    };
    void refresh();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      controller.abort();
    };
  }, []);

  useEffect(() => {
    let active = true;
    let running = false;
    let timer: number | undefined;
    let controller: AbortController | undefined;
    const loadJobs = async () => {
      if (!active || running) return;
      running = true;
      controller = new AbortController();
      try {
        const response = await fetch(`/api/imports/${batchId}/enrichment-jobs`, { credentials: "same-origin", signal: controller.signal });
        const payload = await response.json().catch(() => ({})) as { items?: EnrichmentJob[]; message?: string };
        if (response.status === 401) { onUnauthorized(); return; }
        if (!response.ok) throw new Error(payload.message || "Nie udało się pobrać zadań rejestru.");
        const nextJobs = payload.items ?? [];
        if (!active) return;
        setJobs(nextJobs);
        setJobError("");
        const savedSelection = readStoredJobSelection(batchId);
        const selected = nextJobs.find((job) => job.id === selectedJobId)
          ?? nextJobs.find((job) => job.id === savedSelection)
          ?? nextJobs[0];
        if (selected && selected.id !== selectedJobId) {
          setSelectedJobId(selected.id);
          storeJobSelection(batchId, selected.id);
        }
        const progress = nextJobs.map(({ id, status, completedCount }) => `${id}:${status}:${completedCount}`).join(",");
        if (progress !== lastJobProgress.current) {
          lastJobProgress.current = progress;
          setRefreshKey((value) => value + 1);
        }
      } catch (cause) {
        if (active && !(cause instanceof DOMException && cause.name === "AbortError")) {
          setJobError(cause instanceof Error ? cause.message : "Nie udało się pobrać zadań rejestru.");
        }
      } finally {
        running = false;
        if (active) timer = window.setTimeout(() => void loadJobs(), 4000);
      }
    };
    void loadJobs();
    return () => { active = false; if (timer !== undefined) window.clearTimeout(timer); controller?.abort(); };
  }, [batchId, jobRefreshKey, selectedJobId, onUnauthorized]);

  function selectJob(jobId: string) {
    setSelectedJobId(jobId);
    storeJobSelection(batchId, jobId);
  }

  async function startEnrichmentJob(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const requestedCount = Number(count);
    if (!canStart || !csrfToken || jobBusy || !Number.isSafeInteger(requestedCount)
      || requestedCount < 1 || requestedCount > maxCount) return;
    const request = pendingRequest.current?.count === requestedCount
      ? pendingRequest.current
      : { count: requestedCount, idempotencyKey: crypto.randomUUID() };
    pendingRequest.current = request;
    setJobBusy(true);
    setJobError("");
    setJobNotice("");
    try {
      const response = await fetch(`/api/imports/${batchId}/enrichment-jobs`, {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify(request),
      });
      const payload = await response.json().catch(() => ({})) as EnrichmentJob & { message?: string };
      if (response.status === 401) { onUnauthorized(); return; }
      if (response.status < 500) pendingRequest.current = null;
      if (!response.ok) throw new Error(payload.message || "Nie udało się uruchomić zadania rejestru.");
      setJobNotice(`Wiersze dodane do sprawdzenia: ${payload.selectedCount}.`);
      selectJob(payload.id);
      setJobRefreshKey((value) => value + 1);
    } catch (cause) {
      setJobError(cause instanceof Error ? cause.message : "Nie udało się uruchomić zadania rejestru.");
    } finally {
      setJobBusy(false);
    }
  }

  async function cancelEnrichmentJob(job: EnrichmentJob) {
    if (!csrfToken || jobBusy) return;
    setJobBusy(true);
    setJobError("");
    setJobNotice("");
    try {
      const response = await fetch(`/api/enrichment-jobs/${job.id}/cancel`, {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({ expectedVersion: job.version }),
      });
      const payload = await response.json().catch(() => ({})) as { message?: string };
      if (response.status === 401) { onUnauthorized(); return; }
      if (response.status === 409) {
        setJobNotice("Zadanie zmieniło się w innej karcie. Odświeżam zapisany stan; nie wysyłam ponownie anulowania.");
        setJobRefreshKey((value) => value + 1);
        return;
      }
      if (!response.ok) throw new Error(payload.message || "Nie udało się anulować zadania.");
      setJobNotice("Zadanie anulowano. Zapisane wyniki pozostają bez zmian.");
      setJobRefreshKey((value) => value + 1);
    } catch (cause) {
      setJobError(cause instanceof Error ? cause.message : "Nie udało się anulować zadania.");
    } finally {
      setJobBusy(false);
    }
  }

  const maxCount = Math.min(500, data?.totalRows ?? 0);
  const canSubmit = maxCount > 0 && !loading && !error && !jobBusy
    && Number.isSafeInteger(Number(count)) && Number(count) >= 1 && Number(count) <= maxCount;
  const nextPageAvailable = Boolean(data && page * data.pageSize < data.totalRows);
  const selectedJob = jobs.find((job) => job.id === selectedJobId) ?? jobs[0];

  return <section className="result-section enrichment-section" aria-labelledby="enrichment-title">
    <div className="section-head"><div><h2 id="enrichment-title">Firmy bez REGON-u</h2></div></div>
    <p className="enrichment-intro">Goldis wybierze kolejne wiersze z poprawnym NIP-em i pustym REGON-em.</p>
    {correctionNotice && <p className="review-conflict" role="status">{correctionNotice}</p>}
    <div className="enrichment-job-panel" aria-label="Trwałe zadania rejestru">
      <div className="section-head"><h3>Wyszukiwanie REGON-u</h3><button className="review-button" type="button" onClick={() => setJobRefreshKey((value) => value + 1)}>Odśwież status</button></div>
      <div className="enrichment-runtime-status" data-state={runtimeHealthUnavailable || runtimeHealth?.worker === "offline" || runtimeHealth?.worker === "degraded" || runtimeHealth?.provider === "unknown" ? "warning" : runtimeHealth?.provider === "configured" ? "ready" : "disabled"} role="status" aria-live="polite">
        <strong>{runtimeHealthUnavailable ? "Status rejestru jest chwilowo niedostępny." : runtimeHealth ? runtimeStatusLabels[runtimeHealth.worker] : "Odczytuję status workera…"}</strong>
        {runtimeHealth && !runtimeHealthUnavailable && <span>Dostawca: {runtimeHealth.providerName ? providerLabels[runtimeHealth.providerName] ?? runtimeHealth.providerName : runtimeHealth.provider === "disabled" ? "wyłączony" : "status konfiguracji niedostępny"}</span>}
        {!runtimeHealthUnavailable && runtimeHealth?.providerName && providerCoverage[runtimeHealth.providerName] && <span className="enrichment-provider-coverage">{providerCoverage[runtimeHealth.providerName]}</span>}
        {runtimeHealth?.worker === "offline" || runtimeHealth?.worker === "degraded" ? <span>{runtimeHealth.message}</span> : null}
      </div>
      {canStart && maxCount > 0 && <form className="enrichment-job-form" onSubmit={(event) => void startEnrichmentJob(event)}>
        <label>Liczba wierszy do uzupełnienia
          <input type="number" min="1" max={maxCount} step="1" value={count} onChange={(event) => setCount(event.target.value)} required />
        </label>
        <button type="submit" disabled={!canSubmit || !csrfToken}>{jobBusy ? "Zapisywanie…" : "Uzupełnij REGON"}</button>
      </form>}
      {jobError && <p className="error" role="alert">{jobError}</p>}
      {jobNotice && <p className="enrichment-job-notice" role="status">{jobNotice}</p>}
      {selectedJob && <div className="enrichment-job-state" aria-live="polite">
        <div className="section-head">
          <div>
            <strong>{jobStatusLabels[selectedJob.status]}</strong>
            <small className="review-subline">Sprawdzone: {selectedJob.completedCount} z {selectedJob.selectedCount}
              {selectedJob.failedCount > 0 && ` · Błędy: ${selectedJob.failedCount}`}
              {selectedJob.excludedCount > 0 && ` · Pominięte: ${selectedJob.excludedCount}`}
            </small>
          </div>
          {canStart && ["queued", "processing"].includes(selectedJob.status) && <button className="review-button" type="button" disabled={jobBusy} onClick={() => void cancelEnrichmentJob(selectedJob)}>Anuluj zadanie</button>}
        </div>
        {selectedJob.errorCode && <p className="review-conflict">{jobReasonLabels[selectedJob.errorCode] ?? selectedJob.errorCode}</p>}
        {jobs.length > 1 && <details>
          <summary>Historia zadań</summary>
          <nav className="enrichment-job-history" aria-label="Historia zadań rejestru">
            {jobs.map((job) => <button key={job.id} type="button" aria-pressed={job.id === selectedJob.id} onClick={() => selectJob(job.id)}>{jobStatusLabels[job.status]} · {new Date(job.createdAt).toLocaleString("pl-PL", { timeZone: "Europe/Warsaw" })}</button>)}
          </nav>
        </details>}
      </div>}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {loading && <p className="review-loading" role="status">Pobieram wiersze bez REGON-u…</p>}
    {data && !loading && <>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Wiersze bez REGON-u"><table className="enrichment-table"><thead><tr><th>Wiersz / firma</th><th>REGON z Excela</th><th>Status</th><th>Korekta operatora</th></tr></thead><tbody>
        {data.rows.map((row) => <tr key={row.rowNumber}>
          <td><strong>{row.companyName}</strong><small className="review-subline">Wiersz {row.rowNumber}{row.decisionMakerName ? ` · ${row.decisionMakerName}` : ""}</small></td>
          <td className="mono">{row.regonRaw || "—"}</td>
          <td><span className={`pill ${row.state === "ready" ? "good" : "warn"}`}>{stateLabels[row.state]}</span>
            {row.lookup && <small className="review-subline">{lookupLabels[row.lookup.status] ?? row.lookup.status} · {row.lookup.providerName}{row.lookup.reasonCode ? ` · ${row.lookup.reasonCode}` : ""}</small>}
            {row.conflict && <small className="review-conflict">{conflictLabels[row.conflict.reasonCode] ?? "Nierozpoznany konflikt podmiotu."} ({row.conflict.candidateCount} dopas.)</small>}
            {row.issues.map((issue) => <small className="review-subline" key={issue}>{issue}</small>)}
          </td>
          <td><CorrectionProposal row={row} batchId={batchId} csrfToken={csrfToken} onUnauthorized={onUnauthorized} onConflict={() => setCorrectionNotice("Wiersz zmienił się od czasu odczytu. Odświeżyłem dane; sprawdź nową wartość przed ponowną propozycją.")} onSubmitted={() => setRefreshKey((value) => value + 1)} /></td>
        </tr>)}
        {data.rows.length === 0 && <tr><td colSpan={4}>W tym imporcie nie ma wierszy bez REGON-u.</td></tr>}
      </tbody></table></div>
      <div className="review-pagination"><span>Strona {page} · {data.totalRows.toLocaleString("pl-PL")} wierszy bez REGON-u</span><div><button type="button" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Poprzednia</button><button type="button" disabled={!nextPageAvailable} onClick={() => setPage((value) => value + 1)}>Następna</button></div></div>
    </>}
  </section>;
}
