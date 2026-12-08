import { sanitizePublicFileName, sanitizePublicText } from "../../infrastructure/http";

function safePart(value: string, limit: number): string {
  return sanitizePublicText(value)
    .normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, limit)
    .replace(/[. ]+$/g, "");
}

export function companyExcelFileName(baseName: string, companyName: string): string {
  const safeBase = safePart(baseName.replace(/\.xlsx$/i, ""), 60) || "wynik";
  const safeCompany = safePart(companyName.replace(/\.xlsx$/i, ""), 100) || "firma";
  return sanitizePublicFileName(`${safeBase}_${safeCompany}.xlsx`, `${safeBase}_firma.xlsx`);
}
