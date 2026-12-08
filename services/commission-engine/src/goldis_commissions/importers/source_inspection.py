from __future__ import annotations

import datetime as dt
import re
from io import BytesIO
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.utils.datetime import from_excel

from .workbook import WorkbookInputError, validate_workbook


PARSER_VERSION = "commission-engine-v1.1"
MAX_WARNING_SAMPLES = 200


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def _normalized(value: Any) -> str:
    return " ".join(_text(value).upper().split())


def parse_crm_date(value: Any) -> dt.date | None:
    if isinstance(value, dt.datetime):
        return value.date()
    if isinstance(value, dt.date):
        return value
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        try:
            converted = from_excel(value)
            if isinstance(converted, dt.datetime):
                return converted.date()
            if isinstance(converted, dt.date):
                return converted
        except (OverflowError, TypeError, ValueError):
            return None
    text = _text(value)
    for pattern in ("%Y-%m-%d", "%d.%m.%Y", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d"):
        try:
            return dt.datetime.strptime(text, pattern).date()
        except ValueError:
            continue
    return None


def _header_row(rows: list[tuple[Any, ...]], source_type: str) -> int | None:
    expected = {
        "CRM": "NR. POLISY",
        "ASF": "OFWCA IMIĘ I NAZWISKO (Z PLIKU)",
        "WARTA": "NUMER OFWCA",
    }[source_type]
    for index, row in enumerate(rows[:20 if source_type != "CRM" else 15]):
        if row and _normalized(row[0]) == expected:
            return index
    return None


def inspect_source_file(data: bytes, source_type: str, file_name: str) -> dict[str, Any]:
    if source_type not in {"CRM", "ASF", "WARTA"}:
        raise WorkbookInputError("INVALID_SOURCE_TYPE", "Nieznany rodzaj pliku wejściowego.")
    validate_workbook(data, Path(file_name).suffix.lower())
    try:
        value_book = openpyxl.load_workbook(BytesIO(data), read_only=True, data_only=True, keep_vba=False)
        formula_book = openpyxl.load_workbook(BytesIO(data), read_only=True, data_only=False, keep_vba=False)
    except (OSError, ValueError, KeyError) as exc:
        raise WorkbookInputError("INVALID_XLSX", "Nie można otworzyć skoroszytu.") from exc

    row_count = 0
    rejected_count = 0
    issued_dates: set[str] = set()
    warnings: list[dict[str, Any]] = []
    recognized_sheets: list[str] = []

    def warn(code: str, sheet: str, row: int | None, field: str) -> None:
        nonlocal rejected_count
        rejected_count += 1
        if len(warnings) < MAX_WARNING_SAMPLES:
            warnings.append({"code": code, "sheet": sheet, "row": row, "field": field})

    try:
        for value_sheet in value_book.worksheets:
            value_sheet.reset_dimensions()
            values = [tuple(row) for row in value_sheet.iter_rows(values_only=True)]
            header = _header_row(values, source_type)
            if header is None:
                continue
            recognized_sheets.append(value_sheet.title)
            formula_sheet = formula_book[value_sheet.title]
            formula_sheet.reset_dimensions()
            header_values = values[header]
            critical = {
                "CRM": {1, 2, 4, 8, 12, 16},
                "ASF": {2, 6, 7, 9, 11, 13, 15, 16, 17, 18, 22, 24},
                "WARTA": {2, 3},
            }[source_type]
            if source_type == "WARTA":
                for index, title in enumerate(header_values, 1):
                    if _normalized(title) in {
                        "PROWIZJA ZAFAKTUROWANA (PLN)",
                        "PROWIZJA DO ZAFAKTUROWANIA (PLN)",
                    }:
                        critical.add(index)
                if not {
                    "PROWIZJA ZAFAKTUROWANA (PLN)",
                    "PROWIZJA DO ZAFAKTUROWANIA (PLN)",
                }.issubset({_normalized(title) for title in header_values}):
                    raise WorkbookInputError(
                        "WARTA_COLUMNS_MISSING",
                        f"{value_sheet.title}: brakuje kolumn z kwotami prowizji.",
                    )

            for row_index, (row_values, formula_row) in enumerate(
                zip(values[header + 1 :], formula_sheet.iter_rows(min_row=header + 2)), header + 2
            ):
                populated = any(value is not None and _text(value) for value in row_values)
                if not populated:
                    continue
                formula_found = next(
                    (
                        cell
                        for column, cell in enumerate(formula_row, 1)
                        if column in critical and isinstance(cell.value, str) and cell.value.startswith("=")
                    ),
                    None,
                )
                if formula_found is not None:
                    raise WorkbookInputError(
                        "FORMULA_REQUIRES_VALUE",
                        f"{value_sheet.title}!{formula_found.coordinate}",
                    )

                minimum_columns = {"CRM": 18, "ASF": 24, "WARTA": 10}[source_type]
                number_column = {"CRM": 0, "ASF": 8, "WARTA": 2}[source_type]
                if len(row_values) < minimum_columns:
                    warn("ROW_INCOMPLETE", value_sheet.title, row_index, "row")
                    continue
                if len(row_values) <= number_column or not _text(row_values[number_column]):
                    warn("POLICY_NUMBER_MISSING", value_sheet.title, row_index, "policy_number")
                    continue
                if source_type == "CRM":
                    if not _text(row_values[1]):
                        warn("INSURER_MISSING", value_sheet.title, row_index, "insurer")
                        continue
                    issued = parse_crm_date(row_values[3])
                    if issued is None:
                        warn("CRM_DATE_INVALID", value_sheet.title, row_index, "issued_date")
                        continue
                    issued_dates.add(issued.isoformat())
                elif source_type == "ASF" and not _text(row_values[1]):
                    if len(warnings) < MAX_WARNING_SAMPLES:
                        warnings.append({"code": "OFWCA_MISSING", "sheet": value_sheet.title, "row": row_index, "field": "ofwca"})
                row_count += 1
    finally:
        value_book.close()
        formula_book.close()

    if not recognized_sheets:
        label = {"CRM": "listy polis CRM", "ASF": "raportu ASF", "WARTA": "raportu Warty"}[source_type]
        raise WorkbookInputError("SOURCE_FORMAT_UNRECOGNIZED", f"Nie rozpoznano {label}.")

    sorted_dates = sorted(issued_dates)
    return {
        "sourceType": source_type,
        "parserVersion": PARSER_VERSION,
        "recognizedSheets": recognized_sheets,
        "rowCount": row_count,
        "rejectedRowCount": rejected_count,
        "dateFrom": sorted_dates[0] if sorted_dates else None,
        "dateTo": sorted_dates[-1] if sorted_dates else None,
        "issuedDates": sorted_dates,
        "warnings": warnings,
    }
