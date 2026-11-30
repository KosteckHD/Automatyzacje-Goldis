import datetime as dt
import json
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

from openpyxl import Workbook, load_workbook
from goldis_commissions.engine import run
from goldis_commissions.exporters.xlsx import build_report


class WartaReconciliationTests(unittest.TestCase):
    def test_export_cleans_legacy_dictionary_messages_and_status_codes(self):
        old_reason = 'Klient zadeklarował, że nie oferuje tego produktu dla Maciek: NIE MAM TAKIEGO CZEGOS. Pozycja MTU!D3. Rozliczenie pozostaje w audycie.'
        issue = {'kind': 'BRAK_WERYFIKACJI_PROCENTU', 'reason': old_reason, 'rule_confidence': 'LEGACY', 'rule_date_basis': 'CRM_ISSUE_DATE'}
        book = load_workbook(BytesIO(build_report({'summary': {}, 'unresolved': [issue]})), data_only=True)
        sheet = book['Do wyjaśnienia']
        headers = {cell.value: cell.column for cell in sheet[1]}
        self.assertEqual(sheet.cell(2, headers['Powód / wyjaśnienie']).value, 'Brak stawki prowizji dla tej osoby i produktu w słowniku.')
        self.assertEqual(sheet.cell(2, headers['Status reguły']).value, 'Historyczna')
        self.assertEqual(sheet.cell(2, headers['Podstawa daty reguły']).value, 'Data wystawienia w CRM')
        book.close()

    def test_suffixed_numbers_require_matching_customer_and_unique_identity_in_both_directions(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for folder in ("LISTA WYSTAWIONYCH POLIS", "WARTA", "ASF"):
                (root / folder).mkdir()
            crm = Workbook()
            crm.active.append(["Nr. polisy", "TU", "Produkt", "Data", "", "Klient", "", "Grupa", "Składka", "", "", "Agent", "", "", "", "Status", "", ""])
            for index, name in enumerate(("Łukasz Testowy", "Inny Klient", "Brak danych", "Konflikt Sufiksu", "Kolizja CRM"), start=1):
                crm.active.append([f"{index:012}", "WARTA", "", dt.date(2026, 11, 3), "", name, "", "Komunikacyjne", 100, "", "", "", "", "", "", "Aktywna", "", ""])
            crm.active.append(["000000000005W01", "WARTA", "", dt.date(2026, 10, 3), "", "Kolizja CRM", "", "Komunikacyjne", 100, "", "", "", "", "", "", "Aktywna", "", ""])
            crm.save(root / "LISTA WYSTAWIONYCH POLIS" / "crm.xlsx")

            report = Workbook()
            report.active.append(["Numer OFWCA", "Agent", "Nr polisy", "Ubezpieczający", "Inkaso składki (PLN)", "", "Prowizja do zafakturowania (PLN)", "Prowizja zafakturowana (PLN)", "", ""])
            for policy_number, name in (
                ("000000000001W01", "TESTOWY, LUKASZ"),
                ("000000000001W01", "Łukasz Testowy"),
                ("000000000002W01", "Nie ten klient"),
                ("000000000003W01", ""),
                ("000000000004W01", "Konflikt Sufiksu"),
                ("000000000004W02", "Konflikt Sufiksu"),
                ("000000000005W01", "Kolizja CRM"),
            ):
                report.active.append(["1", "Test", policy_number, name, 100, "", 25, 0, "", ""])
            report.save(root / "WARTA" / "warta.xlsx")

            preset = root / "preset.json"
            preset.write_text(json.dumps({"version": "test", "rules": {},
                "client_dictionary": {"entries": [], "source_sha256": "test", "stats": {"entries": 0}}}), encoding="utf-8")
            result = run(SimpleNamespace(source=str(root), output=str(root / "out"), preset=str(preset),
                start="2026-11-01", end="2026-11-30", confirm_format=[]))

        self.assertEqual(result["summary"]["matched_policies"], 1)
        self.assertEqual(result["summary"]["candidate_policies"], 4)
        self.assertEqual(result["summary"]["asf_unverified_rate_rows"], 0)
        self.assertEqual(result["summary"]["warta_position_count"], 7)
        warta = result["warta_reconciliation"]
        self.assertEqual(warta["pending_total"], "50.00")
        self.assertEqual(warta["unresolved_count"], 5)
        verified = [row for row in warta["rows"] if row["match_reason"]]
        self.assertEqual([row["report_number"] for row in verified], ["000000000001W01"] * 2)
        reverse_refs = {ref["row"] for group in result["reverse_audit"]["rows"] for ref in group["refs"]}
        self.assertTrue(reverse_refs.isdisjoint(row["row"] for row in verified))
        self.assertEqual(result["reverse_audit"]["report_record_status_counts"]["FORMAT_PRZYJETY"], 2)

    def test_installments_corrections_and_uncertain_duplicates_reconcile_to_export(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for folder in ("LISTA WYSTAWIONYCH POLIS", "WARTA", "ASF"):
                (root / folder).mkdir()
            crm = Workbook(); sheet = crm.active
            sheet.append(["Nr. polisy", "TU", "Produkt", "Data", "", "Klient", "", "Grupa", "Składka", "", "", "Agent", "", "", "", "Status", "", ""])
            sheet.append(["123456789012", "WARTA", "", dt.datetime(2026, 11, 3), "", "Test", "", "Komunikacyjne", 1000, "", "", "", "", "", "", "Aktywna", "", ""])
            sheet.append(["999999999999", "WARTA", "", dt.datetime(2026, 11, 3), "", "Test", "", "Komunikacyjne", 1000, "", "", "", "", "", "", "Aktywna", "", ""])
            crm.save(root / "LISTA WYSTAWIONYCH POLIS" / "crm.xlsx")
            headers = ["Numer OFWCA", "Agent", "Nr polisy", "ID POZYCJI", "Inkaso składki (PLN)", "OKRES ROZLICZENIA", "RODZAJ POZYCJI", "Prowizja do zafakturowania (PLN)", "Prowizja zafakturowana (PLN)", ""]
            rows_a = [
                ["1", "Ola", "123456789012", "TX-1", 100, "10.2026", "", 0, 400, ""],
                ["1", "Ola", "123456789012", "TX-2", 100, "11.2026", "", 0, 20, ""],
                ["2", "Maciek", "123456789012", "TX-3", 100, "", "", 600, 0, ""],
                ["1", "Ola", "123456789012", "TX-4", -25, "11.2026", "Korekta", 0, -25, ""],
                ["1", "Ola", "123456789012", "TX-5", -10, "11.2026", "", 0, -10, ""],
                ["1", "Ola", "123456789012", "TX-6", 100, "11.2026", "", 15, 20, ""],
                ["1", "Ola", "123456789012", "", 100, "11.2026", "", 0, 50, ""],
                ["1", "Ola", "999999999999W1", "TX-CANDIDATE", 100, "11.2026", "", 100, 0, ""],
            ]
            rows_b = [
                rows_a[0][:],
                ["1", "Ola", "123456789012", "TX-2", 100, "11.2026", "", 0, 30, ""],
                rows_a[6][:],
            ]
            for file_name, source_rows in (("warta-a.xlsx", rows_a), ("warta-b.xlsx", rows_b)):
                report = Workbook(); sheet = report.active
                sheet.append(headers)
                for row in source_rows: sheet.append(row)
                report.save(root / "WARTA" / file_name)
            preset = root / "preset.json"
            preset.write_text(json.dumps({"version": "test", "rules": {}, "client_dictionary": {"entries": [], "source_sha256": "test", "stats": {"entries": 0}}}), encoding="utf-8")
            result = run(SimpleNamespace(source=str(root), output=str(root / "out"), preset=str(preset), start="2026-11-01", end="2026-11-30", confirm_format=[]))

        reconciliation = result["warta_reconciliation"]
        self.assertEqual(reconciliation["position_count"], 10)
        self.assertEqual(reconciliation["invoiced_total"], "375.00")
        self.assertEqual(reconciliation["pending_total"], "600.00")
        self.assertEqual(reconciliation["unresolved_count"], 7)
        self.assertEqual(reconciliation["unknown_period_count"], 1)
        candidate = next(row for row in reconciliation["rows"] if row["warta_transaction_id"] == "TX-CANDIDATE")
        self.assertEqual(candidate["kind"], "DOPASOWANIE_NUMERU")
        self.assertEqual(candidate["warta_selected_commission"], 100)
        self.assertFalse(candidate["warta_counted"])
        collapsed = next(row for row in reconciliation["rows"] if row["warta_transaction_id"] == "TX-1")
        self.assertEqual(collapsed["warta_identity_status"], "DUPLICATE_COLLAPSED")
        self.assertEqual(len(collapsed["warta_duplicate_refs"]), 1)
        conflicts = [row for row in reconciliation["rows"] if row["warta_transaction_id"] == "TX-2"]
        self.assertEqual(len(conflicts), 2)
        self.assertTrue(all(not row["warta_counted"] for row in conflicts))
        no_id = [row for row in reconciliation["rows"] if not row["warta_transaction_id"]]
        self.assertEqual(len(no_id), 2)
        self.assertTrue(all(not row["warta_counted"] and row["kind"] == "POTENCJALNY_DUPLIKAT_RAPORTU" for row in no_id))
        xlsx = build_report(result)
        self.assertTrue(xlsx.startswith(b"PK"))
        workbook = load_workbook(BytesIO(xlsx), data_only=True)
        sheet = workbook["Warta"]
        self.assertEqual((sheet["B2"].value, sheet["B3"].value, sheet["B4"].value, sheet["B5"].value),
                         (375.0, 600.0, 7, 10))
        self.assertEqual(sheet.max_row - 7, reconciliation["position_count"])
        workbook.close()

    def test_export_includes_review_status_without_changing_snapshot(self):
        issue = {"kind": "BLEDNY_PROCENT", "policy_id": "P1", "file": "a.xlsx", "sheet": "Dane", "row": 2}
        warta = {"kind": "MOZLIWA_ZMIANA_STATUSU_WARTY", "policy_id": "P2", "file": "b.xlsx", "sheet": "Dane", "row": 3}
        result = {"summary": {}, "issues": [issue], "unresolved": [warta], "details": [issue, warta],
                  "warta_reconciliation": {"rows": [warta]},
                  "review_findings": [{"row": issue, "status": "reviewed"}, {"row": warta, "status": "open"}]}
        book = load_workbook(BytesIO(build_report(result)), data_only=True)
        for name, expected in (("Problemy", "Obsłużona"), ("Do wyjaśnienia", "Do sprawdzenia")):
            sheet = book[name]
            column = next(c.column for c in sheet[1] if c.value == "Status obsługi")
            self.assertEqual(sheet.cell(2, column).value, expected)
        sheet = book["Warta"]
        column = next(c.column for c in sheet[7] if c.value == "Status obsługi")
        self.assertEqual(sheet.cell(8, column).value, "Do sprawdzenia")
        book.close()
        self.assertNotIn("review_status", issue)


if __name__ == "__main__":
    unittest.main()
