import { useEffect, useRef, useState } from "react";
import { polishCount } from "../../lib/ui-labels";

type SavedImport = { id: string; fileName: string; totalRows: number; createdAt: string };
type ImportPage = { items: SavedImport[]; nextCursor: string | null };

export const savedImportDragType = "application/x-goldis-oc-import";

export function savedImportHref(id: string) {
  return `/tools/oc-policy-verification?import=${encodeURIComponent(id)}&step=validation`;
}

const importDate = new Intl.DateTimeFormat("pl-PL", {
  dateStyle: "short", timeStyle: "short", timeZone: "Europe/Warsaw",
});

export function SavedImports({ canDrag, working, onUnauthorized }: {
  canDrag: boolean;
  working: boolean;
  onUnauthorized: () => void;
}) {
  const [imports, setImports] = useState<SavedImport[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [request, setRequest] = useState<{ cursor: string | null }>({ cursor: null });
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const firstOlderIndex = useRef<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ toolId: "oc-policy-verification", limit: "6" });
    if (request.cursor) query.set("cursor", request.cursor);

    async function readImports() {
      try {
        const response = await fetch(`/api/imports?${query}`, { credentials: "same-origin", signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 401) { onUnauthorized(); return; }
        if (!response.ok) throw new Error();
        const page: ImportPage = await response.json();
        if (controller.signal.aborted) return;
        setImports((current) => request.cursor ? [...current, ...page.items] : page.items);
        setNextCursor(page.nextCursor);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void readImports();
    return () => controller.abort();
  }, [request, onUnauthorized]);

  useEffect(() => {
    const index = firstOlderIndex.current;
    if (index === null || index >= imports.length) return;
    listRef.current?.children[index]?.querySelector("a")?.focus();
    firstOlderIndex.current = null;
  }, [imports.length]);

  function loadMore() {
    firstOlderIndex.current = nextCursor ? imports.length : null;
    setLoading(true);
    setFailed(false);
    setRequest({ cursor: nextCursor });
  }

  return <section className="oc-saved-imports" aria-labelledby="oc-saved-imports-title">
    <h3 id="oc-saved-imports-title">Zapisane importy</h3>
    {imports.length > 0 && <>
      {canDrag && <p className="oc-saved-imports-hint">Kliknij plik lub przeciągnij go do pola importu.</p>}
      <ul className="oc-saved-imports-list" ref={listRef}>
        {imports.map((item) => <li key={item.id}>
          <a href={working ? undefined : savedImportHref(item.id)} aria-disabled={working || undefined} draggable={canDrag && !working}
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "copy";
              event.dataTransfer.setData(savedImportDragType, item.id);
            }}>
            <span className="oc-saved-import-name" title={item.fileName}>{item.fileName}</span>
            <span className="oc-saved-import-meta">
              <time dateTime={item.createdAt}>{importDate.format(new Date(item.createdAt))}</time>
              <span>{polishCount(item.totalRows, "wiersz", "wiersze", "wierszy")}</span>
            </span>
          </a>
        </li>)}
      </ul>
    </>}
    {loading && <p className="oc-saved-imports-status" role="status">Wczytywanie importów…</p>}
    {!loading && !failed && imports.length === 0 && <p className="oc-saved-imports-status">Brak zapisanych importów.</p>}
    {failed && <p className="oc-saved-imports-status" role="status">Nie udało się wczytać importów.</p>}
    {(failed || nextCursor) && <button className="oc-saved-imports-more" type="button" onClick={loadMore} disabled={loading || working}>
      {failed ? "Spróbuj ponownie" : "Pokaż starsze importy"}
    </button>}
  </section>;
}
