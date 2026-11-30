import type { QueryInterface } from "sequelize";
import { DataTypes } from "sequelize";

export async function up({ context }: { context: QueryInterface }): Promise<void> {
  await context.sequelize.transaction(async (transaction) => {
    await context.addColumn(
      "commission_files",
      "inspection_report",
      { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
      { transaction },
    );
  });
}

export async function down(): Promise<void> {
  throw new Error("COMMISSION_FILE_INSPECTION_MIGRATION_IS_NOT_REVERSED_AUTOMATICALLY");
}
