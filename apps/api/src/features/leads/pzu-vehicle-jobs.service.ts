import { createHash } from "node:crypto";
import { normalizeVehicleRegistration, pzuVehicleFieldMaxLength, pzuVehicleFields, pzuVehicleQueue, type PzuVehicleInput } from "@goldis/core";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from "@nestjs/common";
import { Queue } from "bullmq";
import { loadApiSecretConfig } from "../../infrastructure/config";
import { PzuVehicleJobRepository } from "./pzu-vehicle-job.repository";
import { canAccessTool, type ToolPrincipal } from "../authorization/public";
import { decryptStoredArtifactBytes, encryptArtifactBytes } from "../results/public";
import { BusinessLeadService } from "./business-leads.service";
import { exportPzuVehicles, validatePzuVehicle } from "./pzu-vehicle-export";
import { companyExcelFileName } from "./company-excel-file-name";

type Actor = { tenantId: string; userId: string; role: string };
export const isPzuJobId = (id: unknown): id is string =>
  typeof id === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);

@Injectable()
export class PzuVehicleJobs implements OnModuleInit, OnModuleDestroy {
  private readonly records = new PzuVehicleJobRepository();
  private queue?: Queue;
  private timer?: ReturnType<typeof setInterval>;
  private dispatching = false;
  private reconciling = false;
  private stopping = false;

  constructor(@Inject(BusinessLeadService) private readonly leads: BusinessLeadService) {}

  get enabled() { return process.env.PZU_VEHICLE_EXPORT_ENABLED === "1"; }

  onModuleInit() {
    if (!this.enabled) return;
    this.timer = setInterval(() => void this.reconcile(), 5_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    this.stopping = true;
    clearInterval(this.timer);
    await this.queue?.close();
  }

  private async reconcile() {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const [job] = await this.records.queued();
      if (job && !this.stopping) void this.dispatch(job);
    } catch {
      console.warn("PZU_EXPORT_RECONCILE_FAILED");
    } finally { this.reconciling = false; }
  }

  private async dispatch({ id, generation }: { id: string; generation: number }) {
    if (this.dispatching) return;
    this.dispatching = true;
    try {
      if (!this.queue) {
        const url = new URL(loadApiSecretConfig().redisUrl ?? "");
        this.queue = new Queue(pzuVehicleQueue, { connection: {
          host: url.hostname, port: Number(url.port || 6379), db: Number(url.pathname.slice(1) || 0),
          username: decodeURIComponent(url.username) || undefined, password: decodeURIComponent(url.password) || undefined,
          tls: url.protocol === "rediss:" ? {} : undefined, maxRetriesPerRequest: 1, commandTimeout: 5_000,
        } });
        this.queue.on("error", () => console.warn("PZU_EXPORT_QUEUE_CONNECTION_ERROR"));
      }
      await this.queue.add("export", { id, generation }, {
        jobId: `${id}-${generation}`, removeOnComplete: true, removeOnFail: true,
      });
    } catch {
      console.warn("PZU_EXPORT_DISPATCH_FAILED");
      const failedQueue = this.queue;
      this.queue = undefined;
      await failedQueue?.close().catch(() => undefined);
    } finally { this.dispatching = false; }
  }

  private async requireAccess(actor: Actor, leadId: string, runId: string, execute = false) {
    const principal = actor as ToolPrincipal;
    if (!await canAccessTool(principal, "oc-policy-verification", "download_results")
      || (execute && !await canAccessTool(principal, "oc-policy-verification", "execute"))) throw new ForbiddenException();
    const lead = await this.leads.get(actor, leadId);
    if (!lead.runs.includes(runId)) throw new NotFoundException();
    return lead;
  }

  async start(actor: Actor, leadId: string, runId: string, key: unknown) {
    if (!this.enabled) throw new ServiceUnavailableException("Eksport PZU jest wyłączony");
    if (!isPzuJobId(key)) throw new BadRequestException("Brak identyfikatora żądania");
    await this.requireAccess(actor, leadId, runId, true);
    const source = await this.leads.vehicleDetails(actor, leadId, runId);
    return this.records.create(actor.tenantId, actor.userId, leadId, runId, key, source);
  }

  async list(actor: Actor, leadId: string, runId: string) {
    await this.requireAccess(actor, leadId, runId);
    const jobs = await this.records.list(actor.tenantId, leadId, runId);
    return { enabled: this.enabled, jobs };
  }

  private async scoped(actor: Actor, leadId: string, runId: string, id: string, execute = false) {
    if (!isPzuJobId(id)) throw new NotFoundException();
    const lead = await this.requireAccess(actor, leadId, runId, execute);
    const job = await this.records.scoped(actor.tenantId, leadId, runId, id);
    return { lead, job };
  }

  async status(actor: Actor, leadId: string, runId: string, id: string) {
    const { job } = await this.scoped(actor, leadId, runId, id);
    const items = await this.records.items(id);
    return { ...job, total: items.length, processed: items.filter((x) => x.status !== "pending").length,
      exported: items.filter((x) => x.status === "complete").length,
      skipped: items.filter((x) => x.status !== "pending" && x.status !== "complete") };
  }

  async resume(actor: Actor, leadId: string, runId: string, id: string) {
    if (!this.enabled) throw new ServiceUnavailableException("Eksport PZU jest wyłączony");
    await this.scoped(actor, leadId, runId, id, true);
    await this.records.resume(id, actor.userId);
    return this.status(actor, leadId, runId, id);
  }

  async workbook(actor: Actor, leadId: string, runId: string, id: string) {
    const { lead } = await this.scoped(actor, leadId, runId, id);
    const row = await this.records.workbook(id);
    const stored = decryptStoredArtifactBytes(id, row.workbook);
    if (!stored.encrypted || createHash("sha256").update(stored.bytes).digest("hex") !== row.checksum) {
      throw new ServiceUnavailableException("Nie można odczytać pliku PZU");
    }
    return { bytes: stored.bytes, fileName: companyExcelFileName("pojazdy-pzu", lead.company) };
  }

  claim(id: string, generation: number) { return this.records.claim(id, generation); }

  private async authorizeLease(id: string, leaseId: string) {
    const { job, membership } = await this.records.renew(id, leaseId);
    try {
      if (!membership) throw new ForbiddenException();
      await this.requireAccess({ tenantId: job.tenant_id, userId: job.execution_user, role: membership.role }, job.lead_id, job.run_id, true);
    } catch (error) {
      if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error;
      await this.pause(id, leaseId, "source_unavailable");
      throw new ConflictException();
    }
  }

  async next(id: string, leaseId: string) {
    await this.authorizeLease(id, leaseId);
    return this.records.pending(id, leaseId);
  }

  pause(id: string, leaseId: string, reason: string) { return this.records.pause(id, leaseId, reason); }

  async checkpoint(id: string, leaseId: string, itemId: string, outcome: unknown) {
    if (!outcome || typeof outcome !== "object") throw new BadRequestException();
    const { kind, vehicle } = outcome as { kind?: string; vehicle?: Partial<PzuVehicleInput> };
    let status: string;
    let fields: string[] | null = null;
    let ciphertext: Buffer | null = null;
    if (kind === "found") {
      if (!vehicle || !pzuVehicleFields.every((field) => vehicle[field] === null
        || (typeof vehicle[field] === "string" && vehicle[field]!.length <= pzuVehicleFieldMaxLength))) throw new BadRequestException();
      if (vehicle.vehicleValue != null && (typeof vehicle.vehicleValue !== "string"
        || vehicle.vehicleValue.length > pzuVehicleFieldMaxLength)) throw new BadRequestException();
      const checked = validatePzuVehicle(vehicle as PzuVehicleInput);
      fields = checked.missing;
      status = checked.exportable ? "complete" : "incomplete";
      if (checked.exportable) ciphertext = encryptArtifactBytes(itemId, Buffer.from(JSON.stringify(checked.values)));
    } else {
      if (kind !== "not_found" && kind !== "registration_mismatch") throw new BadRequestException();
      status = kind;
    }

    const registrationKey = kind === "found" ? normalizeVehicleRegistration(vehicle?.registration ?? "") : null;
    await this.authorizeLease(id, leaseId);
    return this.records.checkpoint(id, leaseId, itemId, registrationKey, status, fields, ciphertext);
  }

  async finish(id: string, leaseId: string) {
    if ((await this.next(id, leaseId)).item) throw new ConflictException();
    const items = await this.records.completed(id);
    const inputs = items.map(({ id: itemId, result }) => {
      const decrypted = decryptStoredArtifactBytes(itemId, result!);
      if (!decrypted.encrypted) throw new Error("PZU_CHECKPOINT_NOT_ENCRYPTED");
      return JSON.parse(decrypted.bytes.toString("utf8")) as PzuVehicleInput;
    });
    const file = inputs.length ? await exportPzuVehicles(inputs) : null;
    if (file && file.count !== inputs.length) throw new Error("PZU_CHECKPOINT_INVALID");
    if ((await this.next(id, leaseId)).item) throw new ConflictException();
    return this.records.finish(id, leaseId, file ? encryptArtifactBytes(id, file.bytes) : null,
      file ? createHash("sha256").update(file.bytes).digest("hex") : null);
  }
}
