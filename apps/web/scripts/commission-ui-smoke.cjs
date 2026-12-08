"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createServer } = require("node:net");
const { resolve } = require("node:path");
const { chromium } = require("playwright");

const runId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

async function freePort() {
  const probe = createServer();
  await new Promise((ok, fail) => { probe.once("error", fail); probe.listen(0, "127.0.0.1", ok); });
  const port = probe.address().port;
  await new Promise((ok, fail) => probe.close((error) => error ? fail(error) : ok()));
  return port;
}

async function waitForServer(url, child) {
  for (let i = 0; i < 60; i += 1) {
    if (child && child.exitCode !== null) throw new Error("NEXT_SERVER_EXITED_BEFORE_READY");
    try { if ((await fetch(url)).ok) return; } catch { /* server is starting */ }
    await new Promise((ok) => setTimeout(ok, 500));
  }
  throw new Error("NEXT_SERVER_START_TIMEOUT");
}

async function main() {
  const port = await freePort();
  const base = process.env.COMMISSION_TEST_BASE_URL || `http://127.0.0.1:${port}`;
  const server = process.env.COMMISSION_TEST_BASE_URL ? null : spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "-p", String(port)], {
    cwd: resolve(__dirname, ".."), stdio: ["ignore", "ignore", "ignore"],
    env: { ...process.env, NODE_ENV: "production", PORT: String(port) },
  });
  let browser;
  try {
    await waitForServer(base, server);
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const uploadedFiles = [];
    const reviewStates = new Map();
    let reviewRevision = 0;
    let createdRun;
    let authReadCount = 0;
    let releaseFrameAuth;
    let signalFrameAuthPending;
    const frameAuthPending = new Promise((resolvePending) => { signalFrameAuthPending = resolvePending; });
    const frameAuthGate = new Promise((resolveGate) => { releaseFrameAuth = resolveGate; });
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      let body = {};
      const wartaRows = [
        { policy_id: "w1", kind: "BRAK_WERYFIKACJI_PROCENTU", source_type: "WARTA", agent: "Ola", warta_invoiced: 400, warta_pending: 0, warta_selected_commission: 400, warta_commission_status: "WYBRANA", warta_position_type: "INVOICED", warta_counted: true, warta_period: "2026-11", warta_period_status: "KNOWN_PERIOD", file: "warta1.xlsx", sheet: "Lista", row: 2, report_number: "000000000001W01", match_reason: "Warta: zgodny pełny numer bazowy i nazwa ubezpieczającego." },
        { policy_id: "w1", kind: "BRAK_WERYFIKACJI_PROCENTU", source_type: "WARTA", agent: "Maciek", warta_invoiced: 0, warta_pending: 600, warta_selected_commission: 600, warta_commission_status: "WYBRANA", warta_position_type: "PENDING", warta_counted: true, warta_period: "", warta_period_status: "UNKNOWN_PERIOD", file: "warta2.xlsx", sheet: "Lista", row: 3 },
        { policy_id: "w2", kind: "BRAK_WERYFIKACJI_PROCENTU", source_type: "WARTA", agent: "Nieustalony", warta_invoiced: null, warta_pending: null, warta_selected_commission: null, warta_commission_status: "BRAK_DANYCH", warta_position_type: "UNRESOLVED", warta_counted: false, warta_unresolved_reason: "Brak jednoznacznej kwoty prowizji.", warta_period_status: "UNKNOWN_PERIOD", file: "warta.xlsx", sheet: "Lista", row: 4 },
        { policy_id: "w3", kind: "BRAK_WERYFIKACJI_PROCENTU", source_type: "WARTA", agent: "Ola", warta_invoiced: 100, warta_pending: 200, warta_selected_commission: null, warta_commission_status: "DWIE_KWOTY", warta_position_type: "UNRESOLVED", warta_counted: false, warta_unresolved_reason: "Dwie niezerowe kwoty w jednej pozycji.", warta_period_status: "UNKNOWN_PERIOD", file: "warta.xlsx", sheet: "Lista", row: 5 },
      ];
      const issueRows = Array.from({ length: 501 }, (_, index) => ({
        policy_id: `policy-${index + 1}`, kind: "BRAK_PROWIZJI", insurer: "TU Test", number: `CRM-${index + 1}`,
        report_number: `R-${index + 1}`, customer: `Klient ${index + 1}`, issued: "2026-11-01", agent: "Test",
        risk: "OC", actual_rate: 1, expected_rate: 2, file: "synthetic.xlsx", sheet: "Dane", row: index + 2,
      }));
      const findings = [
        ...issueRows.map((row, index) => ({ findingKey: `review:issue:${index}`, row })),
        ...wartaRows.flatMap((row, index) => row.warta_counted ? [] : [{ findingKey: `review:warta:${index}`, row }]),
      ];
      if (url.pathname === "/api/auth/me") {
        authReadCount += 1;
        if (authReadCount === 2) {
          signalFrameAuthPending();
          await frameAuthGate;
        }
        body = {
          username: "demo",
          userId: "user-1", tenantId: "tenant-1", role: "admin",
          csrfToken: "synthetic-commission-ui-csrf-token",
          tools: [{ toolId: "commission-comparison", canExecute: true, canViewResults: true, canDownloadResults: true }],
        };
      }
      else if (url.pathname === "/api/tools/commission-comparison/files" && route.request().method() === "POST") {
        const post = route.request().postData();
        const name = /filename="([^"]+)"/.exec(post)?.[1];
        if (name === "failed.xlsx") return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ message: "Błąd pliku" }) });
        const sourceType = /name="sourceType"\r\n\r\n([^\r]+)/.exec(post)?.[1];
        const inspectionReport = { sourceType, parserVersion: "commission-engine-v1.1", recognizedSheets: ["Dane"], rowCount: 1, rejectedRowCount: 0, dateFrom: sourceType === "CRM" ? "2025-02-03" : null, dateTo: sourceType === "CRM" ? "2025-02-03" : null, issuedDates: sourceType === "CRM" ? ["2025-02-03"] : [], warnings: [] };
        const file = { fileId: `file-${uploadedFiles.length + 1}`, fileName: name, sourceType, sizeBytes: 10, uploadedAt: "2026-11-25T12:00:00Z", validationState: "ready", rowCount: 1, parserVersion: inspectionReport.parserVersion, inspectionReport };
        uploadedFiles.push(file); body = { fileId: file.fileId, validationState: file.validationState, rowCount: file.rowCount, parserVersion: file.parserVersion, inspectionReport };
      }
      else if (url.pathname.startsWith("/api/tools/commission-comparison/files/") && route.request().method() === "DELETE") {
        assert.equal(route.request().headers()["x-csrf-token"], "synthetic-commission-ui-csrf-token");
        const id = url.pathname.split("/").pop();
        if (id === "file-2") return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ message: "COMMISSION_FILE_USED_BY_RUN" }) });
        const index = uploadedFiles.findIndex((file) => file.fileId === id);
        if (index >= 0) uploadedFiles.splice(index, 1);
        body = { deleted: true };
      }
      else if (url.pathname === "/api/tools/commission-comparison/files") body = { items: uploadedFiles };
      else if (url.pathname === "/api/tools/commission-comparison/dictionary/versions") body = {
        items: [{ dictionaryVersionId: "v1", versionNumber: 1, status: "published", isActive: true, revision: 1, entryCount: 0 }], canEdit: false,
      };
      else if (url.pathname === "/api/tools/commission-comparison/dictionary/versions/v1") body = { preset: { client_dictionary: { entries: [] } } };
      else if (url.pathname === "/api/tools/commission-comparison/runs" && route.request().method() === "POST") { createdRun = route.request().postDataJSON(); body = { runId }; }
      else if (url.pathname === "/api/tools/commission-comparison/runs") body = { items: [{
        runId, startDate: "2026-11-01", endDate: "2026-11-25", status: "completed", progressStage: "completed",
        counters: { policies: 704 }, errorCode: null, createdAt: "2026-11-25T12:00:00Z", dictionaryVersionId: "v1",
      }] };
      else if (url.pathname.startsWith(`/api/tools/commission-comparison/runs/${runId}/findings/`) && route.request().method() === "PATCH") {
        assert.equal(route.request().headers()["x-csrf-token"], "synthetic-commission-ui-csrf-token");
        const findingKey = decodeURIComponent(url.pathname.split("/").pop());
        assert.ok(findings.some((finding) => finding.findingKey === findingKey));
        const previous = reviewStates.get(findingKey);
        const { status, expectedRevision } = route.request().postDataJSON();
        assert.equal(expectedRevision, previous?.revision ?? null);
        assert.ok(status === "open" || status === "reviewed");
        body = { findingKey, status, revision: `revision-${++reviewRevision}` };
        reviewStates.set(findingKey, body);
      }
      else if (url.pathname === `/api/tools/commission-comparison/runs/${runId}`) body = {
        run: { runId, start: "2026-11-01", end: "2026-11-25", status: "completed", progress: "completed", counters: { policies: 704 }, errorCode: null, dictionaryVersionId: "v1" },
        reviewFindings: findings.map((finding) => ({ ...finding, status: "open", revision: null, ...reviewStates.get(finding.findingKey) })),
        result: {
          summary: { policies: 704, matched_policies: 0, missing_policies: 501, wrong_rate_rows: 0, unverified_rate_rows: 4, asf_unverified_rate_rows: 0, candidate_policies: 203 },
          issues: issueRows,
          unresolved: wartaRows,
          details: [{ kind: "ZGODNA", source_type: "ASF", insurer: "TU Test", agent: "Test", number: "CRM-OK", actual_rate: 15, expected_rate: 15 }],
          warta_reconciliation: { invoiced_total: "400.00", pending_total: "600.00", unresolved_count: 2, position_count: 4, known_period_count: 1, unknown_period_count: 3, rows: wartaRows },
          reverse_audit: { note: "Dane testowe do kontroli paginacji.", rows: Array.from({ length: 203 }, (_, index) => ({ insurer: "TU Test", number: `REV-${index + 1}`, source_type: "ASF", date_scope: "2026", rows: index + 1, agents: ["Test"] })) },
          policies: [
            { id: "w1", number: "WARTA-1", premium: 1000, customer: "Test 1" },
            { id: "w2", number: "WARTA-2", premium: 1000, customer: "Test 2" },
            { id: "w3", number: "WARTA-3", premium: 200, customer: "Test 3" },
          ], warnings: ["Przykładowe ostrzeżenie · raport, wiersz 3."], assumptions: [],
        },
      };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });

    await page.goto(`${base}/tools/commission-comparison`);
    await frameAuthPending;
    const uploads = page.locator("section").filter({ has: page.getByRole("heading", { name: "Pliki źródłowe" }) });
    const asfInput = uploads.locator('input[type="file"]').nth(1);
    const crmInput = uploads.locator('input[type="file"]').nth(0);
    await asfInput.setInputFiles({ name: "one.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("one") });
    await page.getByText("Dodano 1 plik. Możesz dodać kolejne przed uruchomieniem analizy.").waitFor();
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij one.xlsx" }).first().isChecked(), true);
    const dateContrast = async () => page.getByLabel("Od", { exact: true }).evaluate((input) => {
      const parse = (color) => color.match(/[\d.]+/g).slice(0, 3).map(Number).map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      const [foreground, background] = [getComputedStyle(input).color, getComputedStyle(input).backgroundColor].map((color) =>
        parse(color).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0));
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    });
    assert.ok(await dateContrast() >= 4.5, "date fields meet WCAG AA contrast while session navigation is pending");
    releaseFrameAuth();
    await page.locator(".lead-app-shell").waitFor();
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij one.xlsx" }).first().isChecked(), true,
      "the selected workbook remains selected when session navigation appears");
    assert.ok(await dateContrast() >= 4.5, "date fields remain readable after session navigation appears");
    assert.equal(await uploads.locator("label").nth(1).isVisible(), true, "upload controls remain visible after the first selection");
    await asfInput.setInputFiles([
      { name: "failed.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("bad") },
      { name: "two.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("two") },
    ]);
    await page.getByText(/Nie przesłano: failed.xlsx/).waitFor();
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij one.xlsx" }).first().isChecked(), true);
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij two.xlsx" }).first().isChecked(), true);
    await crmInput.setInputFiles({ name: "crm.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("crm") });
    await page.getByRole("checkbox", { name: "Uwzględnij crm.xlsx" }).first().waitFor();
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij crm.xlsx" }).first().isChecked(), true);
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij one.xlsx" }).first().isChecked(), true, "previously selected files remain selected");
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij two.xlsx" }).first().isChecked(), true);
    const fileTypeFilter = page.getByRole("group", { name: "Filtr rodzaju plików" });
    await fileTypeFilter.getByRole("button", { name: /^CRM / }).click();
    assert.equal(await page.locator('[data-file-id="file-3"]').count(), 1);
    assert.equal(await page.locator('[data-file-id="file-1"]').count(), 0);
    await fileTypeFilter.getByRole("button", { name: /^Warta / }).click();
    await page.getByText("Brak plików wybranego typu.").waitFor();
    await fileTypeFilter.getByRole("button", { name: /^ASF / }).click();
    assert.equal(await page.locator('[data-file-id="file-1"]').count(), 1);
    assert.equal(await page.locator('[data-file-id="file-3"]').count(), 0);
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij one.xlsx" }).first().isChecked(), true);
    await fileTypeFilter.getByRole("button", { name: /^Wszystkie / }).click();
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij crm.xlsx" }).first().isChecked(), true, "filter does not reset selected files");
    const asfCard = page.locator('[data-source="ASF"]');
    const crmCard = page.locator('[data-source="CRM"]');
    await asfCard.getByText("one.xlsx", { exact: true }).waitFor();
    await asfCard.getByText("two.xlsx", { exact: true }).waitFor();
    await asfCard.getByRole("button", { name: "Usuń one.xlsx z analizy" }).click();
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij one.xlsx" }).first().isChecked(), false);
    await page.locator('[data-file-id="file-1"]').dragTo(crmCard);
    await page.getByText(/ma inny rodzaj/).waitFor();
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij one.xlsx" }).first().isChecked(), false);
    await page.locator('[data-file-id="file-1"]').dragTo(asfCard);
    await asfCard.getByText("one.xlsx", { exact: true }).waitFor();
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij one.xlsx" }).first().isChecked(), true);
    if (process.env.COMMISSION_QA_DIR) await page.screenshot({ path: resolve(process.env.COMMISSION_QA_DIR, "commission-desktop.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    if (process.env.COMMISSION_QA_DIR) await page.screenshot({ path: resolve(process.env.COMMISSION_QA_DIR, "commission-mobile.png"), fullPage: true });
    await fileTypeFilter.getByRole("button", { name: /^ASF / }).click();
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij one.xlsx" }).last().isChecked(), true);
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij crm.xlsx" }).count(), 0);
    await fileTypeFilter.getByRole("button", { name: /^Wszystkie / }).click();
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij crm.xlsx" }).last().isChecked(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole("button", { name: "Usuń plik two.xlsx" }).first().click();
    await page.getByRole("button", { name: "Potwierdź usunięcie" }).click();
    await page.getByRole("alert").getByText(/został użyty w analizie/).waitFor();
    await page.getByRole("button", { name: "Anuluj", exact: true }).click();
    await asfInput.setInputFiles({ name: "extra.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("extra") });
    await page.getByRole("checkbox", { name: "Uwzględnij extra.xlsx" }).first().waitFor();
    await page.getByRole("button", { name: "Usuń plik extra.xlsx" }).first().click();
    await page.getByRole("button", { name: "Anuluj", exact: true }).click();
    assert.equal(uploadedFiles.length, 4, "cancel keeps the file");
    await page.getByRole("button", { name: "Usuń plik extra.xlsx" }).first().click();
    await page.getByRole("button", { name: "Potwierdź usunięcie" }).click();
    await page.getByText("Usunięto plik: extra.xlsx.").waitFor();
    assert.equal(await page.getByRole("checkbox", { name: "Uwzględnij extra.xlsx" }).count(), 0);
    assert.equal(uploadedFiles.length, 3);
    const fromDate = page.getByLabel("Od", { exact: true });
    const toDate = page.getByLabel("Do", { exact: true });
    await toDate.fill("2025-02-05");
    assert.equal(await page.getByRole("button", { name: "Uruchom analizę" }).isDisabled(), true, "end date can be chosen before start and is validated");
    await fromDate.fill("2025-02-05");
    assert.equal(await page.getByRole("button", { name: "Uruchom analizę" }).isDisabled(), true, "identical dates are rejected");
    await fromDate.fill("2025-02-01");
    assert.equal(await toDate.inputValue(), "2025-02-05", "past end date remains selected");
    assert.equal(await page.getByRole("button", { name: "Uruchom analizę" }).isEnabled(), true);
    await page.getByRole("button", { name: "Uruchom analizę" }).click();
    await page.getByRole("heading", { name: "Wynik analizy" }).waitFor();
    assert.deepEqual([...createdRun.fileIds].sort(), ["file-1", "file-2", "file-3"], "analysis includes all files added in separate selections");
    assert.equal(createdRun.start, "2025-02-01");
    assert.equal(createdRun.end, "2025-02-05");
    if (process.env.COMMISSION_UPLOAD_ONLY === "1") { console.log("COMMISSION_UPLOAD_SMOKE_PASS sequential=true multi=true failureRecovery=true allFilesInAnalysis=true"); return; }
    await page.goto(`${base}/tools/commission-comparison?view=result&runId=${runId}`);
    await page.getByRole("heading", { name: "Wynik analizy" }).waitFor();
    await page.getByText("Pokazano 1–100 z 503 pozycji").waitFor();
    await page.getByText("Zakres dat dotyczy wystawienia polis w CRM.", { exact: false }).waitFor();
    const warnings = page.locator("details").filter({ hasText: "Ostrzeżenia analizy (1)" });
    await warnings.locator("summary").click();
    await warnings.getByText("Przykładowe ostrzeżenie · raport, wiersz 3.").waitFor();
    const findingsTable = page.locator("table").filter({ has: page.getByRole("columnheader", { name: "Status obsługi" }) });
    const noHorizontalOverflow = () => findingsTable.evaluate((table) => {
      const container = table.parentElement;
      return container.scrollWidth <= container.clientWidth + 1;
    });
    assert.equal(await noHorizontalOverflow(), true, "all finding columns fit at desktop width");
    const firstFindingRow = findingsTable.locator("tbody tr").first();
    assert.equal(await firstFindingRow.locator("td[data-label]").count(), 12, "all 12 fields have responsive labels");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await noHorizontalOverflow(), true, "all finding fields fit at mobile width");
    assert.equal(await firstFindingRow.getByRole("button", { name: "Oznacz jako obsłużoną" }).isVisible(), true);
    await page.setViewportSize({ width: 1280, height: 900 });
    const reviewTabs = page.getByRole("group", { name: "Sekcje wyników" });
    const firstFinding = page.getByRole("row").filter({ has: page.getByRole("cell", { name: /CRM-1$/ }) });
    await firstFinding.getByRole("button", { name: "Oznacz jako obsłużoną" }).click();
    await reviewTabs.getByRole("button", { name: "Obsłużone (1)", exact: true }).waitFor();
    assert.equal(await firstFinding.count(), 0);
    await page.reload();
    await reviewTabs.getByRole("button", { name: "Obsłużone (1)", exact: true }).click();
    await firstFinding.getByText("Brak rozliczenia").waitFor();
    await firstFinding.getByRole("button", { name: "Przywróć do sprawdzenia" }).click();
    await reviewTabs.getByRole("button", { name: "Obsłużone (0)", exact: true }).waitFor();
    await reviewTabs.getByRole("button", { name: "Poprawne pozycje (3)", exact: true }).click();
    await page.getByText("Poprawne pozycje: 3 · Polisy: 1.", { exact: false }).waitFor();
    await page.getByRole("cell", { name: /CRM-OK$/ }).waitFor();
    assert.equal(await firstFinding.count(), 0);
    const asfCounter = page.locator("[class*='summaryStrip'] > div").filter({ hasText: "pozycje ASF bez oceny %" });
    assert.equal(await asfCounter.locator("strong").innerText(), "0");
    await page.getByText("Rozliczenia kwotowe Warty · Pozycje: 4 · Do wyjaśnienia: 2").waitFor();
    await reviewTabs.getByRole("button", { name: /Warta — prowizje/ }).click();
    await page.getByRole("alert").getByText(/przed kontrolą zmian statusu prowizji Warty/).waitFor();
    const warta = page.locator("table").filter({ hasText: "Zafakturowane" });
    const wartaSummary = page.locator("[class*='summaryStrip']").last();
    assert.match(await wartaSummary.innerText(), /400,00/);
    assert.match(await wartaSummary.innerText(), /600,00/);
    const warta1 = warta.locator("tr").filter({ hasText: "WARTA-1" });
    assert.match(await warta1.innerText(), /400,00/);
    assert.match(await warta1.innerText(), /600,00/);
    await warta1.locator("summary").click();
    await warta1.getByText(/warta1.xlsx/).waitFor();
    await warta1.getByText(/000000000001W01.*nazwa ubezpieczającego/).waitFor();
    await warta.locator("tr").filter({ hasText: "WARTA-2" }).locator("summary").click();
    await warta.locator("tr").filter({ hasText: "WARTA-2" }).getByText(/Brak jednoznacznej kwoty/).waitFor();
    await warta.locator("tr").filter({ hasText: "WARTA-3" }).locator("summary").click();
    await warta.locator("tr").filter({ hasText: "WARTA-3" }).getByText(/Dwie niezerowe kwoty/).waitFor();
    await page.getByLabel("Okres raportu Warty").selectOption("UNKNOWN");
    assert.match(await warta1.innerText(), /600,00/);
    assert.match(await wartaSummary.innerText(), /600,00/);
    await page.getByLabel("Okres raportu Warty").selectOption("2026-11");
    assert.match(await warta1.innerText(), /400,00/);
    assert.match(await wartaSummary.innerText(), /400,00/);
    await page.getByLabel("Okres raportu Warty").selectOption("ALL");
    await page.getByLabel("Osoba prowizyjna").selectOption("Ola");
    assert.match(await warta1.innerText(), /400,00/);
    assert.doesNotMatch(await warta1.innerText(), /600,00/);
    await page.getByLabel("Osoba prowizyjna").selectOption("Wszyscy");
    await reviewTabs.getByRole("button", { name: "Do sprawdzenia (503)", exact: true }).click();
    await page.getByLabel("Rodzaj wyniku").selectOption("missing");
    const typeFamilies = await page.locator(".lead-page-heading h1").evaluate((heading) => ({
      heading: getComputedStyle(heading).fontFamily,
      body: getComputedStyle(document.body).fontFamily,
    }));
    assert.equal(typeFamilies.heading, typeFamilies.body, "operational page title uses the shared body font");
    for (let i = 0; i < 5; i += 1) await page.getByRole("button", { name: "Następna" }).first().click();
    await page.getByText("Pokazano 501–501 z 501 pozycji").waitFor();
    await page.getByText("CRM-501", { exact: true }).waitFor();
    await page.getByText(/Excel zawiera arkusze: Podsumowanie, Problemy, Do wyjaśnienia, Pozycje i Warta/).waitFor();

    const reverseAudit = page.locator("details").filter({ hasText: "Rozliczenia bez odpowiednika w CRM" });
    await reverseAudit.locator("summary").click();
    await reverseAudit.getByText("Pokazano 1–100 z 203 pozycji").waitFor();
    for (let i = 0; i < 2; i += 1) await reverseAudit.getByRole("button", { name: "Następna" }).click();
    await reverseAudit.getByText("Pokazano 201–203 z 203 pozycji").waitFor();
    await reverseAudit.getByText("REV-203", { exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.getByText("Pokazano 501–501 z 501 pozycji").locator("xpath=..").isVisible(), "result pagination remains visible on mobile");
    await page.getByLabel("Osoba prowizyjna").selectOption("Ola");
    await page.getByText("Brak pozycji dla wybranych filtrów.").waitFor();
    await page.getByLabel("Osoba prowizyjna").selectOption("Wszyscy");
    await page.getByLabel("Rodzaj wyniku").selectOption("missing");
    await page.getByRole("button", { name: "Pomiń produkt" }).first().click();
    await page.getByText("Brak pozycji dla wybranych filtrów.").waitFor();
    await page.getByLabel("Rodzaj wyniku").selectOption("ignored");
    await page.getByText("Pokazano 1–100 z 501 pozycji").waitFor();
    await page.reload();
    await page.getByText("Zarządzaj pominiętymi produktami (1)").waitFor();
    await page.getByLabel("Rodzaj wyniku").selectOption("ignored");
    await page.getByText("Pokazano 1–100 z 501 pozycji").waitFor();
    await page.getByRole("button", { name: "Przywróć" }).first().click();
    await page.getByText("Brak pozycji dla wybranych filtrów.").waitFor();
    console.log("COMMISSION_UI_SMOKE_PASS resultRows=501 reverseAuditRows=203 findingReview=true positiveResults=true pageNavigation=true typographyConsistent=true mobile=true syntheticOnly=true");
  } finally {
    await browser?.close();
    server?.kill();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
