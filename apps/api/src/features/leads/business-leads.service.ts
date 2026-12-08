import { createHash, randomUUID } from "node:crypto";
import { normalizeVehicleRegistration, policyMatchesDate } from "@goldis/core";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import ExcelJS from "exceljs";
import { Op, QueryTypes, type Transaction as SequelizeTransaction, Transaction } from "sequelize";
import { isResourceTombstoned } from "../../contracts/deletion-barrier";
import {
  AutomationRun,
  BusinessLead,
  CanonicalEntity,
  LeadAllocation,
  LeadResultSnapshot,
  LeadRunLink,
  OcPolicyRecord,
  ResultSet,
  SourceEntityLink,
  SourceRow,
  sequelize,
  TenantMembership,
  User,
} from "../../infrastructure/database/db";
import { sanitizePublicPhone, sanitizePublicText } from "../../infrastructure/http";
import { recordAuditEvent } from "../audit";
import { canAccessTool } from "../authorization/public";
import { NotificationService } from "../notifications/public";
import { buildLeadSnapshotWorkbook, materializeLeadResultSnapshots } from "../results/public";
import {
  encodeLeadCursor,
  type LeadScopeInput,
  leadScopePredicate,
  leadScopeReplacements,
  normalizeLeadQuery,
  uniquePoolCompanyPredicate,
} from "./lead-query";
import { LeadRecordRepository } from "./lead-record.repository";
import { buildBasicVehicleWorkbook } from "./basic-vehicle-workbook";
import { companyExcelFileName } from "./company-excel-file-name";

const toolId = "oc-policy-verification";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const keyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,119}$/;

type Actor = Readonly<{ tenantId: string; userId: string; role: string }>;
type GroupInput = Readonly<{ groupId: string; canonicalEntityId: string; leadIdentityKey: string }>;

export function selectVehicleRegistrations(items: ReadonlyArray<{ registration: string | null; sourceOrdinal: number }>) {
  const seen = new Set<string>();
  const registrations: string[] = [];
  const skipped: number[] = [];
  for (const item of items) {
    const registration = item.registration?.trim() ?? "";
    const key = normalizeVehicleRegistration(registration);
    if (!key || key === "BRAK") skipped.push(item.sourceOrdinal);
    else if (!seen.has(key)) {
      seen.add(key);
      registrations.push(registration);
    }
  }
  return { registrations, skipped, duplicates: items.length - skipped.length - registrations.length };
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

function parseStatus(value: unknown): BusinessLead["contactStatus"] {
  if (value === "not_contacted" || value === "contacted" || value === "offer_accepted" || value === "not_interested") return value;
  throw new BadRequestException("Wybierz jeden z dostępnych statusów kontaktu");
}

function roleCanRead(role: string): boolean {
  return ["operator", "manager", "admin", "reviewer"].includes(role);
}
function roleCanAssign(role: string): boolean {
  return role === "manager" || role === "admin";
}

function allocationCandidateWhere(): string {
  return `lead.tenant_id = :tenantId AND lead.tool_id = :toolId
    AND lead.result_status = 'ready' AND lead.contact_status = 'not_contacted' AND lead.assigned_to_user_id = :userId
    AND ${uniquePoolCompanyPredicate()}
    AND result_set.batch_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM resource_tombstones deletion WHERE deletion.tenant_id = result_set.tenant_id
      AND deletion.resource_type = 'import' AND deletion.resource_id = result_set.batch_id AND deletion.state <> 'completed')
    AND (:resultSetId IS NULL OR lead.result_set_id = CAST(:resultSetId AS uuid))`;
}

@Injectable()
export class BusinessLeadService {
  private readonly records = new LeadRecordRepository();
  constructor(@Optional() @Inject(NotificationService) private readonly notifications?: NotificationService) {}

  /** Adds one company lead per logical result set, even when its people span chunks. */
  async attachSubmissionGroups(
    resultSetId: string,
    groups: readonly GroupInput[],
    transaction: Transaction,
  ): Promise<void> {
    if (!groups.length) return;
    const resultSet = await this.records.getResultSet(resultSetId, transaction);
    if (!resultSet || !["queued", "running", "waiting_attention"].includes(resultSet.status)) {
      throw new ConflictException("Operacja nie przyjmuje już nowych wyników");
    }
    if (resultSet.toolId !== toolId) throw new ConflictException("Nieobsługiwane narzędzie dla listy leadów");

    // Resolve source rows through immutable submission items so each company
    // stays attached to the operation that accepted it, including later chunks.
    const createdAt = new Date();
    const byEntity = new Map<string, GroupInput[]>();
    for (const group of groups) {
      const entries = byEntity.get(group.canonicalEntityId) ?? [];
      entries.push(group);
      byEntity.set(group.canonicalEntityId, entries);
    }
    for (const [canonicalEntityId, companyGroups] of byEntity) {
      const canonical = await this.records.getCanonical({
        where: { canonicalEntityId, tenantId: resultSet.tenantId },
        transaction,
      });
      if (!canonical) throw new ConflictException("Nie znaleziono firmy dla wyniku automatyzacji");
      const groupIds = companyGroups.map((item) => item.groupId);
      const items = await sequelize.query<{ sourceRowId: string }>(
        `SELECT DISTINCT source_row_id AS "sourceRowId"
           FROM run_submission_items
          WHERE group_id IN (:groupIds)
          ORDER BY source_row_id`,
        { replacements: { groupIds }, type: QueryTypes.SELECT, transaction },
      );
      const linkedRows = await SourceEntityLink.findAll({
        where: { tenantId: resultSet.tenantId, canonicalEntityId },
        attributes: ["sourceRowId"],
        transaction,
      });
      const rowIds = [
        ...new Set([...items.map((item) => item.sourceRowId), ...linkedRows.map((item) => item.sourceRowId)]),
      ];
      const rows = rowIds.length
        ? await SourceRow.findAll({
            where: { batchId: resultSet.batchId, id: { [Op.in]: rowIds } },
            order: [["rowNumber", "ASC"]],
            transaction,
          })
        : [];
      if (!rows.length) throw new ConflictException("Nie znaleziono źródłowych wierszy firmy");

      let lead = await this.records.getLead({
        where: { resultSetId, canonicalEntityId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      const decisionMakers = [
        ...new Set(rows.map((row) => row.decisionMakerName?.trim()).filter((name): name is string => Boolean(name))),
      ];
      const sourceRowIds = [...new Set(rows.map((row) => row.id))];
      const contactData = rows.flatMap((row) => [
        ...(row.mobile.trim() ? [{ type: "mobile" as const, value: row.mobile.trim(), sourceRowId: row.id }] : []),
        ...(row.phone.trim() ? [{ type: "phone" as const, value: row.phone.trim(), sourceRowId: row.id }] : []),
        ...(row.email.trim() ? [{ type: "email" as const, value: row.email.trim(), sourceRowId: row.id }] : []),
      ]);
      if (!lead) {
        lead = await BusinessLead.create(
          {
            leadId: randomUUID(),
            resultSetId,
            tenantId: resultSet.tenantId,
            toolId: resultSet.toolId,
            canonicalEntityId,
            sourceRowIds,
            companyName: rows[0].companyName,
            nip: canonical.nipNormalized,
            regon: canonical.regon,
            address: rows[0].address,
            postalCode: rows[0].postalCode,
            city: rows[0].city,
            decisionMakerNames: decisionMakers,
            contactData,
            resultStatus: "processing",
            contactStatus: "not_contacted",
            assignedToUserId: resultSet.actorUserId,
            assignedByUserId: resultSet.actorUserId,
            assignedAt: createdAt,
            contactStatusVersion: 1,
            contactStatusUpdatedAt: null,
            createdAt,
            updatedAt: createdAt,
          },
          { transaction },
        );
      } else {
        lead.sourceRowIds = [...new Set([...lead.sourceRowIds, ...sourceRowIds])];
        lead.decisionMakerNames = [...new Set([...lead.decisionMakerNames, ...decisionMakers])];
        const knownContacts = new Set(
          lead.contactData.map((item) => `${item.type}\0${item.value}\0${item.sourceRowId}`),
        );
        lead.contactData = [
          ...lead.contactData,
          ...contactData.filter((item) => !knownContacts.has(`${item.type}\0${item.value}\0${item.sourceRowId}`)),
        ];
        lead.updatedAt = createdAt;
        await lead.save({ transaction });
      }
      // ON CONFLICT keeps retries idempotent without Sequelize's pg_temp helper,
      // which requires TEMPORARY privileges that the API role must not have.
      await LeadRunLink.bulkCreate(
        companyGroups.map((group) => ({
          linkId: randomUUID(),
          tenantId: resultSet.tenantId,
          leadId: lead.leadId,
          groupId: group.groupId,
          createdAt,
        })),
        { transaction, ignoreDuplicates: true },
      );
    }
    resultSet.status = "running";
    resultSet.updatedAt = createdAt;
    await resultSet.save({ transaction });
  }

  /** Close the operation and settle its remaining unpublished companies. */
  async completeResultSet(
    resultSetId: string,
    terminal: "completed" | "cancelled" | "failed",
    transaction: Transaction,
  ) {
    const resultSet = await this.records.getResultSet(resultSetId, transaction);
    if (!resultSet) return;
    const wasTerminal =
      resultSet.finishedAt !== null || ["completed", "cancelled", "failed"].includes(resultSet.status);
    const now = new Date();
    resultSet.status = terminal;
    resultSet.finishedAt = now;
    resultSet.updatedAt = now;
    await resultSet.save({ transaction });
    const leads = await BusinessLead.findAll({ where: { resultSetId }, transaction, lock: transaction.LOCK.UPDATE });
    if (terminal !== "completed") {
      // Published results and assignments survive cancellation of the remainder.
      await BusinessLead.update({ resultStatus: "failed", updatedAt: now }, {
        where: { resultSetId, resultStatus: "processing" }, transaction,
      });
      return;
    }
    for (const lead of leads) {
      if (lead.resultStatus === "ready") continue;
      const runStates = await sequelize.query<{ status: string | null }>(
        `SELECT run.status
           FROM lead_run_links link
           JOIN run_submission_groups grp ON grp.group_id = link.group_id AND grp.tenant_id = link.tenant_id
           LEFT JOIN automation_runs run ON run.id = grp.run_id
          WHERE link.lead_id = :leadId AND link.tenant_id = :tenantId`,
        { replacements: { leadId: lead.leadId, tenantId: lead.tenantId }, type: QueryTypes.SELECT, transaction },
      );
      const terminalStatuses = new Set(["completed", "failed", "no_matching_policies", "cancelled"]);
      const complete =
        runStates.length > 0 &&
        runStates.some((item) => item.status === "completed") &&
        runStates.every((item) => item.status !== null && terminalStatuses.has(item.status));
      lead.resultStatus = complete ? "ready" : "failed";
      lead.updatedAt = now;
      await lead.save({ transaction });
      if (lead.resultStatus === "ready") await materializeLeadResultSnapshots(lead, resultSet, transaction);
    }
    if (terminal === "completed" && !wasTerminal) {
      await this.notifications?.recordResultSetEvent(resultSet, "result_ready", transaction);
    }
  }

  private async requireReadAccess(actor: Actor) {
    if (!roleCanRead(actor.role)) throw new ForbiddenException("Ta rola nie ma dostępu do wyników firm");
    if (
      !(await canAccessTool(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          role: actor.role as "operator" | "manager" | "admin" | "reviewer" | "auditor",
        },
        toolId,
        "view_results",
      ))
    ) {
      throw new ForbiddenException("Brak prawa do odczytu wyników automatyzacji OC");
    }
    await this.publishReadyResults(actor.tenantId);
  }

  /** Publish complete companies independently, without closing their parent operation. */
  async publishReadyResults(tenantId: string): Promise<void> {
    const candidates = await sequelize.query<{ resultSetId: string }>(
      `SELECT DISTINCT result_set.result_set_id AS "resultSetId"
         FROM result_sets result_set JOIN business_leads lead
           ON lead.result_set_id = result_set.result_set_id AND lead.tenant_id = result_set.tenant_id
        WHERE result_set.tenant_id = :tenantId AND result_set.tool_id = :toolId
          AND result_set.status IN ('queued', 'running', 'waiting_attention')
          AND lead.result_status = 'processing'
        ORDER BY result_set.result_set_id`,
      { replacements: { tenantId, toolId }, type: QueryTypes.SELECT },
    );
    for (const { resultSetId } of candidates) {
      await sequelize.transaction(async (transaction) => {
        // Same lock order as admission/finalization: parent first, then companies.
        const resultSet = await this.records.getResultSet(resultSetId, transaction);
        if (!resultSet || resultSet.tenantId !== tenantId
          || !["queued", "running", "waiting_attention"].includes(resultSet.status) || !resultSet.batchId
          || await isResourceTombstoned("import", resultSet.batchId, transaction)) return;
        const eligible = await sequelize.query<{ leadId: string }>(
          `SELECT lead.lead_id AS "leadId" FROM business_leads lead
            WHERE lead.result_set_id = :resultSetId AND lead.tenant_id = :tenantId
              AND lead.result_status = 'processing'
              AND EXISTS (SELECT 1 FROM lead_run_links link
                JOIN run_submission_groups grp ON grp.group_id = link.group_id AND grp.tenant_id = link.tenant_id
                JOIN automation_runs run ON run.id = grp.run_id
                WHERE link.lead_id = lead.lead_id AND link.tenant_id = lead.tenant_id AND run.status = 'completed')
              AND NOT EXISTS (SELECT 1 FROM lead_run_links link
                JOIN run_submission_groups grp ON grp.group_id = link.group_id AND grp.tenant_id = link.tenant_id
                LEFT JOIN automation_runs run ON run.id = grp.run_id
                WHERE link.lead_id = lead.lead_id AND link.tenant_id = lead.tenant_id
                  AND (grp.admission_state <> 'accepted' OR run.status IS NULL
                    OR run.status NOT IN ('completed','failed','no_matching_policies','cancelled')))
              AND NOT EXISTS (SELECT 1 FROM prepared_set_chunks chunk
                JOIN source_rows src ON src.batch_id = :batchId AND chunk.row_numbers @> jsonb_build_array(src.row_number)
                JOIN source_entity_links entity ON entity.source_row_id = src.id
                  AND entity.tenant_id = lead.tenant_id AND entity.canonical_entity_id = lead.canonical_entity_id
                WHERE chunk.execution_id = :sourceId AND chunk.child_submission_id IS NULL
                  AND chunk.status NOT IN ('cancelled','failed'))
            ORDER BY lead.lead_id FOR UPDATE OF lead`,
          { replacements: { resultSetId, tenantId, batchId: resultSet.batchId, sourceId: resultSet.sourceId },
            type: QueryTypes.SELECT, transaction },
        );
        for (const { leadId } of eligible) {
          const lead = await BusinessLead.findByPk(leadId, { transaction });
          if (!lead) continue;
          lead.resultStatus = "ready";
          lead.updatedAt = new Date();
          await lead.save({ transaction });
          // An invalid/incomplete snapshot rolls back publication of the company.
          await materializeLeadResultSnapshots(lead, resultSet, transaction);
          if (await LeadResultSnapshot.count({ where: { leadId, tenantId }, transaction }) === 0)
            throw new ConflictException("Nie można udostępnić leada bez zabezpieczonego wyniku");
        }
      });
    }
  }

  private mapLead(row: Record<string, unknown>, actor: Actor) {
    const status = String(row.contactStatus);
    return {
      id: row.leadId,
      resultSetId: row.resultSetId,
      automationId: row.toolId,
      operationId: row.sourceId,
      sourceImportId: row.sourceImportDeleted ? null : typeof row.batchId === "string" ? row.batchId : null,
      sourceImportDeleted: Boolean(row.sourceImportDeleted),
      sourceRowIds: Array.isArray(row.sourceRowIds)
        ? row.sourceRowIds.filter((item): item is string => typeof item === "string")
        : [],
      createdAt: new Date(String(row.createdAt)).toISOString(),
      referenceDate: String(row.referenceDate),
      company: sanitizePublicText(String(row.companyName)),
      nip: row.nip ? String(row.nip) : null,
      regon: row.regon ? String(row.regon) : null,
      address: sanitizePublicText(String(row.address ?? "")),
      postalCode: sanitizePublicText(String(row.postalCode ?? "")),
      city: sanitizePublicText(String(row.city ?? "")),
      decisionMakers: Array.isArray(row.decisionMakerNames)
        ? row.decisionMakerNames.filter((item): item is string => typeof item === "string").map(sanitizePublicText)
        : [],
      contacts: Array.isArray(row.contactData)
        ? row.contactData.flatMap((item) => {
            if (!item || typeof item !== "object") return [];
            const contact = item as Record<string, unknown>;
            if (
              (contact.type !== "mobile" && contact.type !== "phone" && contact.type !== "email") ||
              typeof contact.value !== "string"
            )
              return [];
            return [
              {
                type: contact.type,
                value:
                  contact.type === "phone" ? sanitizePublicPhone(contact.value) : sanitizePublicText(contact.value),
                sourceRowId: typeof contact.sourceRowId === "string" ? contact.sourceRowId : null,
              },
            ];
          })
        : [],
      resultStatus: row.resultStatus,
      contactStatus: status,
      contactStatusVersion: Number(row.contactStatusVersion),
      assignmentVersion: Number(row.assignmentVersion),
      contactStatusUpdatedAt: row.contactStatusUpdatedAt
        ? new Date(String(row.contactStatusUpdatedAt)).toISOString()
        : null,
      assignedToUserId: row.assignedToUserId ?? null,
      assignedTo: row.assignedTo ?? null,
      assignedByUserId: row.assignedByUserId ?? null,
      assignedAt: row.assignedAt ? new Date(String(row.assignedAt)).toISOString() : null,
      runCount: Number(row.runCount ?? 0),
      policyCount: Number(row.policyCount ?? 0),
      runs: Array.isArray(row.runIds) ? row.runIds.filter((item): item is string => typeof item === "string") : [],
      snapshots: Array.isArray(row.savedSnapshots)
        ? row.savedSnapshots.flatMap((item) => {
            if (!item || typeof item !== "object") return [];
            const snapshot = item as Record<string, unknown>;
            if (typeof snapshot.runId !== "string" || typeof snapshot.referenceDate !== "string") return [];
            return [
              {
                runId: snapshot.runId,
                referenceDate: snapshot.referenceDate,
                policyCount: Number(snapshot.policyCount ?? 0),
              },
            ];
          })
        : [],
      canEditContactStatus: roleCanRead(actor.role) &&
        (row.assignedToUserId === actor.userId || roleCanAssign(actor.role)),
      canReleaseAssignment: row.assignedToUserId === row.currentUserId && row.assignedByUserId != null && row.assignedByUserId !== row.currentUserId && row.batchId != null,
    };
  }

  async list(actor: Actor, input: LeadScopeInput) {
    await this.requireReadAccess(actor);
    const query = normalizeLeadQuery(input);
    const replacements = {
      ...leadScopeReplacements(actor, query),
      limit: query.limit + 1,
      cursorCreatedAt: query.cursor?.createdAt ?? null,
      cursorLeadId: query.cursor?.leadId ?? null,
      offset: query.page === null ? 0 : (query.page - 1) * query.limit,
    };
    const cursorOperator = query.direction === "previous" ? ">" : "<";
    const order = query.direction === "previous" ? "ASC" : "DESC";

    return sequelize.transaction(
      { isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true },
      async (transaction: SequelizeTransaction) => {
        // Older cursors lost milliseconds when a Date was converted to a string.
        // Recover the original timestamp from the anchor while it is still visible.
        if (query.cursor && /\.000Z$/.test(query.cursor.createdAt)) {
          const [anchor] = await sequelize.query<{ cursorCreatedAt: string }>(
            `SELECT to_char(lead.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorCreatedAt"
               FROM business_leads lead
               JOIN result_sets result_set ON result_set.result_set_id = lead.result_set_id AND result_set.tenant_id = lead.tenant_id
              WHERE ${leadScopePredicate()} AND lead.lead_id = CAST(:cursorLeadId AS uuid)
                AND date_trunc('second', lead.created_at) = CAST(:cursorCreatedAt AS timestamptz)
              LIMIT 1`,
            { replacements, type: QueryTypes.SELECT, transaction },
          );
          if (anchor) replacements.cursorCreatedAt = anchor.cursorCreatedAt;
        }
        const rows = await sequelize.query<Record<string, unknown>>(
          `SELECT lead.lead_id AS "leadId", lead.result_set_id AS "resultSetId", lead.tenant_id AS "tenantId",
              lead.tool_id AS "toolId", lead.source_row_ids AS "sourceRowIds", lead.company_name AS "companyName",
              lead.nip, lead.regon, lead.address, lead.postal_code AS "postalCode", lead.city,
              lead.decision_maker_names AS "decisionMakerNames", lead.contact_data AS "contactData",
              lead.result_status AS "resultStatus", lead.contact_status AS "contactStatus",
              lead.contact_status_version AS "contactStatusVersion", lead.contact_status_updated_at AS "contactStatusUpdatedAt",
              lead.assignment_version AS "assignmentVersion",
              lead.assigned_to_user_id AS "assignedToUserId", assignee.username AS "assignedTo",
              lead.assigned_by_user_id AS "assignedByUserId", lead.assigned_at AS "assignedAt",
              lead.created_at AS "createdAt", to_char(lead.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorCreatedAt", result_set.source_id AS "sourceId", result_set.batch_id AS "batchId",
              result_set.reference_date AS "referenceDate",
              (result_set.batch_id IS NULL OR EXISTS (SELECT 1 FROM resource_tombstones archived
                WHERE archived.tenant_id = result_set.tenant_id AND archived.resource_type = 'import'
                  AND archived.resource_id = result_set.batch_id AND archived.state <> 'completed')) AS "sourceImportDeleted",
              :userId AS "currentUserId", run_stats.run_count AS "runCount", run_stats.policy_count AS "policyCount",
              run_stats.run_ids AS "runIds",
              COALESCE((SELECT jsonb_agg(jsonb_build_object('runId', saved.original_run_id::text,
                  'referenceDate', saved.reference_date::text, 'policyCount', saved.policy_count)
                ORDER BY saved.reference_date, saved.original_run_id)
                FROM lead_result_snapshots saved WHERE saved.lead_id = lead.lead_id AND saved.tenant_id = lead.tenant_id), '[]'::jsonb) AS "savedSnapshots"
         FROM business_leads lead
         JOIN result_sets result_set ON result_set.result_set_id = lead.result_set_id AND result_set.tenant_id = lead.tenant_id
         LEFT JOIN tenant_memberships assignee_membership
           ON assignee_membership.tenant_id = lead.tenant_id AND assignee_membership.user_id = lead.assigned_to_user_id
         LEFT JOIN users assignee ON assignee.user_id = assignee_membership.user_id
         LEFT JOIN LATERAL (
           SELECT CASE WHEN result_set.batch_id IS NULL OR EXISTS (SELECT 1 FROM resource_tombstones archived
                    WHERE archived.tenant_id = result_set.tenant_id AND archived.resource_type = 'import'
                      AND archived.resource_id = result_set.batch_id AND archived.state <> 'completed') THEN
                    (SELECT count(*)::int FROM lead_result_snapshots saved WHERE saved.lead_id = lead.lead_id AND saved.tenant_id = lead.tenant_id)
                  ELSE (SELECT count(DISTINCT grp.group_id)::int FROM lead_run_links link
                    JOIN run_submission_groups grp ON grp.group_id = link.group_id AND grp.tenant_id = link.tenant_id
                   WHERE link.lead_id = lead.lead_id AND link.tenant_id = lead.tenant_id) END AS run_count,
                  CASE WHEN result_set.batch_id IS NULL OR EXISTS (SELECT 1 FROM resource_tombstones archived
                    WHERE archived.tenant_id = result_set.tenant_id AND archived.resource_type = 'import'
                      AND archived.resource_id = result_set.batch_id AND archived.state <> 'completed') THEN
                    (SELECT COALESCE(sum(saved.policy_count), 0)::int FROM lead_result_snapshots saved WHERE saved.lead_id = lead.lead_id AND saved.tenant_id = lead.tenant_id)
                  ELSE (SELECT COALESCE(sum(snapshot.total_count), 0)::int FROM lead_run_links link
                    JOIN run_submission_groups grp ON grp.group_id = link.group_id AND grp.tenant_id = link.tenant_id
                    LEFT JOIN oc_snapshots snapshot ON snapshot.run_id = grp.run_id
                   WHERE link.lead_id = lead.lead_id AND link.tenant_id = lead.tenant_id) END AS policy_count,
                  CASE WHEN result_set.batch_id IS NULL OR EXISTS (SELECT 1 FROM resource_tombstones archived
                    WHERE archived.tenant_id = result_set.tenant_id AND archived.resource_type = 'import'
                      AND archived.resource_id = result_set.batch_id AND archived.state <> 'completed') THEN
                    (SELECT array_agg(saved.original_run_id::text ORDER BY saved.reference_date, saved.original_run_id)
                       FROM lead_result_snapshots saved WHERE saved.lead_id = lead.lead_id AND saved.tenant_id = lead.tenant_id)
                  ELSE (SELECT array_agg(DISTINCT grp.run_id::text) FILTER (WHERE grp.run_id IS NOT NULL) FROM lead_run_links link
                    JOIN run_submission_groups grp ON grp.group_id = link.group_id AND grp.tenant_id = link.tenant_id
                   WHERE link.lead_id = lead.lead_id AND link.tenant_id = lead.tenant_id) END AS run_ids
         ) run_stats ON TRUE
        WHERE ${leadScopePredicate()}
          AND (:cursorCreatedAt IS NULL OR (lead.created_at, lead.lead_id) ${cursorOperator} (:cursorCreatedAt, CAST(:cursorLeadId AS uuid)))
        ORDER BY lead.created_at ${order}, lead.lead_id ${order}
        LIMIT :limit OFFSET :offset`,
          { replacements, type: QueryTypes.SELECT, transaction },
        );
        const hasMore = rows.length > query.limit;
        const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
        if (query.direction === "previous") pageRows.reverse();
        const items = pageRows.map((row) => this.mapLead(row, actor));

        let nextCursor: string | null = null;
        let previousCursor: string | null = null;
        if (items.length) {
          const first = pageRows[0];
          const last = pageRows[pageRows.length - 1];
          if (query.direction === "next") {
            if (query.cursor) previousCursor = encodeLeadCursor(String(first.cursorCreatedAt), String(first.leadId));
            if (hasMore) nextCursor = encodeLeadCursor(String(last.cursorCreatedAt), String(last.leadId));
          } else {
            if (hasMore) previousCursor = encodeLeadCursor(String(first.cursorCreatedAt), String(first.leadId));
            if (query.cursor) nextCursor = encodeLeadCursor(String(last.cursorCreatedAt), String(last.leadId));
          }
        }

        let summary: Record<string, unknown> | undefined;
        if (query.includeSummary) {
          const [aggregate] = await sequelize.query<Record<string, unknown>>(
            `SELECT
               count(*) FILTER (WHERE ${leadScopePredicate("scope")})::int AS "scopeTotal",
               count(*) FILTER (WHERE ${leadScopePredicate("all")})::int AS "matchingTotal",
               count(*) FILTER (WHERE ${leadScopePredicate("all")} AND lead.contact_status = 'not_contacted')::int AS "notContacted",
               count(*) FILTER (WHERE ${leadScopePredicate("all")} AND lead.contact_status = 'contacted')::int AS contacted,
               count(*) FILTER (WHERE ${leadScopePredicate("all")} AND lead.contact_status = 'offer_accepted')::int AS "offerAccepted",
               count(*) FILTER (WHERE ${leadScopePredicate("all")} AND lead.contact_status = 'not_interested')::int AS "notInterested",
               CURRENT_TIMESTAMP AS "checkedAt"
             FROM business_leads lead
             JOIN result_sets result_set ON result_set.result_set_id = lead.result_set_id AND result_set.tenant_id = lead.tenant_id
            WHERE lead.tenant_id = :tenantId AND lead.tool_id = :toolId`,
            { replacements, type: QueryTypes.SELECT, transaction },
          );
          summary = {
            scopeTotal: Number(aggregate?.scopeTotal ?? 0),
            matchingTotal: Number(aggregate?.matchingTotal ?? 0),
            byContactStatus: {
              not_contacted: Number(aggregate?.notContacted ?? 0),
              contacted: Number(aggregate?.contacted ?? 0),
              offer_accepted: Number(aggregate?.offerAccepted ?? 0),
              not_interested: Number(aggregate?.notInterested ?? 0),
            },
            checkedAt: new Date(String(aggregate?.checkedAt ?? new Date().toISOString())).toISOString(),
          };
        }

        return { items, nextCursor, previousCursor, ...(summary ? { summary } : {}) };
      },
    );
  }

  async navigation(actor: Actor, leadId: string, input: LeadScopeInput) {
    await this.requireReadAccess(actor);
    if (!uuidPattern.test(leadId)) throw new NotFoundException("Nie znaleziono wyniku firmy");
    const query = normalizeLeadQuery(input);
    const anchorScope = normalizeLeadQuery({ ...input, contactStatus: undefined, search: undefined });
    const replacements = { ...leadScopeReplacements(actor, query), leadId };
    const anchorReplacements = { ...leadScopeReplacements(actor, anchorScope), leadId };

    return sequelize.transaction(
      { isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true },
      async (transaction: SequelizeTransaction) => {
        const [anchor] = await sequelize.query<Record<string, unknown>>(
          `SELECT to_char(lead.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt", lead.lead_id AS "leadId"
             FROM business_leads lead
             JOIN result_sets result_set ON result_set.result_set_id = lead.result_set_id AND result_set.tenant_id = lead.tenant_id
            WHERE lead.lead_id = :leadId AND ${leadScopePredicate("scope")}
            LIMIT 1`,
          { replacements: anchorReplacements, type: QueryTypes.SELECT, transaction },
        );
        if (!anchor) throw new NotFoundException("Nie znaleziono firmy w bieżącym zakresie");
        const anchorValues = {
          ...replacements,
          cursorCreatedAt: String(anchor.createdAt),
          cursorLeadId: String(anchor.leadId),
        };
        const [previous] = await sequelize.query<Record<string, unknown>>(
          `SELECT lead.lead_id AS "leadId"
             FROM business_leads lead
             JOIN result_sets result_set ON result_set.result_set_id = lead.result_set_id AND result_set.tenant_id = lead.tenant_id
            WHERE ${leadScopePredicate()}
              AND (lead.created_at, lead.lead_id) > (:cursorCreatedAt, CAST(:cursorLeadId AS uuid))
            ORDER BY lead.created_at DESC, lead.lead_id DESC LIMIT 1`,
          { replacements: anchorValues, type: QueryTypes.SELECT, transaction },
        );
        const [next] = await sequelize.query<Record<string, unknown>>(
          `SELECT lead.lead_id AS "leadId"
             FROM business_leads lead
             JOIN result_sets result_set ON result_set.result_set_id = lead.result_set_id AND result_set.tenant_id = lead.tenant_id
            WHERE ${leadScopePredicate()}
              AND (lead.created_at, lead.lead_id) < (:cursorCreatedAt, CAST(:cursorLeadId AS uuid))
            ORDER BY lead.created_at DESC, lead.lead_id DESC LIMIT 1`,
          { replacements: anchorValues, type: QueryTypes.SELECT, transaction },
        );
        return {
          previousLeadId: previous ? String(previous.leadId) : null,
          nextLeadId: next ? String(next.leadId) : null,
          checkedAt: new Date().toISOString(),
        };
      },
    );
  }

  async get(actor: Actor, leadId: string) {
    await this.requireReadAccess(actor);
    if (!uuidPattern.test(leadId)) throw new NotFoundException("Nie znaleziono wyniku firmy");
    const rows = await sequelize.query<Record<string, unknown>>(
      `SELECT lead.lead_id AS "leadId", lead.result_set_id AS "resultSetId", lead.tenant_id AS "tenantId",
              lead.tool_id AS "toolId", lead.source_row_ids AS "sourceRowIds", lead.company_name AS "companyName",
              lead.nip, lead.regon, lead.address, lead.postal_code AS "postalCode", lead.city,
              lead.decision_maker_names AS "decisionMakerNames", lead.contact_data AS "contactData",
              lead.result_status AS "resultStatus", lead.contact_status AS "contactStatus",
              lead.contact_status_version AS "contactStatusVersion", lead.contact_status_updated_at AS "contactStatusUpdatedAt",
              lead.assignment_version AS "assignmentVersion",
              lead.assigned_to_user_id AS "assignedToUserId", assignee.username AS "assignedTo",
              lead.assigned_by_user_id AS "assignedByUserId", lead.assigned_at AS "assignedAt",
              lead.created_at AS "createdAt", result_set.source_id AS "sourceId", result_set.batch_id AS "batchId",
              result_set.reference_date AS "referenceDate",
              (result_set.batch_id IS NULL OR EXISTS (SELECT 1 FROM resource_tombstones archived
                WHERE archived.tenant_id = result_set.tenant_id AND archived.resource_type = 'import'
                  AND archived.resource_id = result_set.batch_id AND archived.state <> 'completed')) AS "sourceImportDeleted",
              :userId AS "currentUserId", run_stats.run_count AS "runCount", run_stats.policy_count AS "policyCount",
              run_stats.run_ids AS "runIds",
              COALESCE((SELECT jsonb_agg(jsonb_build_object('runId', saved.original_run_id::text,
                  'referenceDate', saved.reference_date::text, 'policyCount', saved.policy_count)
                ORDER BY saved.reference_date, saved.original_run_id)
                FROM lead_result_snapshots saved WHERE saved.lead_id = lead.lead_id AND saved.tenant_id = lead.tenant_id), '[]'::jsonb) AS "savedSnapshots"
         FROM business_leads lead
         JOIN result_sets result_set ON result_set.result_set_id = lead.result_set_id AND result_set.tenant_id = lead.tenant_id
         LEFT JOIN tenant_memberships assignee_membership
           ON assignee_membership.tenant_id = lead.tenant_id AND assignee_membership.user_id = lead.assigned_to_user_id
         LEFT JOIN users assignee ON assignee.user_id = assignee_membership.user_id
         LEFT JOIN LATERAL (
           SELECT CASE WHEN result_set.batch_id IS NULL OR EXISTS (SELECT 1 FROM resource_tombstones archived
                    WHERE archived.tenant_id = result_set.tenant_id AND archived.resource_type = 'import'
                      AND archived.resource_id = result_set.batch_id AND archived.state <> 'completed') THEN
                    (SELECT count(*)::int FROM lead_result_snapshots saved WHERE saved.lead_id = lead.lead_id AND saved.tenant_id = lead.tenant_id)
                  ELSE (SELECT count(DISTINCT grp.group_id)::int FROM lead_run_links link
                    JOIN run_submission_groups grp ON grp.group_id = link.group_id AND grp.tenant_id = link.tenant_id
                   WHERE link.lead_id = lead.lead_id AND link.tenant_id = lead.tenant_id) END AS run_count,
                  CASE WHEN result_set.batch_id IS NULL OR EXISTS (SELECT 1 FROM resource_tombstones archived
                    WHERE archived.tenant_id = result_set.tenant_id AND archived.resource_type = 'import'
                      AND archived.resource_id = result_set.batch_id AND archived.state <> 'completed') THEN
                    (SELECT COALESCE(sum(saved.policy_count), 0)::int FROM lead_result_snapshots saved WHERE saved.lead_id = lead.lead_id AND saved.tenant_id = lead.tenant_id)
                  ELSE (SELECT COALESCE(sum(snapshot.total_count), 0)::int FROM lead_run_links link
                    JOIN run_submission_groups grp ON grp.group_id = link.group_id AND grp.tenant_id = link.tenant_id
                    LEFT JOIN oc_snapshots snapshot ON snapshot.run_id = grp.run_id
                   WHERE link.lead_id = lead.lead_id AND link.tenant_id = lead.tenant_id) END AS policy_count,
                  CASE WHEN result_set.batch_id IS NULL OR EXISTS (SELECT 1 FROM resource_tombstones archived
                    WHERE archived.tenant_id = result_set.tenant_id AND archived.resource_type = 'import'
                      AND archived.resource_id = result_set.batch_id AND archived.state <> 'completed') THEN
                    (SELECT array_agg(saved.original_run_id::text ORDER BY saved.reference_date, saved.original_run_id)
                       FROM lead_result_snapshots saved WHERE saved.lead_id = lead.lead_id AND saved.tenant_id = lead.tenant_id)
                  ELSE (SELECT array_agg(DISTINCT grp.run_id::text) FILTER (WHERE grp.run_id IS NOT NULL) FROM lead_run_links link
                    JOIN run_submission_groups grp ON grp.group_id = link.group_id AND grp.tenant_id = link.tenant_id
                   WHERE link.lead_id = lead.lead_id AND link.tenant_id = lead.tenant_id) END AS run_ids
         ) run_stats ON TRUE
        WHERE lead.lead_id = :leadId AND lead.tenant_id = :tenantId AND lead.tool_id = :toolId
          AND lead.result_status = 'ready'`,
      { replacements: { leadId, tenantId: actor.tenantId, toolId, userId: actor.userId }, type: QueryTypes.SELECT },
    );
    const row = rows[0];
    if (!row || (!roleCanAssign(actor.role) && row.assignedToUserId !== actor.userId))
      throw new NotFoundException("Nie znaleziono wyniku firmy");
    const lead = this.mapLead(row, actor);
    if (lead.sourceImportId === null) {
      if (lead.assignedToUserId !== actor.userId) throw new NotFoundException("Nie znaleziono wyniku firmy");
      const saved = await LeadResultSnapshot.findAll({
        where: { tenantId: actor.tenantId, leadId },
        order: [
          ["referenceDate", "ASC"],
          ["originalRunId", "ASC"],
        ],
      });
      if (!saved.length || saved.some((snapshot) => snapshot.sourceOwnerUserId === actor.userId))
        throw new NotFoundException("Nie znaleziono wyniku firmy");
      return {
        ...lead,
        sourceRows: [],
        sourceImportId: null,
        sourceImportDeleted: true,
        vehicleResults: saved.map((snapshot) => ({
          runId: snapshot.originalRunId,
          referenceDate: snapshot.referenceDate,
        })),
        snapshots: saved.map((snapshot) => ({
          runId: snapshot.originalRunId,
          referenceDate: snapshot.referenceDate,
          policyCount: snapshot.policyCount,
        })),
      };
    }
    if (await isResourceTombstoned("import", lead.sourceImportId))
      throw new NotFoundException("Nie znaleziono wyniku firmy");
    const savedByRun = new Map(lead.snapshots.map(({ runId, referenceDate }) => [runId, { runId, referenceDate }]));
    const missingRunIds = lead.runs.filter((runId) => !savedByRun.has(runId));
    const [sourceRows, liveRuns] = await Promise.all([
      SourceRow.findAll({
        where: { batchId: lead.sourceImportId, id: { [Op.in]: lead.sourceRowIds } },
        order: [["rowNumber", "ASC"]],
        attributes: [
          "id",
          "rowNumber",
          "companyName",
          "decisionMakerName",
          "nipRaw",
          "regonRaw",
          "address",
          "postalCode",
          "city",
          "mobile",
          "phone",
          "email",
        ],
      }),
      missingRunIds.length ? AutomationRun.findAll({
        where: { id: { [Op.in]: missingRunIds }, batchId: lead.sourceImportId, toolId, status: "completed" },
        attributes: ["id", "referenceDate"],
      }) : [],
    ]);
    return {
      ...lead,
      vehicleResults: [
        ...lead.runs.flatMap((runId) => {
          const saved = savedByRun.get(runId);
          return saved ? [saved] : [];
        }),
        ...liveRuns.map((run) => ({ runId: run.id, referenceDate: run.referenceDate })),
      ],
      sourceRows: sourceRows.map((source) => ({
        rowNumber: source.rowNumber,
        companyName: sanitizePublicText(source.companyName),
        decisionMakerName: source.decisionMakerName ? sanitizePublicText(source.decisionMakerName) : null,
        nip: sanitizePublicText(source.nipRaw),
        regon: sanitizePublicText(source.regonRaw),
        address: sanitizePublicText(source.address),
        postalCode: sanitizePublicText(source.postalCode),
        city: sanitizePublicText(source.city),
        mobile: sanitizePublicPhone(source.mobile),
        phone: sanitizePublicPhone(source.phone),
        email: sanitizePublicText(source.email),
      })),
    };
  }

  async vehicleDetails(actor: Actor, leadId: string, runId: string) {
    if (!uuidPattern.test(runId)) throw new NotFoundException("Nie znaleziono pojazdów z tego zadania");
    const lead = await this.get(actor, leadId);
    if (!lead.runs.includes(runId)) throw new NotFoundException("Nie znaleziono pojazdów z tego zadania");

    const saved = await LeadResultSnapshot.findOne({
      where: { tenantId: actor.tenantId, leadId, originalRunId: runId },
    });
    let referenceDate = lead.referenceDate;
    let policies: Record<string, unknown>[];
    if (saved) {
      referenceDate = saved.referenceDate;
      policies = saved.policies;
    } else {
      if (lead.sourceImportDeleted) throw new NotFoundException("Nie znaleziono zachowanych pojazdów");
      const run = await AutomationRun.findByPk(runId);
      if (!run) throw new NotFoundException("Nie znaleziono pojazdów z tego zadania");
      referenceDate = run.referenceDate;
      const records = await OcPolicyRecord.findAll({ where: { runId }, order: [["sourceOrdinal", "ASC"]] });
      policies = records.map((policy) => ({
        sourceOrdinal: policy.sourceOrdinal,
        vehicleRegistration: policy.vehicleRegistration,
        vehicleGroup: policy.vehicleGroup,
        vehicleMake: policy.vehicleMake,
        vehicleModel: policy.vehicleModel,
        insurer: policy.insurer,
        coverageFrom: policy.coverageFrom,
        coverageTo: policy.coverageTo,
      }));
    }

    const optionalText = (value: unknown) =>
      typeof value === "string" && value.trim() ? sanitizePublicText(value.trim()) : null;
    const items = policies.flatMap((policy, index) => {
      const { coverageTo } = policy;
      if (typeof coverageTo !== "string" || !policyMatchesDate({ coverageTo }, referenceDate)) return [];
      return [{
        sourceOrdinal: typeof policy.sourceOrdinal === "number" && Number.isSafeInteger(policy.sourceOrdinal)
          ? policy.sourceOrdinal
          : index + 1,
        registration: optionalText(policy.vehicleRegistration),
        group: optionalText(policy.vehicleGroup),
        make: optionalText(policy.vehicleMake),
        model: optionalText(policy.vehicleModel),
        insurer: optionalText(policy.insurer),
        coverageFrom: optionalText(policy.coverageFrom),
        coverageTo: optionalText(coverageTo),
      }];
    });
    return { runId, referenceDate, policyCount: items.length, items };
  }

  async exportVehiclesBasic(actor: Actor, leadId: string, runId: string) {
    if (!roleCanRead(actor.role) || !(await canAccessTool({
      tenantId: actor.tenantId, userId: actor.userId,
      role: actor.role as "operator" | "manager" | "admin" | "reviewer" | "auditor",
    }, toolId, "download_results"))) {
      throw new ForbiddenException("Brak prawa do pobrania wyników OC");
    }
    const lead = await this.get(actor, leadId);
    const result = await this.vehicleDetails(actor, leadId, runId);
    const { registrations, skipped, duplicates } = selectVehicleRegistrations(result.items);
    if (!registrations.length) throw new BadRequestException("Brak pojazdów z numerem rejestracyjnym do eksportu");
    return {
      bytes: await buildBasicVehicleWorkbook(registrations),
      fileName: companyExcelFileName("pojazdy-podstawowy", lead.company),
      skipped,
      duplicates,
      count: registrations.length,
    };
  }

  async exportWorkbook(actor: Actor, input: LeadScopeInput = {}) {
    if (
      !roleCanRead(actor.role) ||
      !(await canAccessTool(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          role: actor.role as "operator" | "manager" | "admin" | "reviewer" | "auditor",
        },
        toolId,
        "download_results",
      ))
    ) {
      throw new ForbiddenException("Brak prawa do pobrania wyników OC");
    }
    const query = normalizeLeadQuery(input);
    if (input.cursor !== undefined || input.direction !== undefined || input.limit !== undefined) {
      throw new BadRequestException("Eksport obejmuje pełny zakres filtrów i nie obsługuje paginacji");
    }
    const rows = await sequelize.query<Record<string, unknown>>(
      `SELECT lead.company_name AS company, lead.nip, lead.regon, lead.address, lead.postal_code AS "postalCode", lead.city,
              lead.decision_maker_names AS "decisionMakers", lead.contact_data AS contacts,
              lead.contact_status AS "contactStatus", assignee.username AS "assignedTo",
              result_set.result_set_id AS "resultSetId", result_set.source_id AS "operationId",
              result_set.reference_date AS "referenceDate", result_set.batch_id AS "sourceImportId"
         FROM business_leads lead
         JOIN result_sets result_set ON result_set.result_set_id = lead.result_set_id AND result_set.tenant_id = lead.tenant_id
         LEFT JOIN tenant_memberships membership ON membership.tenant_id = lead.tenant_id AND membership.user_id = lead.assigned_to_user_id
         LEFT JOIN users assignee ON assignee.user_id = membership.user_id
        WHERE ${leadScopePredicate()}
        ORDER BY lead.created_at DESC, lead.lead_id DESC LIMIT 50001`,
      { replacements: leadScopeReplacements(actor, query), type: QueryTypes.SELECT },
    );
    if (rows.length > 50000) {
      throw new BadRequestException({
        code: "LEAD_EXPORT_LIMIT_EXCEEDED",
        message: "Eksport przekracza limit 50 000 firm. Zawęź zakres albo użyj dostępnych filtrów.",
        limit: 50000,
      });
    }
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "Goldis";
    workbook.created = new Date();
    const sheet = workbook.addWorksheet("Wyniki OC");
    sheet.columns = [
      { header: "Firma", key: "company", width: 36 },
      { header: "NIP", key: "nip", width: 14 },
      { header: "REGON", key: "regon", width: 16 },
      { header: "Adres", key: "address", width: 30 },
      { header: "Kod pocztowy", key: "postalCode", width: 15 },
      { header: "Miasto", key: "city", width: 22 },
      { header: "Osoby decyzyjne", key: "decisionMakers", width: 28 },
      { header: "Komórka", key: "mobiles", width: 22 },
      { header: "Telefon", key: "phones", width: 22 },
      { header: "E-mail", key: "emails", width: 30 },
      { header: "Status kontaktu", key: "contactStatus", width: 24 },
      { header: "Pracownik", key: "assignedTo", width: 24 },
      { header: "ID wyników", key: "resultSetId", width: 38 },
      { header: "ID operacji", key: "operationId", width: 38 },
      { header: "Data odniesienia", key: "referenceDate", width: 18 },
      { header: "ID importu", key: "sourceImportId", width: 38 },
    ];
    sheet.getRow(1).font = { bold: true, color: { argb: "FFD9B65F" } };
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    const contactValues = (value: unknown, type: "mobile" | "phone" | "email") =>
      Array.isArray(value)
        ? value.flatMap((item) =>
            item &&
            typeof item === "object" &&
            (item as { type?: unknown }).type === type &&
            typeof (item as { value?: unknown }).value === "string"
              ? [(item as { value: string }).value]
              : [],
          )
        : [];
    for (const row of rows) {
      const names = Array.isArray(row.decisionMakers)
        ? row.decisionMakers.filter((item): item is string => typeof item === "string")
        : [];
      sheet.addRow({
        ...row,
        decisionMakers: names.join(", "),
        mobiles: contactValues(row.contacts, "mobile").join(", "),
        phones: contactValues(row.contacts, "phone").join(", "),
        emails: contactValues(row.contacts, "email").join(", "),
        contactStatus: row.contactStatus,
      });
    }
    const scopeSheet = workbook.addWorksheet("Zakres");
    scopeSheet.columns = [
      { header: "Ustawienie", key: "label", width: 26 },
      { header: "Wartość", key: "value", width: 64 },
    ];
    scopeSheet.getRow(1).font = { bold: true, color: { argb: "FFD9B65F" } };
    scopeSheet.addRows([
      { label: "Zakres firm", value: query.scope === "mine" ? "Moje firmy" : "Pula firm" },
      { label: "Status kontaktu", value: query.contactStatus ?? "Wszystkie" },
      { label: "Identyfikator wyników", value: query.resultSetId ?? "Wszystkie" },
      { label: "Szukana fraza", value: query.search || "Brak" },
      { label: "Zakres", value: "Wszystkie firmy pasujące do filtrów" },
      { label: "Liczba firm", value: rows.length },
      { label: "Wygenerowano", value: new Date().toISOString() },
    ]);
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(new Date());
    await recordAuditEvent({
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: "artifact.downloaded",
      resourceType: "artifact",
      resourceId: null,
      outcome: "succeeded",
      metadata: {
        toolId,
        rows: rows.length,
        format: "xlsx",
        scope: query.scope,
        contactStatus: query.contactStatus,
        resultSetId: query.resultSetId,
      },
    });
    return {
      fileName: `wyniki-oc-${date}.xlsx`,
      buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
      count: rows.length,
    };
  }

  async downloadSnapshot(actor: Actor, leadId: string, runId: string) {
    if (!uuidPattern.test(leadId) || !uuidPattern.test(runId))
      throw new NotFoundException("Nie znaleziono zachowanego wyniku");
    if (
      !roleCanRead(actor.role) ||
      !(await canAccessTool(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          role: actor.role as "operator" | "manager" | "admin" | "reviewer" | "auditor",
        },
        toolId,
        "download_results",
      ))
    ) {
      throw new ForbiddenException("Brak prawa do pobrania wyników OC");
    }
    const lead = await this.records.getLead({ where: { leadId, tenantId: actor.tenantId, toolId } });
    if (!lead || lead.assignedToUserId !== actor.userId)
      throw new NotFoundException("Nie znaleziono zachowanego wyniku");
    const resultSet = await ResultSet.findOne({ where: { resultSetId: lead.resultSetId, tenantId: actor.tenantId } });
    if (!resultSet) {
      throw new NotFoundException("Nie znaleziono zachowanego wyniku");
    }
    const importIsDeleting = resultSet.batchId ? await isResourceTombstoned("import", resultSet.batchId) : false;
    if (!(resultSet.batchId === null && resultSet.sourceImportDeletedAt) && !importIsDeleting) {
      throw new NotFoundException("Nie znaleziono zachowanego wyniku");
    }
    const snapshot = await LeadResultSnapshot.findOne({
      where: { tenantId: actor.tenantId, leadId, originalRunId: runId },
    });
    if (!snapshot || snapshot.sourceOwnerUserId === actor.userId)
      throw new NotFoundException("Nie znaleziono zachowanego wyniku");
    const file = await buildLeadSnapshotWorkbook({ tenantId: actor.tenantId, leadId, runId });
    await recordAuditEvent({
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: "artifact.downloaded",
      resourceType: "business_lead",
      resourceId: leadId,
      outcome: "succeeded",
      metadata: { toolId, format: "preserved_lead_snapshot_xlsx", runId, policyCount: file.policyCount },
    });
    return { ...file, count: file.policyCount };
  }

  async recipients(actor: Actor) {
    await this.requireReadAccess(actor);
    const recipients = await sequelize.query<{ userId: string; username: string; role: string }>(
      `SELECT membership.user_id AS "userId", users.username, membership.role
         FROM tenant_memberships membership JOIN users ON users.user_id = membership.user_id
        WHERE membership.tenant_id = :tenantId AND membership.status = 'active' AND users.status = 'active'
          AND membership.user_id <> :userId
        ORDER BY membership.role, users.username, membership.user_id`,
      { replacements: { tenantId: actor.tenantId, userId: actor.userId }, type: QueryTypes.SELECT },
    );
    const allowed = await Promise.all(recipients.map((item) => canAccessTool(
      { tenantId: actor.tenantId, userId: item.userId, role: item.role as "operator" | "manager" | "admin" | "reviewer" | "auditor" },
      toolId, "view_results",
    )));
    return {
      items: recipients.filter((_, index) => allowed[index]).map((item) => ({
        userId: item.userId,
        name: sanitizePublicText(item.username),
        role: item.role,
      })),
    };
  }

  async allocate(actor: Actor, input: unknown) {
    await this.requireReadAccess(actor);
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw new BadRequestException("Nieprawidłowe przydzielenie leadów");
    const body = input as Record<string, unknown>;
    if (Object.keys(body).some((key) => !["recipientUserId", "count", "resultSetId", "idempotencyKey"].includes(key))) {
      throw new BadRequestException("Nieprawidłowe przydzielenie leadów");
    }
    const recipientUserId = body.recipientUserId;
    const count = body.count;
    const resultSetId = body.resultSetId ?? null;
    const idempotencyKey = body.idempotencyKey;
    if (
      typeof recipientUserId !== "string" ||
      !uuidPattern.test(recipientUserId) ||
      !Number.isSafeInteger(count) ||
      Number(count) < 1 ||
      Number(count) > 5000 ||
      (resultSetId !== null && (typeof resultSetId !== "string" || !uuidPattern.test(resultSetId))) ||
      typeof idempotencyKey !== "string" ||
      !keyPattern.test(idempotencyKey)
    ) {
      throw new BadRequestException("Wprowadź odbiorcę, liczbę leadów i klucz przydziału");
    }
    if (recipientUserId === actor.userId) throw new BadRequestException("Wybierz inną osobę jako odbiorcę");
    const requestHash = hash({ recipientUserId, count, resultSetId, toolId });
    const now = new Date();
    return sequelize.transaction(async (transaction) => {
      await sequelize.query("SELECT pg_advisory_xact_lock(hashtextextended(:lockKey, 0))", {
        replacements: { lockKey: `${actor.tenantId}:${actor.userId}:${idempotencyKey}` },
        type: QueryTypes.SELECT,
        transaction,
      });
      const duplicate = await LeadAllocation.findOne({
        where: { tenantId: actor.tenantId, actorUserId: actor.userId, idempotencyKey },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (duplicate) {
        if (duplicate.requestHash !== requestHash)
          throw new ConflictException("Ten klucz został użyty dla innego przydziału");
        return {
          allocationId: duplicate.allocationId,
          recipientUserId: duplicate.recipientUserId,
          count: duplicate.count,
          leadIds: duplicate.assignedLeadIds,
          replayed: true,
        };
      }
      const recipient = await TenantMembership.findOne({
        where: {
          tenantId: actor.tenantId,
          userId: recipientUserId,
          status: "active",
        },
        transaction,
        lock: transaction.LOCK.SHARE,
      });
      const recipientAccount = recipient
        ? await User.findOne({ where: { userId: recipientUserId, status: "active" }, transaction })
        : null;
      if (!recipient || !recipientAccount || !(await canAccessTool(
        { tenantId: actor.tenantId, userId: recipientUserId, role: recipient.role as "operator" | "manager" | "admin" | "reviewer" | "auditor" },
        toolId, "view_results",
      ))) throw new BadRequestException("Odbiorca nie ma aktywnego konta z dostępem do wyników OC");
      const rows = await sequelize.query<{ leadId: string }>(
        `SELECT lead.lead_id AS "leadId"
           FROM business_leads lead
           JOIN result_sets result_set ON result_set.result_set_id = lead.result_set_id AND result_set.tenant_id = lead.tenant_id
          WHERE ${allocationCandidateWhere()}
          ORDER BY lead.created_at ASC, lead.lead_id ASC
          LIMIT :count FOR UPDATE OF lead SKIP LOCKED`,
        {
          replacements: { tenantId: actor.tenantId, userId: actor.userId, toolId, resultSetId, count },
          type: QueryTypes.SELECT,
          transaction,
        },
      );
      if (rows.length !== count)
        throw new ConflictException({
          code: "LEAD_POOL_CHANGED",
          availableCount: rows.length,
          message: `Dostępnych jest ${rows.length} z żądanych ${count} leadów. Odśwież pulę i wybierz liczbę ponownie.`,
        });
      const leadIds = rows.map((row) => row.leadId);
      const [updated] = await BusinessLead.update(
        {
          assignedToUserId: recipientUserId,
          assignedByUserId: actor.userId,
          assignedAt: now,
          assignmentVersion: sequelize.literal("assignment_version + 1"),
          updatedAt: now,
        },
        { where: { leadId: { [Op.in]: leadIds }, tenantId: actor.tenantId, assignedToUserId: actor.userId, contactStatus: "not_contacted" }, transaction },
      );
      if (updated !== count)
        throw new ConflictException({
          code: "LEAD_POOL_CHANGED",
          message: "Pula leadów zmieniła się. Odśwież dostępność i przygotuj przydział ponownie.",
        });
      const allocation = await LeadAllocation.create(
        {
          allocationId: randomUUID(),
          tenantId: actor.tenantId,
          toolId,
          actorUserId: actor.userId,
          recipientUserId,
          idempotencyKey,
          requestHash,
          count,
          assignedLeadIds: leadIds,
          createdAt: now,
        },
        { transaction },
      );
      await recordAuditEvent(
        {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: "lead.allocated",
          resourceType: "business_lead",
          resourceId: allocation.allocationId,
          outcome: "succeeded",
          metadata: { count, toolId },
        },
        transaction,
      );
      return { allocationId: allocation.allocationId, recipientUserId, count, leadIds, replayed: false };
    });
  }

  async allocationSummary(actor: Actor, resultSetIdInput?: string) {
    await this.requireReadAccess(actor);
    const resultSetId = resultSetIdInput || null;
    if (resultSetId !== null && !uuidPattern.test(resultSetId))
      throw new BadRequestException("Nieprawidłowy zestaw wyników");
    const rows = await sequelize.query<{ availableCount: number }>(
      `SELECT count(*)::int AS "availableCount"
         FROM business_leads lead
         JOIN result_sets result_set ON result_set.result_set_id = lead.result_set_id AND result_set.tenant_id = lead.tenant_id
        WHERE ${allocationCandidateWhere()}`,
      { replacements: { tenantId: actor.tenantId, userId: actor.userId, toolId, resultSetId }, type: QueryTypes.SELECT },
    );
    return {
      availableCount: Number(rows[0]?.availableCount ?? 0),
      resultSetId,
      checkedAt: new Date().toISOString(),
    };
  }

  async updateContactStatus(actor: Actor, leadId: string, input: unknown) {
    await this.requireReadAccess(actor);
    if (!uuidPattern.test(leadId) || !input || typeof input !== "object" || Array.isArray(input)) {
      throw new BadRequestException("Nieprawidłowa zmiana statusu kontaktu");
    }
    const body = input as Record<string, unknown>;
    if (
      Object.keys(body).some((key) => !["status", "expectedVersion"].includes(key)) ||
      !Number.isSafeInteger(body.expectedVersion) ||
      Number(body.expectedVersion) < 1
    ) {
      throw new BadRequestException("Odśwież rekord i wybierz poprawny status");
    }
    const status = parseStatus(body.status);
    const now = new Date();
    return sequelize.transaction(async (transaction) => {
      const lead = await this.records.getLead({
        where: { leadId, tenantId: actor.tenantId, toolId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!lead || (lead.assignedToUserId !== actor.userId && !roleCanAssign(actor.role)))
        throw new NotFoundException("Nie znaleziono wyniku dostępnego do edycji");
      const resultSet = await ResultSet.findOne({
        where: { resultSetId: lead.resultSetId, tenantId: actor.tenantId },
        transaction,
      });
      if (!resultSet || (resultSet.batchId && (await isResourceTombstoned("import", resultSet.batchId, transaction))))
        throw new NotFoundException("Nie znaleziono przydzielonego wyniku");
      if (lead.contactStatusVersion !== Number(body.expectedVersion))
        throw new ConflictException("Status kontaktu został zmieniony. Odśwież listę przed kolejną zmianą.");
      const statusChanged = lead.contactStatus !== status;
      lead.contactStatus = status;
      lead.contactStatusVersion += 1;
      if (statusChanged || !lead.contactStatusUpdatedAt) lead.contactStatusUpdatedAt = now;
      lead.updatedAt = now;
      await lead.save({ transaction });
      await recordAuditEvent(
        {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: "lead.status.updated",
          resourceType: "business_lead",
          resourceId: lead.leadId,
          outcome: "succeeded",
          metadata: { status, version: lead.contactStatusVersion },
        },
        transaction,
      );
      return {
        leadId: lead.leadId,
        contactStatus: lead.contactStatus,
        contactStatusVersion: lead.contactStatusVersion,
        contactStatusUpdatedAt: lead.contactStatusUpdatedAt?.toISOString() ?? null,
      };
    });
  }

  async releaseAssignment(actor: Actor, leadId: string, input: unknown) {
    await this.requireReadAccess(actor);
    if (!uuidPattern.test(leadId) || !input || typeof input !== "object" || Array.isArray(input)) {
      throw new BadRequestException("Nieprawidłowe zwolnienie przydziału");
    }
    const body = input as Record<string, unknown>;
    if (
      Object.keys(body).some((key) => key !== "expectedVersion") ||
      !Number.isSafeInteger(body.expectedVersion) ||
      Number(body.expectedVersion) < 1
    ) {
      throw new BadRequestException("Odśwież wynik przed zwolnieniem przydziału");
    }
    return sequelize.transaction(async (transaction) => {
      const lead = await BusinessLead.findOne({
        where: { leadId, tenantId: actor.tenantId, toolId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!lead || lead.assignedToUserId !== actor.userId)
        throw new NotFoundException("Nie znaleziono przydzielonego wyniku");
      if (lead.assignmentVersion !== Number(body.expectedVersion))
        throw new ConflictException("Przydział został już zmieniony. Odśwież wyniki.");
      const resultSet = await ResultSet.findOne({
        where: { resultSetId: lead.resultSetId, tenantId: actor.tenantId },
        transaction,
      });
      if (
        !resultSet ||
        lead.resultStatus !== "ready" ||
        (resultSet.batchId && (await isResourceTombstoned("import", resultSet.batchId, transaction)))
      ) {
        throw new NotFoundException("Nie znaleziono przydzielonego wyniku");
      }
      if (!resultSet.batchId || !lead.assignedByUserId || lead.assignedByUserId === actor.userId)
        throw new ConflictException("Tego przydziału nie można zwrócić. Przekaż lead wybranej osobie.");
      const previousOwner = lead.assignedByUserId;
      lead.assignedToUserId = previousOwner;
      lead.assignedByUserId = actor.userId;
      lead.assignedAt = new Date();
      lead.assignmentVersion += 1;
      lead.updatedAt = new Date();
      await lead.save({ transaction });
      await recordAuditEvent(
        {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: "lead.assignment.released",
          resourceType: "business_lead",
          resourceId: lead.leadId,
          outcome: "succeeded",
          metadata: { assignmentVersion: lead.assignmentVersion },
        },
        transaction,
      );
      return { leadId, assignedToUserId: lead.assignedToUserId, assignmentVersion: lead.assignmentVersion };
    });
  }
}
