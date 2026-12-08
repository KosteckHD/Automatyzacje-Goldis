import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

from openpyxl import Workbook

from goldis_commissions.engine import run
from goldis_commissions.importers.workbook import WorkbookInputError


class EngineDuplicateSafetyTests(unittest.TestCase):
    def test_crm_without_policies_in_period_is_a_permanent_input_error(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for folder in ("LISTA WYSTAWIONYCH POLIS", "WARTA", "ASF", "TABELA PROWIZJI"):
                (root / folder).mkdir()
            crm = Workbook()
            sheet = crm.active
            sheet.append(["Nr. polisy", "TU", "Produkt", "Data", "", "Klient", "", "Grupa", "Składka", "", "", "Agent", "", "", "", "Status", "", ""])
            sheet.append(["PZU-001", "PZU", "OC", "10.10.2026", "", "Klient", "", "Komunikacyjne", 1000, "", "", "Maciej", "", "", "", "Aktywna", "", "x"])
            crm.save(root / "LISTA WYSTAWIONYCH POLIS" / "crm.xlsx")
            preset = root / "preset.json"
            preset.write_text(json.dumps({
                "version": "test", "rules": {},
                "client_dictionary": {"entries": [], "source_sha256": "test", "stats": {"entries": 0}},
            }), encoding="utf-8")
            with self.assertRaises(WorkbookInputError) as raised:
                run(SimpleNamespace(
                    source=str(root), output=str(root / "out"), preset=str(preset),
                    start="2026-11-01", end="2026-11-30", confirm_format=[],
                ))
            self.assertEqual(raised.exception.code, "NO_CRM_POLICIES_IN_PERIOD")

    def test_overlapping_report_rows_do_not_inflate_confirmed_rate_errors(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for folder in ("LISTA WYSTAWIONYCH POLIS", "WARTA", "ASF", "TABELA PROWIZJI"):
                (root / folder).mkdir()

            crm = Workbook()
            sheet = crm.active
            sheet.append(["Nr. polisy", "TU", "Produkt", "Data", "", "Klient", "", "Grupa", "Składka", "", "", "Agent", "", "", "", "Status", "", ""])
            sheet.append(["22014-1849756", "Compensa", "OC", "10.11.2026", "", "Klient", "", "Komunikacyjne", 1000, "", "", "Maciej", "", "", "", "Aktywna", "", "x"])
            crm.save(root / "LISTA WYSTAWIONYCH POLIS" / "crm.xlsx")

            for index in (1, 2):
                report = Workbook()
                sheet = report.active
                headers = [None] * 24
                headers[0] = "OFWCA imię i nazwisko (z pliku)"
                sheet.append(headers)
                row = [None] * 24
                row[0], row[1], row[5], row[8], row[10], row[11], row[12] = "Maciej", "Bączkowski Maciej", "Compensa", "22014-1849756", 15, 25, 100
                row[14], row[15], row[16], row[17], row[23] = "01.11.2026", "OC", "OC", "Nowy biznes", ""
                sheet.append(row)
                summary = report.create_sheet("Info")
                summary["A1"] = f"report-{index}"
                report.save(root / "ASF" / f"report-{index}.xlsx")

            preset = {
                "version": "test",
                "rules": {"C_OC": {"rate": 10, "label": "OC", "sheet": "test", "cell": "A1"}},
                "confirmed_formats": [],
                "client_dictionary": {"entries": [], "source_sha256": "test", "stats": {"entries": 0}},
            }
            preset_path = root / "preset.json"
            preset_path.write_text(json.dumps(preset), encoding="utf-8")
            result = run(SimpleNamespace(
                source=str(root), output=str(root / "out"), preset=str(preset_path),
                start="2026-11-01", end="2026-11-30", confirm_format=[],
            ))

            self.assertEqual(result["summary"]["report_records"], 2)
            self.assertEqual(result["summary"]["potential_duplicate_report_rows"], 2)
            self.assertEqual(result["summary"]["wrong_rate_rows"], 0)
            self.assertEqual(result["summary"]["checked_rate_rows"], 0)
            self.assertEqual(result["summary"]["unverified_rate_rows"], 2)
            self.assertEqual([row["kind"] for row in result["unresolved"]], ["POTENCJALNY_DUPLIKAT_RAPORTU"] * 2)

    def test_conflicting_pzu_sale_markers_cannot_be_overridden_by_a_generic_dictionary_rule(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for folder in ("LISTA WYSTAWIONYCH POLIS", "WARTA", "ASF", "TABELA PROWIZJI"):
                (root / folder).mkdir()
            crm = Workbook(); sheet = crm.active
            sheet.append(["Nr. polisy", "TU", "Produkt", "Data", "", "Klient", "", "Grupa", "Składka", "", "", "Agent", "", "", "", "Status", "", ""])
            sheet.append(["1234567890-01", "PZU", "OC", "2026-07-01", "", "Klient", "", "Komunikacyjne", 1000, "", "", "Maciej", "", "", "", "Aktywna", "", ""])
            crm.save(root / "LISTA WYSTAWIONYCH POLIS" / "crm.xlsx")
            report = Workbook(); sheet = report.active
            headers = [None] * 24; headers[0] = "OFWCA imię i nazwisko (z pliku)"; sheet.append(headers)
            row = [None] * 24
            row[0], row[1], row[5], row[6], row[8], row[10], row[11], row[12] = "Maciej", "Bączkowski Maciej", "PZU", "PZU", "1234567890-01", 12, 25, 100
            row[14], row[15], row[16], row[17], row[21], row[23] = "2026-07-01", "PZU Auto OC", "PZU Auto OC", "Nowy biznes", "Wznowienie aktywne", ""
            sheet.append(row); report.save(root / "ASF" / "asf.xlsx")
            preset = {"version": "test", "rules": {"PZU_GENERIC": {"rate": 12, "label": "PZU Auto OC"}},
                "confirmed_formats": [], "client_dictionary": {"entries": [{"id": "pzu-oc", "tu": "PZU", "risk": "PZU Auto OC", "variant": "Nie wskazano", "legacy_rules": [],
                    "agents": {"Ola": {"changed": True, "status": "RATE", "rate": 12, "rule_id": "PZU_GENERIC", "raw": 12, "cell": "D8"},
                               "Maciek": {"changed": True, "status": "RATE", "rate": 12, "rule_id": "PZU_GENERIC", "raw": 12, "cell": "E8"}}}],
                    "source_sha256": "test", "stats": {"entries": 1}}}
            preset_path = root / "preset.json"; preset_path.write_text(json.dumps(preset), encoding="utf-8")
            result = run(SimpleNamespace(source=str(root), output=str(root / "out"), preset=str(preset_path),
                start="2026-06-01", end="2026-09-30", confirm_format=[]))
            self.assertEqual(result["summary"]["checked_rate_rows"], 0)
            self.assertEqual(result["summary"]["unverified_rate_rows"], 1)
            row_result = result["unresolved"][0]
            self.assertIsNone(row_result["expected_rate"])
            self.assertIn("Sprzeczny rodzaj sprzedaży PZU", row_result["reason"])


if __name__ == "__main__":
    unittest.main()
