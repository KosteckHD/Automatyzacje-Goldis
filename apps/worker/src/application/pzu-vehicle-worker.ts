import { pzuVehicleQueue } from "@goldis/core";
import { Worker, type ConnectionOptions } from "bullmq";
import { chromium, type LaunchOptions } from "playwright";
import { setTimeout as delay } from "node:timers/promises";
import { EagentVehiclePortal, readEagentLogin } from "../portals/eagent/eagent-vehicle-portal";

type ExportJob = { id: string; generation: number };
type Pending = { item: { id: string; registration: string } | null };
class LeaseLost extends Error {}

export function startPzuVehicleWorker(
  connection: ConnectionOptions, environment: NodeJS.ProcessEnv,
  launchOptions: LaunchOptions, stop: AbortSignal,
) {
  const worker = new Worker<ExportJob>(pzuVehicleQueue, async ({ data }) => {
    if (stop.aborted) return;
    if (!/^[\da-f-]{36}$/i.test(data.id) || !Number.isSafeInteger(data.generation)) throw new Error("PZU_INVALID_JOB");
    const ownership = new AbortController();
    const active = AbortSignal.any([stop, ownership.signal]);
    const call = async <T>(action: string, body: object): Promise<T> => {
      const url = new URL(`/api/internal/worker-pzu-exports/${data.id}/${action}`, environment.WORKER_RESULT_API_URL);
      const response = await fetch(url, {
        method: "POST", redirect: "error",
        signal: AbortSignal.any([active, AbortSignal.timeout(action === "finish" ? 45_000 : 10_000)]),
        headers: { authorization: `Bearer ${environment.WORKER_AUTH_SECRET}`,
          origin: environment.PUBLIC_APP_ORIGIN ?? "", "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.status === 409 || response.status === 404) throw new LeaseLost();
      if (!response.ok) throw new Error("PZU_WORKER_API_FAILED");
      return await response.json() as T;
    };
    const { leaseId } = await call<{ leaseId: string | null }>("claim", { generation: data.generation });
    if (!leaseId || stop.aborted) return;

    let reason = "checkpoint_failed";
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    let heartbeat: NodeJS.Timeout | undefined;
    let checking = false;
    const closeBrowser = () => { void browser?.close().catch(() => undefined); };
    const next = () => call<Pending>("next", { leaseId });
    active.addEventListener("abort", closeBrowser, { once: true });
    try {
      let work = await next();
      if (work.item) {
        reason = "configuration";
        const credentials = readEagentLogin(environment);
        reason = "portal_unavailable";
        heartbeat = setInterval(() => {
          if (checking || active.aborted) return;
          checking = true;
          void next().catch(() => ownership.abort()).finally(() => { checking = false; });
        }, 12_000);
        browser = await chromium.launch({ ...launchOptions, timeout: 20_000 });
        active.throwIfAborted();
        const context = await browser.newContext({ locale: "pl-PL", timezoneId: "Europe/Warsaw", acceptDownloads: false });
        const page = await context.newPage();
        page.setDefaultTimeout(15_000);
        page.setDefaultNavigationTimeout(20_000);
        const portal = new EagentVehiclePortal(page);
        active.throwIfAborted();
        reason = "portal_authentication_failed";
        await portal.signIn(credentials);
        while (work.item && !active.aborted) {
          const item = work.item;
          reason = "portal_unavailable";
          const outcome = await portal.readVehicle(item.registration).catch(async () => {
            await delay(3_000, undefined, { signal: active });
            await next();
            reason = "portal_authentication_failed";
            await portal.signIn(credentials);
            reason = "portal_unavailable";
            return portal.readVehicle(item.registration);
          });
          if (active.aborted) return;
          reason = "checkpoint_failed";
          await call("checkpoint", { leaseId, itemId: item.id, outcome });
          work = await next();
        }
      }
      if (active.aborted) return;
      reason = "publication_failed";
      await browser?.close();
      await call("finish", { leaseId });
    } catch (error) {
      clearInterval(heartbeat);
      await browser?.close().catch(() => undefined);
      if (active.aborted || error instanceof LeaseLost) return;
      await call("pause", { leaseId, reason }).catch(() => undefined);
      console.warn("PZU_EXPORT_WORKER_PAUSED", reason);
    } finally {
      clearInterval(heartbeat);
      active.removeEventListener("abort", closeBrowser);
      ownership.abort();
      await browser?.close().catch(() => undefined);
    }
  }, { connection, concurrency: 1, maxStalledCount: 1 });
  worker.on("error", () => console.error("PZU_EXPORT_QUEUE_ERROR"));
  worker.on("failed", () => console.error("PZU_EXPORT_JOB_FAILED"));
  return worker;
}
