from __future__ import annotations

from io import BytesIO
from typing import Any
from decimal import Decimal

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from ..display_text import display_reason

DISPLAY_CODES = {
    'kind': {'ZGODNA': 'Stawka zgodna', 'BRAK_PROWIZJI': 'Brak rozliczenia', 'BLEDNY_PROCENT': 'Rozbieżna stawka', 'BRAK_WERYFIKACJI_PROCENTU': 'Bez oceny procentu', 'DOPASOWANIE_NUMERU': 'Niepewny numer', 'POTENCJALNY_DUPLIKAT_RAPORTU': 'Możliwy duplikat raportu', 'DUPLIKAT_ID_WARTY': 'Sprzeczne pozycje Warty', 'MOZLIWA_ZMIANA_STATUSU_WARTY': 'Możliwa zmiana statusu Warty', 'ROZNI_AGENCI': 'Różni OFWCA'},
    'rule_date_basis': {'CRM_ISSUE_DATE': 'Data wystawienia w CRM', 'REPORT_CONTRACT_DATE': 'Data umowy w raporcie'},
    'rule_validity_status': {'KNOWN': 'Znany', 'UNKNOWN': 'Nieznany'},
    'rule_confidence': {'CONFIRMED': 'Potwierdzona', 'TRIAL': 'Próbna', 'LEGACY': 'Historyczna', 'UNVERIFIED': 'Niezweryfikowana'},
    'warta_position_type': {'INVOICED': 'Zafakturowana', 'PENDING': 'Do zafakturowania', 'ZERO': 'Kwota zerowa', 'UNRESOLVED': 'Do wyjaśnienia', 'CORRECTION_INVOICED': 'Korekta zafakturowana', 'CORRECTION_PENDING': 'Korekta do zafakturowania'},
    'warta_period_status': {'KNOWN_PERIOD': 'Znany', 'UNKNOWN_PERIOD': 'Nieznany'},
    'warta_commission_status': {'WYBRANA': 'Kwota wybrana', 'ZERO': 'Kwota zerowa', 'DWIE_KWOTY': 'Dwie kwoty do wyjaśnienia', 'NIEPRAWIDLOWA_KWOTA': 'Nieprawidłowa kwota', 'BRAK_KOLUMN': 'Brak kolumn prowizji'},
    'warta_identity_status': {'NO_ID': 'Brak identyfikatora', 'DUPLICATE_COLLAPSED': 'Scalono identyczne pozycje', 'IDENTIFIER_CONFLICT': 'Sprzeczne dane identyfikatora', 'POSSIBLE_STATUS_TRANSITION': 'Możliwa zmiana statusu'},
}

def display_value(key: str, value: Any) -> Any:
    if key == 'reason':
        return display_reason(value)
    if key in DISPLAY_CODES and isinstance(value, str) and value:
        return DISPLAY_CODES[key].get(value, 'Do sprawdzenia')
    return value


def _literal(cell: Any, value: Any) -> None:
    if value is None:
        cell.value = None
    elif isinstance(value, (int, float, Decimal)) and not isinstance(value, bool):
        cell.value = value
    else:
        cell.value = str(value)
        cell.data_type = "s"


def build_report(result: dict[str, Any]) -> bytes:
    if not isinstance(result, dict) or not isinstance(result.get("summary"), dict):
        raise ValueError("INVALID_RESULT_SNAPSHOT")
    workbook = Workbook()
    summary = workbook.active
    summary.title = "Podsumowanie"
    summary.append(["Porównanie prowizji", "Wartość"])
    summary.append(["Okres wystawienia CRM", f"{result.get('start', '')} – {result.get('end', '')}"])
    summary.append(["Wersja słownika", result.get("preset_version", "")])
    for key, value in result["summary"].items():
        summary.append([key, value])

    def finding_identity(row):
        return tuple(str(row.get(field) or "") for field in ("policy_id", "kind", "file", "sheet", "row"))

    statuses = {}
    policy_statuses = {}
    for finding in result.get("review_findings", []):
        if isinstance(finding, dict) and isinstance(finding.get("row"), dict):
            row = finding["row"]
            status = finding.get("status", "open")
            statuses[finding_identity(row)] = status
            if row.get("kind") == "DOPASOWANIE_NUMERU":
                policy_statuses[str(row.get("policy_id") or "")] = status

    def review_status(row):
        status = statuses.get(finding_identity(row))
        if status is None and row.get("kind") == "DOPASOWANIE_NUMERU":
            status = policy_statuses.get(str(row.get("policy_id") or ""))
        return {"open": "Do sprawdzenia", "reviewed": "Obsłużona"}.get(status, "")

    columns = [
        ("kind", "Rodzaj wyniku"), ("insurer", "Towarzystwo"), ("issued", "Data wystawienia"),
        ("number", "Numer polisy CRM"), ("report_number", "Numer w rozliczeniu"),
        ("agent", "OFWCA"), ("risk", "Ryzyko"), ("profile", "Profil"),
        ("expected_rate", "Oczekiwany %"), ("actual_rate", "Otrzymany %"),
        ("difference_pp", "Różnica p.p."), ("source_type", "Źródło rozliczenia"),
        ("warta_invoiced", "Warta: prowizja zafakturowana PLN"),
        ("warta_pending", "Warta: prowizja do zafakturowania PLN"),
        ("warta_selected_commission", "Warta: wybrana prowizja PLN"),
        ("warta_commission_status", "Warta: status wyboru prowizji"),
        ("warta_transaction_id", "Warta: identyfikator pozycji"),
        ("warta_period", "Warta: okres rozliczenia"),
        ("warta_period_status", "Warta: status okresu"),
        ("warta_position_type", "Warta: typ pozycji"),
        ("warta_counted", "Warta: ujęta w potwierdzonych sumach"),
        ("warta_unresolved_reason", "Warta: powód wyłączenia z sumy"),
        ("warta_duplicate_refs", "Warta: powiązane kopie źródłowe"),
        ("file", "Plik"), ("sheet", "Arkusz"), ("row", "Wiersz"), ("reason", "Powód / wyjaśnienie"),
        ("rule_id", "ID reguły"), ("rule_source_file", "Źródło reguły"),
        ("rule_source", "Arkusz / komórka reguły"), ("rule_date_basis", "Podstawa daty reguły"),
        ("rule_effective_from", "Reguła obowiązuje od"), ("rule_effective_to", "Reguła obowiązuje do"),
        ("rule_validity_status", "Pewność okresu reguły"), ("rule_confidence", "Status reguły"),
        ("rule_priority", "Priorytet reguły"),
        ("review_status", "Status obsługi"),
    ]
    for sheet_name, record_key in [("Problemy", "issues"), ("Do wyjaśnienia", "unresolved"), ("Pozycje", "details")]:
        sheet = workbook.create_sheet(sheet_name)
        sheet.append([label for _, label in columns])
        row_number = 2
        for record in result.get(record_key, []):
            if not isinstance(record, dict):
                continue
            for col, (key, _) in enumerate(columns, 1):
                value = review_status(record) if key == "review_status" else record.get(key)
                _literal(sheet.cell(row_number, col), display_value(key, value))
            row_number += 1

    warta = result.get("warta_reconciliation")
    if isinstance(warta, dict):
        sheet = workbook.create_sheet("Warta")
        sheet.append(["Potwierdzone pozycje Warty", "Kwota / liczba"])
        sheet.append(["Prowizja zafakturowana (PLN)", float(Decimal(str(warta.get("invoiced_total", "0"))))])
        sheet.append(["Prowizja do zafakturowania (PLN)", float(Decimal(str(warta.get("pending_total", "0"))))])
        sheet.append(["Pozycje do wyjaśnienia", int(warta.get("unresolved_count", 0))])
        sheet.append(["Pozycje Warty w zestawieniu", int(warta.get("position_count", 0))])
        sheet.append([])
        warta_columns = [
            ("policy_id", "ID polisy CRM"), ("number", "Numer polisy CRM"), ("customer", "Klient"),
            ("issued", "Data wystawienia CRM"), ("agent", "OFWCA"), ("warta_period", "Okres rozliczenia Warty"),
            ("warta_period_status", "Status okresu"), ("warta_transaction_id", "ID pozycji"),
            ("warta_invoiced", "Prowizja zafakturowana PLN"), ("warta_pending", "Prowizja do zafakturowania PLN"),
            ("warta_selected_commission", "Wybrana prowizja PLN"), ("warta_commission_status", "Status wyboru"),
            ("warta_position_type", "Typ pozycji"), ("warta_counted", "Ujęta w sumach"),
            ("warta_unresolved_reason", "Powód wyłączenia"), ("warta_identity_status", "Status identyfikatora"),
            ("warta_duplicate_refs", "Powiązane kopie źródłowe"),
            ("file", "Plik"), ("sheet", "Arkusz"), ("row", "Wiersz"),
            ("report_number", "Numer w raporcie"), ("match_reason", "Podstawa dopasowania"),
            ("review_status", "Status obsługi"),
        ]
        sheet.append([label for _, label in warta_columns])
        row_number = 8
        for record in warta.get("rows", []):
            if not isinstance(record, dict):
                continue
            for col, (key, _) in enumerate(warta_columns, 1):
                value = review_status(record) if key == "review_status" else record.get(key)
                _literal(sheet.cell(row_number, col), display_value(key, value))
            row_number += 1

    for sheet in workbook.worksheets:
        warta_sheet = sheet.title == "Warta"
        sheet.freeze_panes = "A8" if warta_sheet else "A2"
        sheet.auto_filter.ref = f"A7:{sheet.calculate_dimension().split(':')[-1]}" if warta_sheet and sheet.max_row >= 7 else sheet.dimensions if not warta_sheet else None
        for cell in sheet[1]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="17324D")
            cell.alignment = Alignment(vertical="center", wrap_text=True)
        sheet.row_dimensions[1].height = 30
        if warta_sheet:
            for cell in sheet[7]:
                cell.font = Font(bold=True, color="FFFFFF")
                cell.fill = PatternFill("solid", fgColor="17324D")
                cell.alignment = Alignment(vertical="center", wrap_text=True)
            sheet.row_dimensions[7].height = 30
        for column in sheet.columns:
            letter = column[0].column_letter
            width = min(max(max((len(str(c.value or "")) for c in column[:100]), default=8) + 2, 12), 46)
            sheet.column_dimensions[letter].width = width

    output = BytesIO()
    workbook.save(output)
    workbook.close()
    return output.getvalue()
