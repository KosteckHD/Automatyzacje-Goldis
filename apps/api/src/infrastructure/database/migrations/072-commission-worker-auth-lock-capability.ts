import type { QueryInterface } from "sequelize";
import { DataTypes } from "sequelize";

const authorizationTables = ["tenant_memberships", "tools", "tool_grants"] as const;

/** Allow the isolated commission worker to lock authorization rows without mutating them. */
export async function up({ context }: { context: QueryInterface }): Promise<void> {
  await context.sequelize.transaction(async (transaction) => {
    for (const table of authorizationTables) {
      await context.addColumn(table, "commission_worker_lock_capability", {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      }, { transaction });
      await context.addConstraint(table, {
        fields: ["commission_worker_lock_capability"],
        type: "check",
        name: `${table}_commission_worker_lock_capability_immutable`,
        where: { commission_worker_lock_capability: false },
        transaction,
      });
    }
  });
}

export async function down({ context }: { context: QueryInterface }): Promise<void> {
  await context.sequelize.transaction(async (transaction) => {
    for (const table of [...authorizationTables].reverse()) {
      await context.removeConstraint(table, `${table}_commission_worker_lock_capability_immutable`, { transaction });
      await context.removeColumn(table, "commission_worker_lock_capability", { transaction });
    }
  });
}
