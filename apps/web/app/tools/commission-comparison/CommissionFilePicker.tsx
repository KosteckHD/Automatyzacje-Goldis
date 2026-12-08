"use client";

import { useState, type ChangeEvent, type Dispatch, type DragEvent, type SetStateAction } from "react";
import styles from "./workspace.module.css";

type Source = "CRM" | "ASF" | "WARTA";
type InspectionWarning = { code: string; sheet: string; row: number | null; field: string };
type InspectionReport = { rowCount: number; rejectedRowCount: number; dateFrom: string | null; dateTo: string | null; warnings: InspectionWarning[] };
type CommissionFile = { fileId: string; sourceType: Source | "DICTIONARY"; fileName: string; sizeBytes: number; uploadedAt: string; validationState: string; rowCount: number | null; inspectionReport?: InspectionReport };
const labels: Record<Source, string> = { CRM: "Lista polis CRM", ASF: "Raport ASF", WARTA: "Raport Warty" };
const dragType = "application/x-goldis-commission-file";

function displayFileName(name: string) {
  if (!/[ÃÅÄ]/.test(name)) return name;
  try {
    if ([...name].some((character) => character.charCodeAt(0) > 255)) return name;
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(name, (character) => character.charCodeAt(0)));
  } catch { return name; }
}

function warningText(warning: InspectionWarning) {
  const labels: Record<string, string> = {
    ROW_INCOMPLETE: "niepełny wiersz",
    POLICY_NUMBER_MISSING: "brak numeru polisy",
    INSURER_MISSING: "brak towarzystwa",
    CRM_DATE_INVALID: "nieprawidłowa data CRM",
    OFWCA_MISSING: "brak OFWCA; wiersz pozostaje w analizie jako nieustalony",
  };
  return `${labels[warning.code] ?? warning.code} · ${warning.sheet}${warning.row ? `, wiersz ${warning.row}` : ""}`;
}

export default function CommissionFilePicker({ files, selectedFiles, setSelectedFiles, uploadFiles, canExecute, uploading, csrfToken, onFileDeleted }: {
  files: CommissionFile[]; selectedFiles: string[]; setSelectedFiles: Dispatch<SetStateAction<string[]>>;
  uploadFiles: (source: Source, files: File[]) => Promise<void>; canExecute: boolean; uploading: string;
  csrfToken: string; onFileDeleted: (id: string) => void;
}) {
  const [dragOver, setDragOver] = useState<Source | null>(null);
  const [feedback, setFeedback] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<CommissionFile | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [fileType, setFileType] = useState<Source | "ALL">("ALL");
  const available = files.filter((file) => file.sourceType !== "DICTIONARY").map((file) => ({ ...file, fileName: displayFileName(file.fileName) }));
  const visibleFiles = fileType === "ALL" ? available : available.filter((file) => file.sourceType === fileType);
  const select = (id: string) => setSelectedFiles((ids) => ids.includes(id) ? ids : [...ids, id]);
  const remove = (id: string) => setSelectedFiles((ids) => ids.filter((value) => value !== id));
  async function deleteFile() {
    if (!deleteTarget || deleting) return;
    setDeleting(true); setDeleteError("");
    try {
      const response = await fetch(`/api/tools/commission-comparison/files/${encodeURIComponent(deleteTarget.fileId)}`, {
        method: "DELETE", credentials: "same-origin", headers: { "X-CSRF-Token": csrfToken },
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { message?: string };
        if (body.message === "COMMISSION_FILE_USED_BY_RUN") throw new Error("Ten plik został użyty w analizie i nie można go usunąć.");
        if (response.status === 403) throw new Error("Nie masz uprawnienia do usuwania plików lub sesja wygasła.");
        throw new Error("Nie udało się usunąć pliku. Odśwież listę i spróbuj ponownie.");
      }
      const deleted = deleteTarget;
      onFileDeleted(deleted.fileId); remove(deleted.fileId); setDeleteTarget(null);
      setFeedback(`Usunięto plik: ${deleted.fileName}.`);
    } catch (cause) { setDeleteError(cause instanceof Error ? cause.message : "Nie udało się usunąć pliku."); }
    finally { setDeleting(false); }
  }
  function prepareDelete(file: CommissionFile) { setDeleteTarget(file); setDeleteError(""); }
  function dragStart(event: DragEvent<HTMLElement>, file: CommissionFile) {
    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData(dragType, file.fileId);
  }
  function drop(event: DragEvent<HTMLElement>, source: Source) {
    event.preventDefault(); setDragOver(null);
    const id = event.dataTransfer.getData(dragType);
    const file = available.find((item) => item.fileId === id);
    if (!file) return;
    if (file.validationState !== "ready") { setFeedback("Ten plik nie przeszedł kontroli i nie można go dodać do analizy."); return; }
    if (file.sourceType !== source) { setFeedback(`${file.fileName} ma inny rodzaj. Przenieś go do pola ${labels[file.sourceType as Source]}.`); return; }
    select(file.fileId); setFeedback(`Dodano do analizy: ${file.fileName}.`);
  }
  return <>
    <div className={styles.uploadGrid}>{(["CRM", "ASF", "WARTA"] as Source[]).map((source) => {
      const selected = available.filter((file) => file.sourceType === source && selectedFiles.includes(file.fileId));
      return <section key={source} className={`${styles.uploadSlot} ${dragOver === source ? styles.uploadDropActive : ""}`} aria-label={`Pliki ${labels[source]} do analizy`} data-source={source}
        onDragOver={(event) => { if (Array.from(event.dataTransfer.types).includes(dragType)) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; setDragOver(source); } }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(null); }} onDrop={(event) => drop(event, source)}>
        <strong>{labels[source]}</strong>
        {selected.length ? <ul className={styles.selectedFileList}>{selected.map((file) => <li key={file.fileId}><span title={file.fileName}>{file.fileName}</span><button type="button" aria-label={`Usuń ${file.fileName} z analizy`} onClick={() => remove(file.fileId)}>Usuń</button></li>)}</ul>
          : <span>Przeciągnij plik z listy poniżej lub wybierz z komputera.</span>}
        <label className={styles.uploadButton}>{uploading === source ? "Wczytywanie…" : "Dodaj pliki .xlsx"}<input type="file" accept=".xlsx" multiple disabled={!canExecute || Boolean(uploading)} onChange={(event: ChangeEvent<HTMLInputElement>) => { void uploadFiles(source, Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }} /></label>
      </section>;
    })}</div>
    <p className={styles.fileHint}>Przeciągnij przesłany plik do odpowiedniego pola albo zaznacz go na liście. Możesz wybrać kilka plików.</p>
    <p className={styles.fileFeedback} role="status" aria-live="polite">{feedback}</p>
    {deleteTarget && <div className={styles.deleteConfirm} role="group" aria-label="Potwierdzenie usunięcia pliku">
      <p>Usunąć plik <strong>{deleteTarget.fileName}</strong>? Zostanie usunięty z listy przesłanych plików.</p>
      {deleteError && <p role="alert">{deleteError}</p>}
      <div><button type="button" onClick={() => setDeleteTarget(null)} disabled={deleting}>Anuluj</button><button type="button" onClick={() => void deleteFile()} disabled={deleting}>{deleting ? "Usuwam…" : "Potwierdź usunięcie"}</button></div>
    </div>}
    <div className={styles.fileFilter}><div className={styles.fileTypeTabs} role="group" aria-label="Filtr rodzaju plików">{([ ["ALL", "Wszystkie"], ["CRM", "CRM"], ["ASF", "ASF"], ["WARTA", "Warta"] ] as const).map(([type, label]) => <button type="button" key={type} className={fileType === type ? styles.fileTypeActive : ""} aria-pressed={fileType === type} onClick={() => setFileType(type)}>{label} <span>{type === "ALL" ? available.length : available.filter((file) => file.sourceType === type).length}</span></button>)}</div><span aria-live="polite">Widoczne: {visibleFiles.length} z {available.length}</span></div>
    {available.length > 0 && visibleFiles.length === 0 && <p className={styles.fileFilterEmpty}>Brak plików wybranego typu.</p>}
    <div className={`${styles.tableScroll} ${styles.fileTable}`}><table><thead><tr><th>Do analizy</th><th>Rodzaj</th><th>Plik i kontrola jakości</th><th>Rozmiar</th><th>Dodano</th>{canExecute && <th>Usuń plik</th>}</tr></thead><tbody>{visibleFiles.map((file) => { const report = file.inspectionReport; const warnings = report?.warnings ?? []; return <tr key={file.fileId} draggable={file.validationState === "ready"} onDragStart={(event) => dragStart(event, file)} data-file-id={file.fileId}><td><label className={styles.fileSelect}><input type="checkbox" aria-label={`Uwzględnij ${file.fileName}`} disabled={!canExecute || file.validationState !== "ready"} checked={selectedFiles.includes(file.fileId)} onChange={(event) => event.target.checked ? select(file.fileId) : remove(file.fileId)} /></label></td><td>{labels[file.sourceType as Source]}</td><td className={styles.fileName}>{file.fileName}<small>{file.validationState === "ready" ? `Gotowy · ${report?.rowCount ?? file.rowCount ?? 0} poprawnych wierszy` : "Odrzucony · nie można użyć w analizie"}{report?.dateFrom ? ` · daty ${report.dateFrom}–${report.dateTo}` : ""}{report && report.rejectedRowCount > 0 ? ` · pominięto ${report.rejectedRowCount}` : ""}</small>{warnings.length > 0 && <details><summary>Ostrzeżenia ({report?.rejectedRowCount ?? warnings.length})</summary><ul>{warnings.slice(0, 10).map((warning, index) => <li key={`${warning.code}-${warning.sheet}-${warning.row}-${index}`}>{warningText(warning)}</li>)}</ul></details>}</td><td>{(file.sizeBytes / 1048576).toFixed(2)} MB</td><td>{new Date(file.uploadedAt).toLocaleDateString("pl-PL")}</td>{canExecute && <td><button className={styles.deleteFileButton} type="button" aria-label={`Usuń plik ${file.fileName}`} onClick={() => prepareDelete(file)}>Usuń plik</button></td>}</tr>; })}</tbody></table></div>
    <ul className={styles.mobileFiles} aria-label="Pliki do analizy">{visibleFiles.map((file) => { const report = file.inspectionReport; const warnings = report?.warnings ?? []; return <li key={file.fileId}><label><input type="checkbox" aria-label={`Uwzględnij ${file.fileName}`} disabled={!canExecute || file.validationState !== "ready"} checked={selectedFiles.includes(file.fileId)} onChange={(event) => event.target.checked ? select(file.fileId) : remove(file.fileId)} /><span><strong>{labels[file.sourceType as Source]}</strong><span className={styles.fileName}>{file.fileName}</span><small>{(file.sizeBytes / 1048576).toFixed(2)} MB · dodano {new Date(file.uploadedAt).toLocaleDateString("pl-PL")}</small><small>{file.validationState === "ready" ? `Gotowy · ${report?.rowCount ?? file.rowCount ?? 0} poprawnych wierszy` : "Odrzucony · nie można użyć w analizie"}{report?.dateFrom ? ` · daty ${report.dateFrom}–${report.dateTo}` : ""}{report && report.rejectedRowCount > 0 ? ` · pominięto ${report.rejectedRowCount}` : ""}</small></span></label>{warnings.length > 0 && <details><summary>Ostrzeżenia ({report?.rejectedRowCount ?? warnings.length})</summary><ul>{warnings.slice(0, 10).map((warning, index) => <li key={`${warning.code}-${warning.sheet}-${warning.row}-${index}`}>{warningText(warning)}</li>)}</ul></details>}{canExecute && <button className={styles.deleteFileButton} type="button" aria-label={`Usuń plik ${file.fileName}`} onClick={() => prepareDelete(file)}>Usuń plik</button>}</li>; })}</ul>
  </>;
}
