import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { QueryTypes } from "sequelize";
import { sequelize } from "../../infrastructure/database/db";
import { recordAuditEvent } from "../audit";

/** Returns expired decisions to the original result-set owner's allocation pool. */
@Injectable()
export class LeadRecyclingService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;

  onModuleInit() { void this.run(); }
  onModuleDestroy() { this.stopped = true; clearTimeout(this.timer); }

  async recycle(): Promise<number> {
    return sequelize.transaction(async (transaction) => {
      const rows = await sequelize.query<{ leadId: string; tenantId: string; version: number }>(
        `UPDATE business_leads AS lead
            SET contact_status = 'not_contacted', contact_status_updated_at = now(),
                contact_status_version = lead.contact_status_version + 1,
                assigned_to_user_id = result_set.actor_user_id,
                assigned_by_user_id = result_set.actor_user_id, assigned_at = now(),
                assignment_version = lead.assignment_version + 1, updated_at = now()
           FROM result_sets AS result_set
          WHERE result_set.result_set_id = lead.result_set_id AND result_set.tenant_id = lead.tenant_id
            AND lead.contact_status = 'not_interested'
            AND lead.contact_status_updated_at <= now() - interval '1 year'
            AND NOT EXISTS (SELECT 1 FROM resource_tombstones deletion
              WHERE deletion.tenant_id = result_set.tenant_id AND deletion.resource_type = 'import'
                AND deletion.resource_id = result_set.batch_id AND deletion.state <> 'completed')
        RETURNING lead.lead_id AS "leadId", lead.tenant_id AS "tenantId", lead.contact_status_version AS "version"`,
        { type: QueryTypes.SELECT, transaction },
      );
      for (const row of rows) await recordAuditEvent({
        tenantId: row.tenantId, actorUserId: null, action: "lead.status.updated", resourceType: "business_lead",
        resourceId: row.leadId, outcome: "succeeded", metadata: { status: "not_contacted", version: row.version, automatic: true },
      }, transaction);
      return rows.length;
    });
  }

  private async run() {
    let delay: number;
    try {
      await this.recycle();
      const now = new Date();
      delay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) - now.getTime();
    } catch {
      console.warn("LEAD_RECYCLING_FAILED");
      delay = 60 * 60 * 1000;
    }
    if (!this.stopped) {
      this.schedule(Date.now() + delay);
    }
  }

  private schedule(at: number) {
    if (!this.stopped) {
      const delay = Math.max(0, at - Date.now());
      this.timer = setTimeout(() => delay > 24 * 24 * 60 * 60 * 1000 ? this.schedule(at) : void this.run(),
        Math.min(delay, 24 * 24 * 60 * 60 * 1000));
      this.timer.unref();
    }
  }
}
