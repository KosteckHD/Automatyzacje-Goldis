const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createServer } = require("node:net");
const { resolve } = require("node:path");
const { chromium } = require("playwright");

async function main() {
  const probe = createServer();
  await new Promise((ok, fail) => { probe.once("error", fail); probe.listen(0, "127.0.0.1", ok); });
  const port = probe.address().port;
  await new Promise((ok, fail) => probe.close((err) => err ? fail(err) : ok()));
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "-p", String(port)], {
    cwd: resolve(__dirname, ".."), stdio: "ignore", env: { ...process.env, NODE_ENV: "production" },
  });
  let browser;
  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try { if ((await fetch(base)).ok) { ready = true; break; } } catch { /* starting */ }
      await new Promise((ok) => setTimeout(ok, 500));
    }
    assert.ok(ready, "Next server did not start");
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const requests = [];
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      requests.push(url.pathname + url.search);
      let body = { items: [], nextCursor: null };
      if (url.pathname === "/api/auth/me") body = { role: "admin", username: "demo", csrfToken: "synthetic", tools: [{ toolId: "oc-policy-verification", canExecute: true, canViewResults: true, canDownloadResults: true }, { toolId: "commission-comparison", canExecute: true, canViewResults: true, canDownloadResults: true }] };
      if (url.pathname === "/api/auth/recovery-status") body = { enabled: false };
      if (url.pathname === "/api/tools/commission-comparison/files") body = { items: [{ fileId: "f1", sourceType: "CRM", fileName: "kontrast-test.xlsx", sizeBytes: 100, uploadedAt: "2026-11-20T12:00:00Z" }] };
      if (url.pathname === "/api/tools/commission-comparison/dictionary/versions") body = { items: [{ dictionaryVersionId: "v1", versionNumber: 1, status: "published", isActive: true, revision: 1, entryCount: 1 }], canEdit: false };
      if (url.pathname === "/api/tools/commission-comparison/dictionary/versions/v1") body = { preset: { client_dictionary: { entries: [{ id: "e1", tu: "TEST TU", risk: "TEST RYZYKO", variant: "", notes: "", agents: { Ola: { status: "MISSING", rate: null }, Maciek: { status: "RATE", rate: 15 } } }] } } };
      if (url.pathname === "/api/tools/commission-comparison/runs") body = { items: [{ runId: "r1", startDate: "2026-11-01", endDate: "2026-11-20", status: "completed", counters: { policies: 5 }, createdAt: "2026-11-20T12:00:00Z" }] };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.setViewportSize({ width: 1200, height: 560 });
    await page.goto(`${base}/imports`);
    const sidebar = page.locator(".lead-sidebar");
    await sidebar.waitFor();
    await page.evaluate(() => document.fonts.ready);
    const typography = await page.locator(".history-content h1").evaluate((heading) => {
      const bodyFont = getComputedStyle(document.body).fontFamily;
      const headingStyle = getComputedStyle(heading);
      return {
        bodyFont,
        headingFont: headingStyle.fontFamily,
        fontLoaded: document.fonts.check(`16px ${bodyFont.split(",")[0]}`),
        headingSize: Number.parseFloat(headingStyle.fontSize),
      };
    });
    assert.equal(typography.headingFont, typography.bodyFont, "operational heading uses the shared font family");
    assert.equal(typography.fontLoaded, true, "local body font is loaded");
    assert.ok(typography.headingSize >= 28, "mobile heading remains readable");
    await page.evaluate(() => { const spacer = document.createElement("div"); spacer.style.height = "1600px"; document.querySelector(".legacy-main").appendChild(spacer); });
    await page.evaluate(() => window.scrollTo(0, 700));
    assert.equal(await sidebar.evaluate((el) => el.getBoundingClientRect().top), 0, "sidebar stays visible while the page scrolls");
    assert.equal(await sidebar.evaluate((el) => el.getBoundingClientRect().height), 560, "sidebar follows viewport height");
    const nav = sidebar.locator(".lead-sidebar-nav");
    assert.equal(await nav.evaluate((el) => el.scrollHeight > el.clientHeight), true, "navigation can scroll in a short window");
    await nav.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    assert.ok(await nav.evaluate((el) => el.scrollTop) > 0, "navigation items remain reachable");
    await page.getByRole("button", { name: "Zwiń nawigację" }).click();
    await page.mouse.move(1100, 20);
    await page.waitForTimeout(250);
    assert.equal(Math.round(await sidebar.evaluate((el) => el.getBoundingClientRect().width)), 60, "sidebar collapses");
    await page.setViewportSize({ width: 900, height: 650 });
    assert.equal(Math.round(await sidebar.evaluate((el) => el.getBoundingClientRect().height)), 650, "sidebar responds to viewport resizing");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/runs?status=failed&fromDay=2026-11-01`);
    await page.getByRole("button", { name: "Wyczyść filtry" }).waitFor();
    const labelSize = await page.getByLabel("Od dnia (Warszawa)").locator("..").evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
    assert.ok(labelSize >= 13, "filter labels use the readable shared type scale");
    const labelColor = await page.getByLabel("Od dnia (Warszawa)").locator("..").evaluate((el) => getComputedStyle(el).color);
    assert.equal(labelColor, "rgb(81, 76, 67)");
    await page.getByRole("button", { name: "Wyczyść filtry" }).click();
    assert.equal(new URL(page.url()).search, "");
    assert.equal(await page.getByLabel("Od dnia (Warszawa)").inputValue(), "");
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
    assert.ok(requests.some((request) => request.includes("status=failed")), "filtered history was requested");
    await page.goto(`${base}/odzyskaj-haslo`);
    await page.getByText("Odzyskiwanie hasła jest obecnie niedostępne.").waitFor();
    assert.equal(await page.locator(".auth-recovery-logo img").evaluate((img) => img.complete && img.naturalWidth > 0), true);
    assert.equal(await page.locator("html").evaluate((el) => el.scrollWidth <= innerWidth), true);
    await page.goto(`${base}/tools/commission-comparison`);
    const upload = page.getByText("Lista polis CRM", { exact: true }).first();
    await upload.waitFor();
    await page.waitForFunction(() => Array.from(document.querySelectorAll("*"))
      .some((element) => element.textContent?.trim() === "Lista polis CRM"
        && getComputedStyle(element).color === "rgb(37, 35, 30)"
        && element.parentElement && getComputedStyle(element.parentElement).backgroundColor === "rgb(250, 249, 246)"),
    null, { timeout: 5000 });
    assert.equal(await page.locator("html").evaluate((el) => el.scrollWidth <= innerWidth), true);
    await page.getByText("kontrast-test.xlsx").last().waitFor();
    assert.equal(await page.getByText("kontrast-test.xlsx").last().evaluate((el) => getComputedStyle(el).color), "rgb(37, 35, 30)");
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.equal(await page.getByText("kontrast-test.xlsx").first().evaluate((el) => getComputedStyle(el).color), "rgb(37, 35, 30)");
    await page.getByRole("button", { name: "Słownik prowizji" }).click();
    await page.getByText("TEST RYZYKO").waitFor();
    assert.equal(await page.getByText("TEST RYZYKO").evaluate((el) => getComputedStyle(el).color), "rgb(37, 35, 30)");
    assert.equal(await page.getByText("BRAK", { exact: true }).evaluate((el) => getComputedStyle(el).color), "rgb(142, 48, 40)");
    await page.getByRole("button", { name: "Historia analiz" }).click();
    await page.getByText("2026-11-01 – 2026-11-20").waitFor();
    assert.equal(await page.getByText("2026-11-01 – 2026-11-20").evaluate((el) => getComputedStyle(el).color), "rgb(37, 35, 30)");
    const openResultColors = await page.getByRole("button", { name: "Otwórz wynik" }).evaluate((el) => ({ color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor }));
    assert.deepEqual(openResultColors, { color: "rgb(117, 83, 25)", background: "rgb(255, 255, 255)" });
    console.log("UI_POLISH_SMOKE_PASS sidebarScrollResizeCollapse=true historyClear=true readableLabels=true recoveryLogo=true commissionContrast=true mobile=true syntheticOnly=true");
  } finally {
    await browser?.close();
    server.kill();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
