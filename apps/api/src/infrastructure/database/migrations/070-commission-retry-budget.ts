import type { QueryInterface } from "sequelize";
import { DataTypes } from "sequelize";

export async function up({ context }: { context: QueryInterface }): Promise<void> {
  await context.sequelize.transaction(async (transaction) => {
    await context.addColumn(
      "commission_runs",
      "execution_attempt_count",
      { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      { transaction },
    );
    await context.sequelize.query(
      `ALTER TABLE commission_runs
         ADD CONSTRAINT commission_run_execution_attempt_count_valid
         CHECK (execution_attempt_count BETWEEN 0 AND 3)`,
      { transaction },
    );
  });
}

export async function down(): Promise<void> {
  throw new Error("COMMISSION_RETRY_BUDGET_MIGRATION_IS_NOT_REVERSED_AUTOMATICALLY");
}
