import { resolve } from "node:path";
import { pzuVehicleFields, type PzuVehicleField, type PzuVehicleInput, type PzuVehicleLookup } from "@goldis/core";
import ExcelJS from "exceljs";

function normalizeVehicleValue(raw: string | null | undefined): string | null {
  const amount = raw?.trim().match(/^(\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[,.](\d{2}))?(?:[ \u00a0\u202f]*zł)?$/i);
  if (!amount) return null;
  const wholeZloty = amount[1].replace(/[ \u00a0\u202f]/g, "");
  const grosze = amount[2] ?? "00";
  return Number.isSafeInteger(Number(wholeZloty + grosze)) ? `${wholeZloty}.${grosze}` : null;
}

export function validatePzuVehicle(input: PzuVehicleInput) {
  const missing: PzuVehicleField[] = [];
  const values = { vehicleValue: normalizeVehicleValue(input.vehicleValue) } as PzuVehicleInput;
  for (const field of pzuVehicleFields) {
    const value = input[field]?.trim() ?? "";
    values[field] = value && value.toUpperCase() !== "BRAK" ? value : null;
  }
  for (const field of ["productionYear", "engineCapacity", "payload"] as const) {
    const raw = values[field];
    if (raw === null) continue;
    const number = field !== "productionYear" && /^\d{1,3}(?:[ \u00a0\u202f]\d{3})+$/.test(raw)
      ? raw.replace(/[ \u00a0\u202f]/g, "") : raw;
    values[field] = /^\d+$/.test(number) && Number.isSafeInteger(Number(number)) ? number : null;
  }
  for (const field of pzuVehicleFields) {
    if (values[field] === null) missing.push(field);
  }
  return { values, missing, exportable: values.registration !== null && missing.length <= 1 };
}

export async function exportPzuVehicles(inputs: readonly PzuVehicleInput[]) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(resolve(__dirname, "../../../templates/szablon_pzu.xlsx"));
  const sheet = workbook.getWorksheet("Arkusz1");
  if (!sheet) throw new Error("Nie znaleziono arkusza szablonu PZU");
  const skipped: Array<{ index: number; fields: PzuVehicleField[] }> = [];
  let count = 0;
  inputs.forEach((input, index) => {
    const { values, missing, exportable } = validatePzuVehicle(input);
    if (!exportable) {
      skipped.push({ index, fields: missing });
      return;
    }
    const row = sheet.getRow(count + 2);
    for (const [field, column] of [["registration", 1], ["vehicleType", 2], ["make", 3], ["model", 4], ["vin", 5]] as const) {
      const cell = row.getCell(column);
      const value = values[field];
      cell.value = value !== null && /^[=+\-@]/.test(value) ? `'${value}` : value;
      cell.numFmt = "@";
    }
    for (const [field, column] of [["productionYear", 6], ["engineCapacity", 7], ["payload", 14]] as const) {
      const value = values[field];
      row.getCell(column).value = value === null ? null : Number(value);
    }
    row.getCell(8).value = values.vehicleValue == null ? null : Number(values.vehicleValue);
    count++;
  });
  return { bytes: Buffer.from(await workbook.xlsx.writeBuffer()), count, skipped };
}

export async function exportPzuVehicleLookups(
  registrations: readonly string[],
  lookup: (registration: string) => Promise<PzuVehicleLookup>,
) {
  const vehicles: PzuVehicleInput[] = [];
  const foundRegistrations: string[] = [];
  const unavailable: { registration: string; reason: "not_found" | "registration_mismatch" }[] = [];
  for (const registration of registrations) {
    const result = await lookup(registration);
    if (result.kind === "found") {
      vehicles.push(result.vehicle);
      foundRegistrations.push(registration);
    } else {
      unavailable.push({ registration, reason: result.kind });
    }
  }
  const file = await exportPzuVehicles(vehicles);
  return {
    bytes: file.count ? file.bytes : null,
    count: file.count,
    unavailable,
    incomplete: file.skipped.map(({ index, fields }) => ({ registration: foundRegistrations[index], fields })),
  };
}
