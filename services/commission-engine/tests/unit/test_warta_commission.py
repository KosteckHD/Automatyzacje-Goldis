import datetime as dt
import json
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

from openpyxl import Workbook, load_workbook
from goldis_commissions.engine import classify_warta_identities, classify_warta_position, mark_possible_warta_transitions, run, warta_period, warta_report_period
from goldis_commissions.exporters.xlsx import build_report


class WartaCommissionImportTests(unittest.TestCase):
    def test_named_columns_and_selection_are_saved_in_findings(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for folder in ("LISTA WYSTAWIONYCH POLIS", "WARTA", "ASF"):
                (root / folder).mkdir()
            crm = Workbook(); sheet = crm.active
            sheet.append(["Nr. polisy", "TU", "Produkt", "Data", "", "Klient", "", "Grupa", "Składka", "", "", "Agent", "", "", "", "Status", "", ""])
            sheet.append(["123456789012", "WARTA", "", dt.datetime(2026, 7, 3), "", "Test", "", "Komunikacyjne", 1000, "", "", "", "", "", "", "Aktywna", "", ""])
            crm.save(root / "LISTA WYSTAWIONYCH POLIS" / "crm.xlsx")
            report = Workbook(); sheet = report.active
            sheet.append(["Okres rozliczeniowy:", None, None, "01/09/2026 - 15/09/2026"])
            sheet.append(["Termin płatności:", None, None, "15/10/2026"])
            sheet.append(["Numer OFWCA", "Agent", "Nr polisy", "", "Inkaso składki (PLN)", "", "Prowizja do zafakturowania (PLN)", "Prowizja zafakturowana (PLN)", "", "", "ID POZYCJI", "OKRES ROZLICZENIA", "RODZAJ POZYCJI"])
            sheet.append(["1", "Test", "123456789012", "", 0, "", 125, 0, "", "", "TX-001", "11.2026", ""])
            sheet.append(["1", "Test", "123456789012", "", 0, "", 0, 0, "", "", "TX-002", "", ""])
            report.save(root / "WARTA" / "warta.xlsx")
            preset = root / "preset.json"
            preset.write_text(json.dumps({"version":"test", "rules":{}, "client_dictionary":{"entries":[], "source_sha256":"test", "stats":{"entries":0}}}), encoding="utf-8")
            result = run(SimpleNamespace(source=str(root), output=str(root / "out"), preset=str(preset), start="2026-06-01", end="2026-09-30", confirm_format=[]))
            row = result["unresolved"][0]
            self.assertEqual((row["warta_invoiced"], row["warta_pending"], row["warta_selected_commission"], row["commission"]), (0, 125, 125, 125))
            self.assertEqual(row["warta_commission_status"], "WYBRANA")
            classified = result["warta_reconciliation"]
            self.assertEqual((classified["pending_total"], classified["invoiced_total"], classified["unresolved_count"]), ("125.00", "0.00", 0))
            self.assertEqual((classified["known_period_count"], classified["unknown_period_count"]), (2, 0))
            self.assertEqual((classified["rows"][0]["warta_transaction_id"], classified["rows"][0]["warta_period"]), ("TX-001", "2026-11"))
            self.assertEqual(classified["rows"][1]["warta_period"], "2026-09-01 – 2026-09-15")
            self.assertEqual(classified["rows"][1]["warta_settlement_date"], "")
            workbook = load_workbook(BytesIO(build_report(result)), data_only=True)
            self.assertIn("Warta", workbook.sheetnames)
            self.assertEqual(workbook["Warta"]["B3"].value, 125.0)
            self.assertEqual(workbook["Warta"]["B4"].value, 0)
            workbook.close()

    def test_warta_rows_with_explicit_id_collapse_only_when_state_matches(self):
        rows = [
            {"id": "A", "source_type": "WARTA", "warta_transaction_id": "TX-1", "number": "P1", "agent": "Ola", "warta_invoiced": 40, "warta_pending": 0, "warta_commission_status": "WYBRANA", "warta_period": "2026-11", "file": "a.xlsx", "sheet": "Dane", "row": 2},
            {"id": "B", "source_type": "WARTA", "warta_transaction_id": "tx-1", "number": "P1", "agent": "Ola", "warta_invoiced": 40, "warta_pending": 0, "warta_commission_status": "WYBRANA", "warta_period": "2026-11", "file": "b.xlsx", "sheet": "Dane", "row": 2},
            {"id": "C", "source_type": "WARTA", "warta_transaction_id": "TX-2", "number": "P1", "agent": "Ola", "warta_invoiced": 20, "warta_pending": 0, "warta_commission_status": "WYBRANA", "warta_period": "2026-11", "file": "a.xlsx", "sheet": "Dane", "row": 3},
            {"id": "D", "source_type": "WARTA", "warta_transaction_id": "TX-2", "number": "P1", "agent": "Ola", "warta_invoiced": 30, "warta_pending": 0, "warta_commission_status": "WYBRANA", "warta_period": "2026-11", "file": "b.xlsx", "sheet": "Dane", "row": 3},
        ]
        retained, _ = classify_warta_identities(rows)
        by_id = {row["id"]: row for row in retained}
        self.assertEqual(set(by_id), {"A", "C", "D"})
        self.assertEqual(by_id["A"]["warta_identity_status"], "DUPLICATE_COLLAPSED")
        self.assertEqual(by_id["A"]["warta_duplicate_refs"][0]["file"], "b.xlsx")
        self.assertEqual(by_id["C"]["warta_identity_status"], "IDENTIFIER_CONFLICT")
        self.assertEqual(by_id["D"]["warta_identity_status"], "IDENTIFIER_CONFLICT")

    def test_same_amount_different_status_across_files_is_unresolved(self):
        common = {"source_type": "WARTA", "number": "123456789012", "agent": "Ola",
                  "warta_selected_commission": 125, "inkaso": 500, "warta_counted": True, "sheet": "Dane"}
        rows = [
            {**common, "id": "A", "file": "a.xlsx", "row": 2, "warta_position_type": "PENDING"},
            {**common, "id": "B", "file": "b.xlsx", "row": 4, "warta_position_type": "INVOICED"},
            {**common, "id": "C", "file": "c.xlsx", "row": 5, "warta_position_type": "INVOICED", "inkaso": 600},
            {**common, "id": "D", "file": "d.xlsx", "row": 6, "warta_position_type": "PENDING", "agent": "Maciek"},
            {**common, "id": "E", "file": "e.xlsx", "row": 7, "warta_position_type": "PENDING", "inkaso": 700, "warta_transaction_id": "TX-1"},
            {**common, "id": "F", "file": "f.xlsx", "row": 8, "warta_position_type": "INVOICED", "inkaso": 700, "warta_transaction_id": "TX-2"},
        ]
        mark_possible_warta_transitions(rows)
        for row in (rows[0], rows[1], rows[2], rows[4], rows[5]):
            self.assertFalse(row["warta_counted"])
            self.assertEqual(row["warta_identity_status"], "POSSIBLE_STATUS_TRANSITION")
            self.assertGreaterEqual(len(row["warta_duplicate_refs"]), 1)
        self.assertTrue(rows[3]["warta_counted"])
        independent = [dict(common, id="G", file="g.xlsx", row=2, warta_position_type="PENDING", warta_transaction_id="TX-1"),
                       dict(common, id="H", file="h.xlsx", row=3, warta_position_type="INVOICED", warta_transaction_id="TX-2")]
        mark_possible_warta_transitions(independent)
        self.assertTrue(all(row["warta_counted"] for row in independent))

    def test_warta_corrections_need_an_explicit_source_marker_and_period_is_never_inferred(self):
        row = {"warta_commission_status": "WYBRANA", "warta_selected_commission": -25,
               "warta_invoiced": -25, "warta_pending": 0, "warta_adjustment_marker": ""}
        classify_warta_position(row)
        self.assertFalse(row["warta_counted"])
        self.assertIn("bez jawnego oznaczenia", row["warta_unresolved_reason"])
        row["warta_adjustment_marker"] = "Korekta"
        classify_warta_position(row)
        self.assertTrue(row["warta_counted"])
        self.assertEqual(row["warta_position_type"], "CORRECTION_INVOICED")
        self.assertEqual(warta_period("11.2026"), ("2026-11", "KNOWN_PERIOD"))
        self.assertEqual(warta_period(None), ("", "UNKNOWN_PERIOD"))

    def test_report_period_rejects_conflicting_or_reversed_ranges(self):
        first = ["Okres rozliczeniowy:", None, "01/09/2026 - 15/09/2026"]
        second = ["Okres rozliczeniowy:", None, "16/09/2026 - 30/09/2026"]
        reversed_dates = ["Okres rozliczeniowy:", None, "15/09/2026 - 01/09/2026"]
        self.assertEqual(warta_report_period([first, second]), "")
        self.assertEqual(warta_report_period([reversed_dates]), "")
        self.assertEqual(warta_report_period([["Termin płatności:", *first[1:]]]), "")

if __name__ == "__main__": unittest.main()
