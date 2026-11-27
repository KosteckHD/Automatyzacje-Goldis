const { Pool } = require("pg");
const { Worker } = require("bullmq");
const { BrowserSession } = require("../../worker/dist/infrastructure/browser/browser");
const { OneTimeCodeInbox } = require("../../worker/dist/features/authentication/code-inbox");
const { LiveRunProcessor } = require("../../worker/dist/features/execution/live-run");
const { WorkerResultForwarder } = require("../../worker/dist/features/results/result-forwarder");
const { WorkerResultStagingStore } = require("../../worker/dist/infrastructure/staging/result-staging");
const { createProductionRunProcessor } = require("../../worker/dist/run-worker");

process.once("message", async ({ profile, config, pzuHtml, compensaHtml, stopAt }) => {
  try {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const browser = new BrowserSession({ profileDirectory: profile });
    const inbox = new OneTimeCodeInbox();
    const live = new LiveRunProcessor({ pool, browser, inbox, config,
      resultForwarder: new WorkerResultForwarder(process.env),
      staging: new WorkerResultStagingStore(process.env), environment: process.env });
    const context = await browser.open();
    let releaseBarrier;
    let barrierReleased = false;
    process.on("message", (message) => { if (message?.event === "release") releaseBarrier?.(); });
    await context.exposeBinding("fixtureBarrier", async () => {
      if (barrierReleased) return;
      if (stopAt === "after") process.send?.({ event: "start" });
      process.send?.({ event: "barrier", stopAt });
      if (stopAt === "pause") await new Promise((resolveRelease) => {
        releaseBarrier = () => { barrierReleased = true; resolveRelease(); };
      });
    });
    await context.exposeBinding("fixtureStart", () => { process.send?.({ event: "start" }); });
    await context.exposeBinding("fixtureAction", (_source, action) => { process.send?.({ event: action }); });
    let searchHtml = pzuHtml;
    if (stopAt === "before") searchHtml = pzuHtml.replace("setTimeout(()=>{", "window.fixtureBarrier();setTimeout(()=>{");
    if (stopAt === "pause") searchHtml = pzuHtml.replace("setTimeout(()=>{", "window.fixtureBarrier().then(()=>setTimeout(()=>{").replace("},150)\">", "},150))\">");
    const portalBase = stopAt === "after"
      ? compensaHtml.replace("dialog.hidden = true;", "window.fixtureBarrier(); return;")
      : `${compensaHtml}<script>document.querySelector('#start-communication').addEventListener('click', () => window.fixtureStart());</script>`;
    const portalHtml = `${portalBase}<script>
      document.querySelector('#save-insured').addEventListener('click', () => window.fixtureAction('save'));
      document.querySelector('#verify-ufg').addEventListener('click', () => window.fixtureAction('ufg'));
    </script>`;
    await context.route("**/*", async (route) => {
      const host = new URL(route.request().url()).hostname;
      if (host === "pzu-fixture.test") return route.fulfill({ status: 200, contentType: "text/html", body: searchHtml });
      if (host === "compensa-fixture.test") return route.fulfill({ status: 200, contentType: "text/html", body: portalHtml });
      return route.abort();
    });
    for (const portal of ["pzu", "compensa"]) await (await browser.page(portal)).goto(config[portal].entryUrl);
    const redis = new URL(process.env.REDIS_URL);
    const connection = { host: redis.hostname, port: Number(redis.port || 6379), db: Number(redis.pathname.slice(1) || 0), maxRetriesPerRequest: null };
    const worker = new Worker("oc-verification", createProductionRunProcessor(pool, live, browser.sessionId),
      { connection, concurrency: 1, stalledInterval: 1000, lockDuration: 5000 });
    worker.on("error", () => process.send?.({ event: "worker_error" }));
    await worker.waitUntilReady();
    process.send?.({ event: "ready" });
  } catch (error) {
    process.send?.({ event: "error", message: error?.message ?? "UNKNOWN" });
    process.exitCode = 1;
  }
});
