import assert from "node:assert/strict";
import { test } from "node:test";
import { pzuVehicleFields, type PzuVehicleInput } from "@goldis/core";
import ExcelJS from "exceljs";
import { exportPzuVehicleLookups, exportPzuVehicles } from "./pzu-vehicle-export";

const vehicle: PzuVehicleInput = { registration: "001ABC", vehicleType: "Osobowy", make: "Marka", model: "Model", vin: "000VIN", productionYear: "2020", engineCapacity: "1600", payload: "450" };

test("PZU export accepts one missing field except registration and leaves its cell blank", async () => {
  const incomplete = pzuVehicleFields.map((field) => ({ ...vehicle, [field]: "" }));
  const result = await exportPzuVehicles([vehicle, ...incomplete]);
  assert.equal(result.count, 8);
  assert.deepEqual(result.skipped, [{ index: 1, fields: ["registration"] }]);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(result.bytes as unknown as ExcelJS.Buffer);
  const sheet = workbook.getWorksheet("Arkusz1")!;
  assert.equal(sheet.getCell("A2").value, "001ABC");
  assert.equal(sheet.getCell("E2").value, "000VIN");
  assert.equal(sheet.getCell("G2").value, 1600);
  assert.equal(sheet.getCell("H2").value, null);
  assert.equal(sheet.getCell("N2").value, 450);
  for (const [index, column] of ["B", "C", "D", "E", "F", "G", "N"].entries()) {
    assert.equal(sheet.getCell(`A${index + 3}`).value, "001ABC");
    assert.equal(sheet.getCell(`${column}${index + 3}`).value, null);
  }
});

test("PZU export identifies invalid numeric values", async () => {
  const result = await exportPzuVehicles([{ ...vehicle, payload: "450 kg", productionYear: "202x" }]);
  assert.equal(result.count, 0);
  assert.deepEqual(result.skipped[0].fields, ["productionYear", "payload"]);
});

test("PZU export reports missing fields and portal misses against the requested registration", async () => {
  const result = await exportPzuVehicleLookups(["MISSING", "INCOMPLETE"], async (registration) =>
    registration === "MISSING" ? { kind: "not_found" }
      : { kind: "found", vehicle: { ...vehicle, registration, engineCapacity: null, payload: null } });
  assert.equal(result.bytes, null);
  assert.equal(result.count, 0);
  assert.deepEqual(result.unavailable, [{ registration: "MISSING", reason: "not_found" }]);
  assert.deepEqual(result.incomplete, [{ registration: "INCOMPLETE", fields: ["engineCapacity", "payload"] }]);
});

test("PZU export produces a downloadable workbook from a complete portal result", async () => {
  const result = await exportPzuVehicleLookups(["001ABC"], async () => ({
    kind: "found", vehicle: { ...vehicle, payload: "12 450", engineCapacity: "1\u00a0600", vehicleValue: "10\u202f100,50 zł" },
  }));
  assert.equal(result.count, 1);
  assert.ok(result.bytes);
  assert.deepEqual(result.unavailable, []);
  assert.deepEqual(result.incomplete, []);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(result.bytes as unknown as ExcelJS.Buffer);
  assert.equal(workbook.getWorksheet("Arkusz1")?.getCell("G2").value, 1600);
  assert.equal(workbook.getWorksheet("Arkusz1")?.getCell("H2").value, 10100.5);
  assert.equal(workbook.getWorksheet("Arkusz1")?.getCell("N2").value, 12450);
});
