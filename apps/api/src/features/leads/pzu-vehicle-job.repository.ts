import { randomUUID } from "node:crypto";
import { normalizeVehicleRegistration, pzuVehicleFieldMaxLength } from "@goldis/core";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { QueryTypes, type Transaction } from "sequelize";
import { LeadResultSnapshot, sequelize, TenantMembership, User } from "../../infrastructure/database/db";

type Job = { id: string; tenant_id: string; lead_id: string; run_id: string; execution_user: string; status: string; reason: string | null; generation: number };
type Item = { id: string; ordinal: number; registration: string | null; status: string; fields: string[] | null; result: Buffer | null };
function select<T extends object>(sql: string, bind: Record<string, unknown> = {}, transaction?: Transaction): Promise<T[]> {
  return sequelize.query<T>(sql, { bind, transaction, type: QueryTypes.SELECT });
}

export class PzuVehicleJobRepository {
  async queued() {
    await select(`UPDATE pzu_vehicle_exports
      SET status=CASE WHEN lease_recoveries < 2 THEN 'queued' ELSE 'paused' END,
          reason=CASE WHEN lease_recoveries < 2 THEN NULL ELSE 'worker_interrupted' END,
          lease_recoveries=lease_recoveries+1, generation=generation+1,
          queued_at=now(), lease_id=NULL, lease_until=NULL
      WHERE id IN (SELECT id FROM pzu_vehicle_exports
        WHERE status='running' AND lease_until <= now() FOR UPDATE SKIP LOCKED)
      RETURNING id`);
    await select(`UPDATE pzu_vehicle_exports SET status='paused', reason='queue_timeout'
      WHERE id IN (SELECT id FROM pzu_vehicle_exports
        WHERE status='queued' AND queued_at <= now()-interval '2 hours'
        ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED)
      RETURNING id`);
    return select<{ id: string; generation: number }>(`SELECT id, generation FROM pzu_vehicle_exports
      WHERE status='queued' AND queued_at > now()-interval '2 hours'
        AND NOT EXISTS (SELECT 1 FROM pzu_vehicle_exports WHERE status='running')
        AND NOT EXISTS (SELECT 1 FROM pzu_vehicle_exports WHERE portal_retry_after>now())
      ORDER BY created_at, id LIMIT 1`);
  }

  async create(tenantId: string, userId: string, leadId: string, runId: string, key: string, source: { items: { registration: string | null; sourceOrdinal: number }[] }) {
    return sequelize.transaction(async (tx) => {
      await select("SELECT pg_advisory_xact_lock(hashtext($leadId))", { leadId }, tx);
      const [existing] = await select<Job>(`SELECT id, status FROM pzu_vehicle_exports WHERE lead_id=$leadId AND run_id=$runId
        AND tenant_id=$tenantId AND (status IN ('queued','running','paused') OR (request_key=$key AND requested_by=$userId))
        ORDER BY (request_key=$key AND requested_by=$userId) DESC, created_at DESC LIMIT 1`,
      { leadId, runId, tenantId, key, userId }, tx);
      if (existing) return existing;
      const saved = await LeadResultSnapshot.findOne({ where: { tenantId, leadId, originalRunId: runId }, transaction: tx });
      const seen = new Set<string>();
      const items = source.items.map(({ registration, sourceOrdinal }) => {
        const normalized = normalizeVehicleRegistration(registration ?? "");
        const valid = normalized && normalized !== "BRAK" && (registration?.length ?? 0) <= pzuVehicleFieldMaxLength;
        const status = !valid ? "missing_registration" : seen.has(normalized) ? "duplicate" : "pending";
        if (valid) seen.add(normalized);
        return { id: randomUUID(), ordinal: sourceOrdinal, registration, registration_key: status === "pending" ? normalized : null, status };
      });
      const id = randomUUID();
      const status = items.some((item) => item.status === "pending") ? "queued" : "empty";
      await select(`INSERT INTO pzu_vehicle_exports
        (id,tenant_id,lead_id,run_id,requested_by,execution_user,request_key,live_run_id,snapshot_id,status)
        VALUES ($id,$tenantId,$leadId,$runId,$userId,$userId,$key,$liveRun,$snapshot,$status) RETURNING id`,
      { id, tenantId, leadId, runId, userId, key, liveRun: saved ? null : runId, snapshot: saved?.snapshotId ?? null, status }, tx);
      await select(`INSERT INTO pzu_vehicle_export_items(id,export_id,ordinal,registration,registration_key,status)
        SELECT id,$id,ordinal,registration,registration_key,status FROM jsonb_to_recordset($items::jsonb)
        AS item(id uuid, ordinal integer, registration text, registration_key text, status text) RETURNING id`,
      { id, items: JSON.stringify(items) }, tx);
      return { id, status };
    });
  }

  async list(tenantId: string, leadId: string, runId: string) {
    const jobs = await select<{ id: string; status: string }>(
      `SELECT id,status FROM pzu_vehicle_exports WHERE tenant_id=$tenantId AND lead_id=$leadId AND run_id=$runId
       ORDER BY (status IN ('queued','running','paused')) DESC, created_at DESC, id LIMIT 20`,
      { tenantId, leadId, runId });
    return jobs;
  }

  async scoped(tenantId: string, leadId: string, runId: string, id: string) {
    const [job] = await select<Pick<Job, "id" | "status" | "reason">>(`SELECT id,status,reason FROM pzu_vehicle_exports
      WHERE tenant_id=$tenantId AND lead_id=$leadId AND run_id=$runId AND id=$id`,
    { tenantId, leadId, runId, id });
    if (!job) throw new NotFoundException();
    return job;
  }

  async items(id: string) {
    const items = await select<Item>(`SELECT ordinal,registration,status,fields FROM pzu_vehicle_export_items
      WHERE export_id=$id ORDER BY ordinal`, { id });
    return items;
  }

  async resume(id: string, user: string) {
    await select(`UPDATE pzu_vehicle_exports SET status='queued',reason=NULL,generation=generation+1,
        execution_user=$user,queued_at=now(),lease_recoveries=0
      WHERE id=$id AND status='paused' RETURNING id`, { id, user });
  }

  async workbook(id: string) {
    const [row] = await select<{ workbook: Buffer; checksum: string }>(
      "SELECT workbook,checksum FROM pzu_vehicle_exports WHERE id=$id AND status='ready'", { id });
    if (!row) throw new NotFoundException();
    return row;
  }

  async claim(id: string, generation: number) {
    const leaseId = randomUUID();
    const [job] = await sequelize.transaction(async (tx) => {
      const [lock] = await select<{ acquired: boolean }>(
        "SELECT pg_try_advisory_xact_lock(205746858, 2) AS acquired", {}, tx);
      if (!lock?.acquired) return [];
      return select<Job>(`UPDATE pzu_vehicle_exports SET status='running',lease_id=$leaseId,lease_until=now()+interval '60 seconds'
        WHERE id=$id AND generation=$generation AND status='queued'
        AND queued_at > now()-interval '2 hours'
        AND NOT EXISTS (SELECT 1 FROM pzu_vehicle_exports WHERE portal_retry_after>now())
        AND NOT EXISTS (SELECT 1 FROM pzu_vehicle_exports WHERE status='running') RETURNING id`,
      { id, generation, leaseId }, tx);
    });
    return { leaseId: job ? leaseId : null };
  }

  async renew(id: string, leaseId: string) {
    const [job] = await select<Job>(`UPDATE pzu_vehicle_exports SET lease_until=now()+interval '60 seconds'
      WHERE id=$id AND lease_id=$leaseId AND lease_until>now() AND status='running' RETURNING *`, { id, leaseId });
    if (!job) throw new ConflictException();
    const membership = await TenantMembership.findOne({
      where: { tenantId: job.tenant_id, userId: job.execution_user, status: "active" },
      include: [{ model: User, required: true, where: { status: "active" }, attributes: [] }],
      attributes: ["role"],
    });
    return { job, membership };
  }

  async pending(id: string, leaseId: string) {
    const [item] = await select<Pick<Item, "id" | "registration">>(`SELECT id,registration FROM pzu_vehicle_export_items
      WHERE export_id=$id AND status='pending'
      AND EXISTS (SELECT 1 FROM pzu_vehicle_exports WHERE id=$id AND status='running'
        AND lease_id=$leaseId AND lease_until>now())
      ORDER BY ordinal,id LIMIT 1`, { id, leaseId });
    return { item: item ?? null };
  }

  async pause(id: string, leaseId: string, reason: string) {
    const rows = await select(`UPDATE pzu_vehicle_exports SET status='paused',reason=$reason,lease_id=NULL,lease_until=NULL,
      portal_retry_after=CASE WHEN $reason='portal_authentication_failed' THEN now()+interval '5 minutes' ELSE NULL END
      WHERE id=$id AND lease_id=$leaseId AND lease_until>now() AND status='running' RETURNING id`, { id, leaseId, reason });
    if (!rows.length) throw new ConflictException();
    return { paused: true };
  }

  async checkpoint(id: string, leaseId: string, itemId: string, registrationKey: string | null, status: string, fields: string[] | null, ciphertext: Buffer | null) {
    await sequelize.transaction(async (tx) => {
      const [job] = await select(`SELECT id FROM pzu_vehicle_exports WHERE id=$id AND lease_id=$leaseId AND lease_until>now()
        AND status='running' FOR UPDATE`, { id, leaseId }, tx);
      if (!job) throw new ConflictException();
      const [item] = await select<{ registration_key: string; status: string }>(
        "SELECT registration_key,status FROM pzu_vehicle_export_items WHERE export_id=$id AND id=$itemId", { id, itemId }, tx);
      if (!item) throw new NotFoundException();
      if (item.status !== "pending") return;
      if (registrationKey !== null && registrationKey !== item.registration_key) {
        status = "registration_mismatch";
        fields = null;
        ciphertext = null;
      }
      await select(`UPDATE pzu_vehicle_export_items SET status=$status,fields=$fields,result=$ciphertext
        WHERE id=$itemId RETURNING id`, { itemId, status, fields, ciphertext }, tx);
    });
    return { saved: true };
  }

  async completed(id: string) {
    const items = await select<Pick<Item, "id" | "result">>(`SELECT id,result FROM pzu_vehicle_export_items
      WHERE export_id=$id AND status='complete' ORDER BY ordinal`, { id });
    return items;
  }

  async finish(id: string, leaseId: string, workbook: Buffer | null, checksum: string | null) {
    await sequelize.transaction(async (tx) => {
      const rows = await select(`UPDATE pzu_vehicle_exports SET status=$status,workbook=$workbook,checksum=$checksum,
        lease_id=NULL,lease_until=NULL WHERE id=$id AND lease_id=$leaseId AND status='running' AND lease_until>now()
        AND NOT EXISTS (SELECT 1 FROM pzu_vehicle_export_items WHERE export_id=$id AND status='pending') RETURNING id`,
      { id, leaseId, status: workbook ? "ready" : "empty", workbook, checksum }, tx);
      if (!rows.length) throw new ConflictException();
      await select("UPDATE pzu_vehicle_export_items SET result=NULL WHERE export_id=$id AND result IS NOT NULL RETURNING id", { id }, tx);
    });
    return { finished: true };
  }
}
