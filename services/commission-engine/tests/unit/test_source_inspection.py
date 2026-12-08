import datetime as dt
import tempfile
import unittest
from io import BytesIO
from pathlib import Path

import openpyxl

from goldis_commissions.engine import load_book
from goldis_commissions.importers.source_inspection import inspect_source_file, parse_crm_date
from goldis_commissions.importers.workbook import WorkbookInputError


class SourceInspectionTests(unittest.TestCase):
    def workbook_bytes(self, book):
        output = BytesIO()
        book.save(output)
        return output.getvalue()

    def crm_book(self, date_value="10.11.2026", policy_number="PZU-001"):
        book = openpyxl.Workbook()
        sheet = book.active
        sheet.title = "CRM"
        headers = [None] * 18
        headers[0] = "Nr. polisy"
        sheet.append(headers)
        row = [None] * 18
        row[0], row[1], row[3], row[5], row[8], row[15], row[17] = policy_number, "PZU", date_value, "Klient", 1000, "Aktywna", "x"
        sheet.append(row)
        return book

    def test_polish_text_crm_date_is_parsed_and_counted(self):
        self.assertEqual(parse_crm_date("10.11.2026"), dt.date(2026, 11, 10))
        report = inspect_source_file(self.workbook_bytes(self.crm_book()), "CRM", "crm.xlsx")
        self.assertEqual(report["rowCount"], 1)
        self.assertEqual(report["issuedDates"], ["2026-11-10"])
        self.assertEqual(report["rejectedRowCount"], 0)

    def test_formula_in_unrelated_sheet_does_not_reject_source(self):
        book = self.crm_book()
        summary = book.create_sheet("Podsumowanie")
        summary["A1"] = "=1+1"
        report = inspect_source_file(self.workbook_bytes(book), "CRM", "crm.xlsx")
        self.assertEqual(report["rowCount"], 1)

    def test_formula_in_critical_source_cell_is_rejected_with_location(self):
        book = self.crm_book()
        book["CRM"]["A2"] = "=\"PZU-001\""
        with self.assertRaises(WorkbookInputError) as raised:
            inspect_source_file(self.workbook_bytes(book), "CRM", "crm.xlsx")
        self.assertEqual(raised.exception.code, "FORMULA_REQUIRES_VALUE")
        self.assertIn("CRM!A2", str(raised.exception))

    def test_missing_asf_ofwca_is_a_warning_not_a_dropped_row(self):
        book = openpyxl.Workbook()
        sheet = book.active
        headers = [None] * 24
        headers[0] = "OFWCA imię i nazwisko (z pliku)"
        sheet.append(headers)
        row = [None] * 24
        row[8], row[10], row[23] = "PZU-001", 0.15, "x"
        sheet.append(row)
        report = inspect_source_file(self.workbook_bytes(book), "ASF", "asf.xlsx")
        self.assertEqual(report["rowCount"], 1)
        self.assertEqual(report["rejectedRowCount"], 0)
        self.assertIn("OFWCA_MISSING", [warning["code"] for warning in report["warnings"]])

    def test_percent_cell_is_converted_from_fraction_to_percentage_points(self):
        book = openpyxl.Workbook()
        sheet = book.active
        sheet.append(["header"] * 11)
        sheet.append([None] * 10 + [0.15])
        sheet["K2"].number_format = "0.00%"
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "rates.xlsx"
            book.save(path)
            self.assertEqual(load_book(path, {11})["Sheet"][1][10], 15.0)

    def test_warta_requires_named_commission_columns(self):
        book = openpyxl.Workbook()
        sheet = book.active
        headers = [None] * 10
        headers[0], headers[2] = "Numer OFWCA", "Numer polisy"
        sheet.append(headers)
        with self.assertRaises(WorkbookInputError) as raised:
            inspect_source_file(self.workbook_bytes(book), "WARTA", "warta.xlsx")
        self.assertEqual(raised.exception.code, "WARTA_COLUMNS_MISSING")


if __name__ == "__main__":
    unittest.main()
