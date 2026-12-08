import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import JSZip from "jszip";

const sheetPath = "xl/worksheets/sheet1.xml";
const templateLastRow = 8;

/** Edit the supplied worksheet in place so external references and their styles survive. */
export async function buildBasicVehicleWorkbook(registrations: readonly string[]): Promise<Buffer> {
  const template = await readFile(resolve(__dirname, "../../../templates/szablon_podstawa.xlsx"));
  const archive = await JSZip.loadAsync(template);
  const worksheet = archive.file(sheetPath);
  if (!worksheet) throw new Error("BASIC_VEHICLE_TEMPLATE_INVALID");
  let xml = await worksheet.async("string");
  const extraRows: string[] = [];
  for (const [index, registration] of registrations.entries()) {
    const row = index + 4;
    const value = registration.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const cell = `<c r="A${row}" s="10" t="inlineStr"><is><t xml:space="preserve">${value}</t></is></c>`;
    if (row <= templateLastRow) {
      const empty = `<c r="A${row}" s="10"/>`;
      if (!xml.includes(empty)) throw new Error("BASIC_VEHICLE_TEMPLATE_INVALID");
      xml = xml.replace(empty, () => cell);
    } else {
      extraRows.push(`<row r="${row}">${cell}</row>`);
    }
  }
  if (extraRows.length) {
    const lastRow = registrations.length + 3;
    xml = xml.replace("</sheetData>", () => `${extraRows.join("")}</sheetData>`)
      .replace('ref="A1:O8"', `ref="A1:O${lastRow}"`)
      .replace('sqref="A1:O8"', `sqref="A1:O${lastRow}"`);
  }
  archive.file(sheetPath, xml);
  return archive.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
