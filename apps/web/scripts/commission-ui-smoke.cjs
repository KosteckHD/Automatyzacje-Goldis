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
    let createdRun;
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      let body = {};
      if (url.pathname === "/api/auth/me") body = {
        username: "demo",
        userId: "user-1", tenantId: "tenant-1",
        csrfToken: "synthetic-commission-ui-csrf-token",
        tools: [{ toolId: "commission-comparison", canExecute: true, canViewResults: true, canDownloadResults: true }],
      };
      else if (url.pathname === "/api/tools/commission-comparison/files" && route.request().method() === "POST") {
        const post = route.request().postData();
        const name = /filename="([^"]+)"/.exec(post)?.[1];
        if (name === "failed.xlsx") return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ message: "Błąd pliku" }) });
        const sourceType = /name="sourceType"\r\n\r\n([^\r]+)/.exec(post)?.[1];
        const file = { fileId: `file-${uploadedFiles.length + 1}`, fileName: name, sourceType, sizeBytes: 10, uploadedAt: "2026-11-25T12:00:00Z", validationState: "ready" };
        uploadedFiles.push(file); body = { fileId: file.fileId };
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
      else if (url.pathname === `/api/tools/commission-comparison/runs/${runId}`) body = {
        run: { runId, start: "2026-11-01", end: "2026-11-25", status: "completed", progress: "completed", counters: { policies: 704 }, errorCode: null, dictionaryVersionId: "v1" },
        result: {
          summary: { policies: 704, matched_policies: 0, missing_policies: 501, wrong_rate_rows: 0, unverified_rate_rows: 0, candidate_policies: 203 },
          issues: Array.from({ length: 501 }, (_, index) => ({ policy_id: `policy-${index + 1}`, kind: "BRAK_PROWIZJI", insurer: "TU Test", number: `CRM-${index + 1}`, report_number: `R-${index + 1}`, customer: `Klient ${index + 1}`, issued: "2026-11-01", agent: "Test", risk: "OC", actual_rate: 1, expected_rate: 2, file: "synthetic.xlsx", sheet: "Dane", row: index + 2 })),
          unresolved: [],
          reverse_audit: { note: "Dane testowe do kontroli paginacji.", rows: Array.from({ length: 203 }, (_, index) => ({ insurer: "TU Test", number: `REV-${index + 1}`, source_type: "ASF", date_scope: "2026", rows: index + 1, agents: ["Test"] })) },
          policies: [], warnings: [], assumptions: [],
        },
      };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });

    await page.goto(`${base}/tools/commission-comparison`);
    const uploads = page.locator("section").filter({ has: page.getByRole("heading", { name: "Pliki źródłowe" }) });
    const asfInput = uploads.locator('input[type="file"]').nth(1);
    const crmInput = uploads.locator('input[type="file"]').nth(0);
    await asfInput.setInputFiles({ name: "one.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("one") });
    await page.getByText("Dodano 1 plik. Możesz dodać kolejne przed uruchomieniem analizy.").waitFor();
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
    await page.getByText("Pokazano 1–100 z 501 pozycji").waitFor();
    const typeFamilies = await page.locator(".lead-page-heading h1").evaluate((heading) => ({
      heading: getComputedStyle(heading).fontFamily,
      body: getComputedStyle(document.body).fontFamily,
    }));
    assert.equal(typeFamilies.heading, typeFamilies.body, "operational page title uses the shared body font");
    for (let i = 0; i < 5; i += 1) await page.getByRole("button", { name: "Następna" }).first().click();
    await page.getByText("Pokazano 501–501 z 501 pozycji").waitFor();
    await page.getByText("CRM-501", { exact: true }).waitFor();
    await page.getByText(/Excel zawiera arkusze: Podsumowanie, Problemy, Do wyjaśnienia i Pozycje/).waitFor();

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
    console.log("COMMISSION_UI_SMOKE_PASS resultRows=501 reverseAuditRows=203 pageNavigation=true typographyConsistent=true mobile=true syntheticOnly=true");
  } finally {
    await browser?.close();
    server?.kill();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
