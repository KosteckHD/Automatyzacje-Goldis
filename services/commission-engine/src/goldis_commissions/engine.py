"""Compatibility engine ported from the private v7 prototype."""
from __future__ import annotations
import argparse, collections, datetime as dt, hashlib, json, re, unicodedata, warnings
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
import openpyxl
from .importers.source_inspection import inspect_source_file, parse_crm_date
from .rule_metadata import validate_rule_metadata
from .display_text import display_reason

ROOT = Path(__file__).resolve().parent
warnings.filterwarnings('ignore', category=UserWarning, module='openpyxl')

def clean(value):
    if value is None: return ''
    if isinstance(value, float) and value.is_integer(): return str(int(value))
    return str(value).strip()

def norm(value):
    text = unicodedata.normalize('NFKD', clean(value).replace('ł','l').replace('Ł','L'))
    return ' '.join(''.join(c for c in text if not unicodedata.combining(c)).upper().split())

def number(value):
    return re.sub(r'\s+', '', clean(value)).upper()

def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()

def load_book(path, percentage_columns=None):
    percentage_columns = set(percentage_columns or ())
    book = openpyxl.load_workbook(path, read_only=True, data_only=True, keep_vba=False)
    formula_book = openpyxl.load_workbook(path, read_only=True, data_only=False, keep_vba=False)
    result = {}
    total_rows = 0
    total_cells = 0
    for sheet in book:
        if len(result) >= 40:
            book.close()
            formula_book.close()
            raise ValueError('WORKBOOK_LIMITS_EXCEEDED: zbyt wiele arkuszy.')
        sheet.reset_dimensions()  # Raporty Warty deklarują błędny wymiar A1.
        formula_sheet = formula_book[sheet.title]
        formula_sheet.reset_dimensions()
        rows = []
        value_rows = sheet.iter_rows(values_only=True)
        formula_rows = formula_sheet.iter_rows()
        for row, formula_row in zip(value_rows, formula_rows):
            total_rows += 1
            total_cells += len(row)
            if total_rows > 250_000 or total_cells > 1_500_000:
                book.close()
                formula_book.close()
                raise ValueError('WORKBOOK_LIMITS_EXCEEDED: przekroczono limit wierszy lub komórek.')
            converted = []
            for column_index, (value, cell) in enumerate(zip(row, formula_row), 1):
                if isinstance(cell.value, str) and cell.value.startswith('='):
                    value = None
                elif column_index in percentage_columns and isinstance(value, (int, float)) and not isinstance(value, bool) and '%' in (cell.number_format or ''):
                    value = value * 100
                converted.append(value)
            rows.append(tuple(converted))
        result[sheet.title] = rows
    book.close()
    formula_book.close()
    return result

def reject_critical_formulas(path, columns):
    """Do not trust cached formula results because no spreadsheet engine recalculates them."""
    book = openpyxl.load_workbook(path, read_only=True, data_only=False, keep_vba=False)
    try:
        row_count = 0
        for sheet in book:
            sheet.reset_dimensions()
            for row_index, row in enumerate(sheet.iter_rows(), 1):
                row_count += 1
                if row_count > 250_000:
                    raise ValueError('WORKBOOK_LIMITS_EXCEEDED: przekroczono limit wierszy.')
                for column_index, cell in enumerate(row, 1):
                    if column_index in columns and isinstance(cell.value, str) and cell.value.startswith('='):
                        coordinate = getattr(cell, 'coordinate', None)
                        if coordinate is None:
                            from openpyxl.utils import get_column_letter
                            coordinate = f'{get_column_letter(column_index)}{row_index}'
                        raise ValueError(f'FORMULA_REQUIRES_VALUE:{sheet.title}!{coordinate}')
    finally:
        book.close()

def brand(value, profile='', policy_number=''):
    v, p = norm(value), norm(profile)
    if v=='DA DIREKT' and re.fullmatch(r'OMPLINS\d+',number(policy_number)):
        return 'OMINIMO'
    if p == 'WIENER': return 'WIENER'
    if p == 'PROAMA': return 'PROAMA'
    if p in ['JUPITER (MTU)', 'YCD']: return 'MTU'
    aliases = [('WARTA ZYCIE','WARTA ŻYCIE'), ('PZU ZYCIE','PZU ŻYCIE'),
        ('UNIQA ZYCIE','UNIQA ŻYCIE'),('COMPENSA ZYCIE','COMPENSA ŻYCIE'),('ALLIANZ ZYCIE','ALLIANZ ŻYCIE'),
        ('UNIQA','UNIQA'), ('ALLIANZ','ALLIANZ'), ('AGRO','AGRO'),
        ('COMPENSA','COMPENSA'), ('ERGO HESTIA','ERGO HESTIA'),
        ('EUROINS','EUROINS'), ('GENERALI','GENERALI'), ('INTERRISK','INTERRISK'),
        ('LINK4','LINK4'), ('MTU','MTU'), ('OMINIMO','OMINIMO'), ('PROAMA','PROAMA'),
        ('PZU','PZU'), ('TUW TUW','TUW TUW'), ('TUZ','TUZ'), ('WARTA','WARTA'), ('WIENER','WIENER')]
    for needle, result in aliases:
        if needle in v: return result
    return v

def agent(value):
    v = norm(value)
    if 'CYBULSKA' in v and 'ALEKSANDRA' in v: return 'Ola'
    if 'BACZKOWSKI' in v and 'MACIEJ' in v: return 'Maciek'
    return clean(value) or 'Nieustalony'

def rate_decimal(value):
    if value is None or clean(value) == '': return None
    try: return Decimal(clean(value).replace(',', '.').replace('%',''))
    except Exception: return None

def pzu_marker_conflict(row):
    """Return a reason when the same PZU line declares incompatible sale/package states."""
    sale = norm(row.get('group', '') + ' ' + row.get('type', ''))
    new_business = 'NOWY BIZNES' in sale
    renewal = 'WZNOW' in sale
    if new_business and renewal:
        return 'Sprzeczny rodzaj sprzedaży PZU: nowa i wznowienie aktywne w jednej pozycji.'
    no_package = bool(re.search(r'\bBEZ\s+PAKIET(?:U)?\b', sale))
    positive_sale = re.sub(r'\bBEZ\s+PAKIET(?:U)?\b', '', sale)
    package = bool(re.search(r'\bPAKIET\b', positive_sale))
    if no_package and package:
        return 'Sprzeczne oznaczenia PZU: pakiet i brak pakietu występują w jednej pozycji.'
    return ''

def warta_period(value):
    """Read only an explicit Warta settlement date/period; never infer it from CRM."""
    raw = clean(value)
    if not raw:
        return '', 'UNKNOWN_PERIOD'
    if isinstance(value, (dt.datetime, dt.date)):
        return value.strftime('%Y-%m'), 'KNOWN_PERIOD'
    match = re.fullmatch(r'(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?', raw)
    if match:
        year, month = int(match[1]), int(match[2])
        if 1 <= month <= 12:
            return f'{year:04d}-{month:02d}', 'KNOWN_PERIOD'
    match = re.fullmatch(r'(\d{1,2})[./-](\d{4})', raw)
    if match:
        month, year = int(match[1]), int(match[2])
        if 1 <= month <= 12:
            return f'{year:04d}-{month:02d}', 'KNOWN_PERIOD'
    try:
        parsed = parse_crm_date(value)
        if parsed: return parsed.strftime('%Y-%m'), 'KNOWN_PERIOD'
    except (TypeError, ValueError):
        pass
    return '', 'UNKNOWN_PERIOD'

def warta_report_period(preamble):
    """Return the range explicitly printed on the report's period line."""
    ranges = set()
    for row in preamble:
        if not row or norm(row[0]).rstrip(':') not in {'OKRES ROZLICZENIOWY', 'OKRES ROZLICZENIA'}:
            continue
        for value in row[1:]:
            dates = re.split(r'\s+[-–—]\s+', clean(value), maxsplit=1)
            if len(dates) != 2:
                continue
            start, end = (parse_crm_date(date) for date in dates)
            if start and end and start <= end:
                ranges.add(f'{start.isoformat()} – {end.isoformat()}')
    return next(iter(ranges)) if len(ranges) == 1 else ''

def classify_warta_position(row):
    status = row.get('warta_commission_status')
    selected = rate_decimal(row.get('warta_selected_commission'))
    row['warta_counted'] = False
    row['warta_position_type'] = 'UNRESOLVED'
    row['warta_unresolved_reason'] = ''
    if status not in {'WYBRANA', 'ZERO'} or selected is None:
        row['warta_unresolved_reason'] = {
            'DWIE_KWOTY': 'Dwie niezerowe kwoty w jednej pozycji.',
            'NIEPRAWIDLOWA_KWOTA': 'Kwota prowizji jest nieprawidłowa.',
            'BRAK_KOLUMN': 'Nie rozpoznano obu kolumn prowizji.',
        }.get(status, 'Brak jednoznacznej kwoty prowizji.')
        return
    correction_marker = norm(row.get('warta_adjustment_marker', ''))
    confirmed_adjustment = any(marker in correction_marker for marker in ('KOREKTA', 'ZWROT', 'KORYGUJ'))
    if selected < 0 and not confirmed_adjustment:
        row['warta_unresolved_reason'] = 'Ujemna kwota bez jawnego oznaczenia korekty lub zwrotu w źródle.'
        return
    if status == 'ZERO':
        row['warta_counted'] = True
        row['warta_position_type'] = 'ZERO'
        return
    if rate_decimal(row.get('warta_invoiced')) not in (None, Decimal('0')):
        row['warta_position_type'] = 'INVOICED'
    else:
        row['warta_position_type'] = 'PENDING'
    if selected < 0:
        row['warta_position_type'] = 'CORRECTION_' + row['warta_position_type']
    row['warta_counted'] = True

def warta_commission(invoiced, pending):
    """Choose the sole non-zero amount; keep conflicting or invalid values unresolved."""
    values = []
    for value in (invoiced, pending):
        if value is None or clean(value) == '':
            values.append(None)
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float, Decimal)):
            return None, 'NIEPRAWIDLOWA_KWOTA'
        number_value = rate_decimal(value)
        if number_value is None or not number_value.is_finite() or number_value.as_tuple().exponent < -2:
            return None, 'NIEPRAWIDLOWA_KWOTA'
        values.append(number_value)
    nonzero = [v for v in values if v is not None and v != 0]
    if len(nonzero) > 1: return None, 'DWIE_KWOTY'
    if nonzero: return float(nonzero[0]), 'WYBRANA'
    if any(v is not None for v in values): return 0.0, 'ZERO'
    return None, 'BRAK_DANYCH'

def rate_status(actual, expected, tolerance=Decimal('0.000001')):
    a, e = rate_decimal(actual), rate_decimal(expected)
    if a is None or e is None or not a.is_finite() or not e.is_finite(): return 'BRAK_DANYCH'
    return 'ZGODNA' if abs(a-e) <= tolerance else 'BLEDNY_PROCENT'


ASF_EXAMPLE_ORIGIN = 'asf_peer_examples'
ALLIANZ_PACKAGE_RATE_GAP = 'Tabela zawiera OC+AC (15%), ale raport rozbija składkę na ryzyka; trzeba potwierdzić podstawę stawki pakietowej.'
ASF_OBSERVABLE_GAPS = (
    'Brak jednoznacznego mapowania produktu/ryzyka',
    'Brak jednoznacznej pozycji w tabeli Allianz',
    'Brak stawki w słowniku klienta',
    'Klient nie podał zdefiniowanej stawki',
    'Klient nie rozpoznał kodu',
    'Nieustalony próg inkasa MTU lub kod ryzyka',
    'Mapowanie kodu MTU na assistance/szyby',
    'Profil YCD i kod grupy MTU24.PL',
    ALLIANZ_PACKAGE_RATE_GAP,
)


def asf_rate_scope(row, policy_rows):
    """Keep comparable ASF observations within one exact business scope."""
    if row['source_type'] != 'ASF' or row['agent'] not in ('Ola', 'Maciek'):
        return None
    income = rate_decimal(row.get('inkaso'))
    if income is None or not income.is_finite() or income <= 0 or not norm(row.get('risk_code')):
        return None
    if 'KOREKT' in norm(row.get('note')) or 'ZWROT' in norm(row.get('type')):
        return None
    fields = ('insurer', 'agent', 'profile', 'group', 'type')
    context = tuple(norm(row.get(field)) for field in fields)
    code = norm(row['risk_code'])
    bundle = ()
    if row['insurer'] == 'ALLIANZ' and code in {'100', '112'}:
        bundle = tuple(sorted({norm(peer['risk_code']) for peer in policy_rows
            if peer['source_type'] == 'ASF' and tuple(norm(peer.get(field)) for field in fields) == context}))
    return context, code, norm(row.get('risk_name')), bundle


def asf_example_reference(row):
    return row['file_sha256'], row['sheet'], row['row']


def collect_asf_examples(crm_matches, duplicate_candidates):
    """Index observed rates by risk and distinct, unambiguously matched CRM policy."""
    examples = collections.defaultdict(lambda: collections.defaultdict(dict))
    for policy_id, (status, rows, _) in crm_matches.items():
        if status not in ('DOKLADNE', 'FORMAT_PRZYJETY'):
            continue
        for row in rows:
            if row['id'] in duplicate_candidates:
                continue
            scope = asf_rate_scope(row, rows)
            observed = rate_decimal(row.get('rate'))
            if scope and observed is not None and observed.is_finite() and 0 <= observed <= 100:
                observed = observed.normalize()
                previous = examples[scope][policy_id].get(observed)
                if previous is None or asf_example_reference(row) < asf_example_reference(previous):
                    examples[scope][policy_id][observed] = row
    return examples


def suggest_asf_rate(examples, row, policy_id, reason, policy_rows=()):
    if not reason.startswith(ASF_OBSERVABLE_GAPS):
        return None
    scope = asf_rate_scope(row, policy_rows)
    if reason == ALLIANZ_PACKAGE_RATE_GAP and (not scope or not {'100', '112'}.issubset(scope[-1])):
        return None
    peers = [rates for other_policy, rates in examples.get(scope, {}).items() if other_policy != policy_id]
    if len(peers) < 2:
        return None
    rates = {rate for policy_rates in peers for rate in policy_rates}
    if len(rates) != 1:
        return None
    observed = next(iter(rates))
    if observed == 0:
        return None
    representative = min((rates[observed] for rates in peers), key=asf_example_reference)
    example = {
        'rate': float(observed),
        'label': f"Wzorzec ASF ({len(peers)} innych polis)",
        'source': representative['file'],
        'sheet': representative['sheet'],
        'cell': str(representative['row']),
        'origin': ASF_EXAMPLE_ORIGIN,
        'insurer': row['insurer'],
        'risk': row.get('risk_name') or row['risk_code'],
        'risk_code': row['risk_code'],
        'profile': row['profile'],
        'variant': row['type'],
        'ofwca': row['agent'],
        'validity_status': 'UNKNOWN',
        'confidence': 'TRIAL',
    }
    reference = (scope, str(observed), asf_example_reference(representative), len(peers))
    fingerprint = hashlib.sha256(repr(reference).encode('utf-8')).hexdigest()[:24]
    return f'ASF_EXAMPLE_{fingerprint}', example

def normalized_number(insurer, policy):
    n = number(policy)
    if insurer=='ALLIANZ':
        return n.rsplit('-',1)[-1] if '-' in n else n
    patterns = {'PZU':r'^(\d{10})-\d+$', 'COMPENSA':r'^\d{5}-(\d+)$',
        'EUROINS':r'^(\d{12})/\d+$', 'UNIQA':r'^20\d{2}-(\d+)$',
        'AGRO':r'^\d+N(\d+)$','OMINIMO':r'^OMPLINS(\d+)$',
        'TUW TUW':r'^(?:11|14|33)(\d{8})$', 'WARTA':r'^(\d{12})W\d+$'}
    m = re.match(patterns.get(insurer, r'(?!)'), n)
    return m.group(1) if m else n

def alternative_keys(insurer, policy):
    keys={number(policy),normalized_number(insurer,policy)}
    # Dawna hipoteza bez myślnika pozostaje wyłącznie kandydatem do wyjaśnienia.
    if insurer=='ALLIANZ' and re.fullmatch(r'260\d{8}',number(policy)):
        keys.add(number(policy)[3:])
    return keys

WARTA_VERIFIED_ALIAS = 'Warta: zgodny pełny numer bazowy i nazwa ubezpieczającego.'
ASF_VERIFIED_ALIASES = {
    'ALLIANZ': 'Allianz: zgodny numer po pominięciu prefiksu 260 i zgodna data umowy ASF.',
    'EUROINS': 'EUROINS: zgodny numer bazowy, jeden wariant sufiksu i zgodna data umowy ASF.',
    'TUW TUW': 'TUW TUW: zgodny numer bazowy, prefiks zgodny z kodem ryzyka i zgodna data umowy ASF.',
}
TUW_RISK_PREFIX = r'(33|14|11|46|F1|H2)([0-9]{8})'


def asf_alias_core(insurer, value):
    if insurer == 'ALLIANZ':
        match = re.fullmatch(r'260([0-9]{8})', value)
        return match[1] if match else normalized_number(insurer, value)
    if insurer == 'TUW TUW':
        match = re.fullmatch(TUW_RISK_PREFIX, value)
        return match[2] if match else value
    return normalized_number(insurer, value)


def verified_asf_aliases(crm, records):
    """Confirm insurer-specific formats against the whole CRM and report contract dates."""
    policies_by_core = collections.defaultdict(list)
    reports_by_core = collections.defaultdict(list)
    for policy in crm:
        insurer = policy['insurer']
        if insurer in ASF_VERIFIED_ALIASES:
            policies_by_core[insurer, asf_alias_core(insurer, number(policy['number']))].append(policy)
    for row in records:
        insurer = row['insurer']
        if row['source_type'] == 'ASF' and insurer in ASF_VERIFIED_ALIASES:
            reports_by_core[insurer, asf_alias_core(insurer, number(row['number']))].append(row)

    verified = {}
    for (insurer, core), policies in policies_by_core.items():
        if len(policies) != 1 or policies[0].get('crm_conflict'):
            continue
        policy = policies[0]
        crm_number = number(policy['number'])
        candidates = reports_by_core[insurer, core]
        variants = {number(row['number']) for row in candidates} - {crm_number}
        issued = parse_crm_date(policy.get('issued'))
        if not variants or issued is None or any(parse_crm_date(row.get('contract_date')) != issued for row in candidates):
            continue
        if insurer == 'ALLIANZ':
            valid = crm_number == '260' + core and bool(re.fullmatch(r'[0-9]{8}', core)) and variants == {core}
        elif insurer == 'EUROINS':
            valid = crm_number == core and bool(re.fullmatch(r'[0-9]{12}', core)) and len(variants) == 1
        else:
            valid = crm_number == core and bool(re.fullmatch(r'[0-9]{8}', core)) and all(
                number(row['number']) == core
                or number(row['risk_code']) + core == number(row['number'])
                for row in candidates
            )
        if valid:
            verified[insurer, crm_number] = candidates
    return verified

def warta_customer_key(value):
    if not isinstance(value, str):
        return ()
    normalized = norm(value)
    if normalized in {'BRAK', 'NIEZNANY', 'NIEUSTALONY', 'KLIENT INDYWIDUALNY', 'N/D'}:
        return ()
    if not any(character.isalpha() for character in normalized):
        return ()
    return tuple(sorted(re.findall(r'[^\W_]+', normalized)))

def verified_warta_aliases(crm, records):
    """Confirm a bare CRM number against one suffixed number in direct Warta reports."""
    policies_by_base = collections.defaultdict(list)
    reports_by_base = collections.defaultdict(list)
    for policy in crm:
        if policy['insurer'] == 'WARTA':
            policies_by_base[normalized_number('WARTA', policy['number'])].append(policy)
    for row in records:
        if row['insurer'] == 'WARTA':
            reports_by_base[normalized_number('WARTA', row['number'])].append(row)

    verified = {}
    for base, policies in policies_by_base.items():
        if len(policies) != 1 or not re.fullmatch(r'\d{12}', base):
            continue
        policy = policies[0]
        customer = policy.get('warta_customer_key')
        if policy.get('crm_conflict') or not customer or number(policy['number']) != base:
            continue
        candidates = reports_by_base.get(base, [])
        numbers = {number(row['number']) for row in candidates}
        if len(numbers) != 1 or not re.fullmatch(base + r'W\d{2}', next(iter(numbers))):
            continue
        if all(row['source_type'] == 'WARTA' and row.get('warta_customer_key') == customer for row in candidates):
            verified[base] = candidates
    return verified

def classify_match(policy, exact, alternatives, by_number, confirmed_formats):
    key = (policy['insurer'], number(policy['number']))
    exact_rows=exact.get(key,[])
    if exact_rows and key[0] not in confirmed_formats: return 'DOKLADNE', exact_rows, ''
    candidates = {}
    for alt in alternative_keys(*key):
        for row in alternatives.get((key[0], alt), []): candidates[row['id']] = row
    if candidates:
        if key[0] in confirmed_formats:
            # Kilka różnych numerów po normalizacji może oznaczać kilka odnowień.
            raw = {number(r['number']) for r in candidates.values()}
            core=normalized_number(*key)
            # Pełny numer i jego skrót łączymy; kilku różnych sufiksów odnowienia nie.
            if len(raw-{core})<=1 and all(normalized_number(key[0],r['number'])==core for r in candidates.values()):
                if exact_rows and len(exact_rows)==len(candidates):return 'DOKLADNE',exact_rows,''
                return 'FORMAT_PRZYJETY', list(candidates.values()), 'Dopasowanie według przyjętej roboczo reguły formatu numeru.'
        return 'DO_POTWIERDZENIA', list(candidates.values()), 'Podobny numer; różnica formatu nie została potwierdzona lub pasuje kilka numerów.'
    other = by_number.get(key[1], [])
    if other:
        return 'DO_POTWIERDZENIA', other, 'Ten sam numer, ale różne oznaczenia towarzystwa lub marki.'
    return 'BRAK', [], 'Nie znaleziono numeru ani zdefiniowanego wariantu w dostarczonych raportach.'

def report_duplicate_candidates(records):
    """Flag cross-file row copies without discarding them as proven duplicates."""
    groups = collections.defaultdict(list)
    for row in records:
        material = (
            row.get('source_type'), row.get('insurer'), number(row.get('number', '')),
            norm(row.get('profile')), norm(row.get('agent')), norm(row.get('risk_code')), norm(row.get('risk_name')), norm(row.get('group')),
            norm(row.get('type')), clean(row.get('contract_date'))[:10], clean(row.get('rate')),
            clean(row.get('commission')), clean(row.get('inkaso')), norm(row.get('note')),
            clean(row.get('warta_invoiced')), clean(row.get('warta_pending')),
            # A reporting window can contain repeated transactions carried over from an earlier window.
            clean(row.get('warta_commission_status')),
            clean(row.get('warta_period')) if row.get('warta_settlement_date') else '',
            clean(row.get('warta_settlement_date')), norm(row.get('warta_adjustment_marker')),
        )
        groups[material].append(row)
    candidates = {}
    for material, rows in groups.items():
        if len({row.get('file') for row in rows}) < 2:
            continue
        group_id = hashlib.sha256(json.dumps(material, ensure_ascii=False).encode('utf-8')).hexdigest()[:16]
        for row in rows:
            candidates[row['id']] = group_id
    return candidates

def classify_warta_identities(records):
    """Collapse only identical rows with a source transaction ID; flag changed states."""
    groups=collections.defaultdict(list)
    retained=[]
    for row in records:
        if row.get('source_type')!='WARTA':
            retained.append(row);continue
        transaction_id=number(row.get('warta_transaction_id'))
        row['warta_transaction_id']=transaction_id
        row['warta_identity_status']='NO_ID' if not transaction_id else 'IDENTIFIED'
        row['warta_duplicate_refs']=[]
        if transaction_id:groups[transaction_id].append(row)
        else:retained.append(row)
    removed=set()
    for transaction_id,rows in groups.items():
        rows.sort(key=lambda row:(row.get('file',''),row.get('sheet',''),row.get('row') or 0,row.get('id','')))
        if len(rows)==1:
            retained.extend(rows);continue
        def signature(row):
            return (number(row.get('number')),norm(row.get('agent')),clean(row.get('warta_invoiced')),
                    clean(row.get('warta_pending')),row.get('warta_commission_status'),row.get('warta_period'),
                    row.get('warta_period_status'),clean(row.get('warta_settlement_date')),
                    norm(row.get('warta_adjustment_marker')),row.get('warta_customer_key'))
        if len({signature(row) for row in rows})==1:
            canonical=rows[0]
            canonical['warta_identity_status']='DUPLICATE_COLLAPSED'
            canonical['warta_duplicate_refs']=[{'file':r.get('file',''),'sheet':r.get('sheet',''),'row':r.get('row')} for r in rows[1:]]
            retained.append(canonical)
            removed.update(row['id'] for row in rows[1:])
        else:
            for row in rows:
                row['warta_identity_status']='IDENTIFIER_CONFLICT'
                row['warta_identity_reason']=f'Identyfikator pozycji {transaction_id} występuje z różnymi kwotami, OFWCA lub statusem.'
                retained.append(row)
    return retained,removed

def mark_possible_warta_transitions(records):
    """Keep matching amounts in different states outside confirmed totals."""
    groups = collections.defaultdict(list)
    for row in records:
        if row.get('source_type') != 'WARTA' or row.get('warta_position_type') not in {'INVOICED', 'PENDING'}:
            continue
        amount = rate_decimal(row.get('warta_selected_commission'))
        if amount is None:
            continue
        key = (normalized_number('WARTA', row.get('number')), norm(row.get('agent')), amount)
        groups[key].append(row)
    for rows in groups.values():
        related = collections.defaultdict(list)
        for index, left in enumerate(rows):
            for right in rows[index + 1:]:
                if left['warta_position_type'] == right['warta_position_type'] or left.get('file') == right.get('file'):
                    continue
                left_id, right_id = left.get('warta_transaction_id'), right.get('warta_transaction_id')
                if left_id and right_id and left_id != right_id:
                    continue
                related[left['id']].append(right)
                related[right['id']].append(left)
        for row in rows:
            if row['id'] not in related:
                continue
            row['warta_counted'] = False
            row['warta_position_type'] = 'UNRESOLVED'
            row['warta_unresolved_reason'] = ('Możliwa zmiana statusu tej samej prowizji między raportami. '
                'Zgodne polisa, OFWCA i kwota wymagają potwierdzenia tożsamości rozliczenia.')
            row['warta_identity_status'] = 'POSSIBLE_STATUS_TRANSITION'
            row['warta_duplicate_refs'] = [{'file': other.get('file', ''), 'sheet': other.get('sheet', ''),
                'row': other.get('row')} for other in related[row['id']]]

def guarded_policy_matches(policies, exact, alternatives, by_number, confirmed_formats, warta_aliases=None, asf_aliases=None):
    """Prevent one report row from being treated as a certain match for multiple CRM policies."""
    preliminary = {}
    owners = collections.defaultdict(set)
    for policy in policies:
        status, matches, why = classify_match(policy, exact, alternatives, by_number, confirmed_formats)
        if warta_aliases and policy['insurer'] == 'WARTA' and status == 'DO_POTWIERDZENIA':
            verified = warta_aliases.get(number(policy['number']))
            if verified:
                status, matches, why = 'FORMAT_PRZYJETY', verified, WARTA_VERIFIED_ALIAS
        if asf_aliases:
            verified = asf_aliases.get((policy['insurer'], number(policy['number'])))
            if verified:
                status, matches, why = 'FORMAT_PRZYJETY', verified, ASF_VERIFIED_ALIASES[policy['insurer']]
        preliminary[policy['id']] = (status, matches, why)
        if not policy.get('crm_conflict') and status in ['DOKLADNE', 'FORMAT_PRZYJETY']:
            for row in matches:
                owners[row['id']].add(policy['id'])
    one_to_many = {row_id for row_id, policy_ids in owners.items() if len(policy_ids) > 1}
    guarded = {}
    for policy in policies:
        status, matches, why = preliminary[policy['id']]
        if policy.get('crm_conflict'):
            status = 'DO_POTWIERDZENIA'
            why = 'W CRM znaleziono sprzeczne dane dla powtórzonego numeru polisy; dopasuj ją ręcznie.'
        elif any(row['id'] in one_to_many for row in matches):
            status = 'DO_POTWIERDZENIA'
            why = 'Ta sama pozycja raportu pasuje do kilku polis CRM; dopasowanie wymaga ręcznej weryfikacji.'
            matches = list({row['id']: row for row in matches}.values())
        guarded[policy['id']] = (status, matches, why)
    return guarded

def reverse_audit(crm, records, confirmed, begin, end, verified_report_ids=()):
    """Compare every report against ALL supplied CRM dates, keeping date scope explicit."""
    exact=collections.defaultdict(list);alts=collections.defaultdict(list);bynum=collections.defaultdict(list)
    for p in crm:
        exact[p['insurer'],number(p['number'])].append(p);bynum[number(p['number'])].append(p)
        for n in alternative_keys(p['insurer'],p['number']):alts[p['insurer'],n].append(p)
    groups={};counts=collections.Counter()
    for r in records:
        if r['id'] in verified_report_ids:
            counts['FORMAT_PRZYJETY'] += 1
            continue
        state,matches,why=classify_match(r,exact,alts,bynum,confirmed)
        counts[state]+=1
        if state in ['DOKLADNE','FORMAT_PRZYJETY']:continue
        key=(r['insurer'],r['source_type'],normalized_number(r['insurer'],r['number']),state)
        g=groups.setdefault(key,{'insurer':r['insurer'],'source_type':r['source_type'],
            'number':key[2],'kind':'BRAK_W_CRM' if state=='BRAK' else 'NIEPEWNY_CRM',
            'numbers':set(),'agents':set(),'dates':set(),'refs':[],'crm_candidates':set(),'rows':0})
        g['numbers'].add(r['number']);g['agents'].add(r['agent']);g['rows']+=1
        if r['contract_date']:g['dates'].add(r['contract_date'])
        g['refs'].append({'file':r['file'],'sheet':r['sheet'],'row':r['row']})
        g['crm_candidates'].update(p['number'] for p in matches)
    output=[]
    for g in groups.values():
        for field in ['numbers','agents','dates','crm_candidates']:g[field]=sorted(g[field])
        in_period=[v for v in g['dates'] if begin.isoformat()<=v<=end.isoformat()]
        g['date_scope']='Data umowy ASF w okresie' if in_period else 'Data umowy ASF poza okresem' if g['dates'] else 'Brak daty wystawienia / umowy'
        g['direction']='Brak w CRM' if g['kind']=='BRAK_W_CRM' else 'Niepewne dopasowanie do CRM'
        output.append(g)
    return {'crm_policies_all_dates':len(crm),'report_record_status_counts':dict(counts),
        'rows':sorted(output,key=lambda g:(g['insurer'],g['kind'],g['source_type'],g['number'])),
        'note':f'Sprawdzono cały dostarczony CRM, również poza okresem {begin.isoformat()}–{end.isoformat()}. Data umowy ASF nie jest datą wystawienia CRM; Warta nie podaje daty wystawienia. Grupy: TU, źródło i numer po normalizacji.'}

def create_preset(base):
    source = base/'TABELA PROWIZJI'/'PROPOZYCJA PROWIZJI.xlsx'
    book = openpyxl.load_workbook(source, read_only=True, data_only=True)
    rules = {}
    def add(key, sheet, cell, label):
        c = book[sheet][cell]; raw = c.value
        if isinstance(raw, (int,float)):
            val = Decimal(str(raw)) * (100 if '%' in c.number_format else 1)
        else:
            m = re.search(r'(\d+(?:[,.]\d+)?)\s*%', clean(raw))
            if not m: raise ValueError(f'Brak procentu: {sheet}!{cell}')
            val = Decimal(m.group(1).replace(',','.'))
        rules[key] = {'rate':float(val), 'label':label, 'source':str(source), 'sheet':sheet,
            'cell':cell, 'source_value':clean(raw), 'owner':'Ola' if sheet.endswith('OLA') else 'Ogólna'}
    specs = {
      'PZU; PZU ŻYCIE': [('PZU_OC_NEW','B3','OC nowe'),('PZU_OC_RENEW','C3','OC wznowienie'),('PZU_AC_NEW','B4','AC nowe'),('PZU_AC_RENEW','C4','AC wznowienie'),('PZU_HOME_NEW','B6','HOME nowe'),('PZU_HOME_RENEW','C6','HOME wznowienie'),('PZU_SME_NEW','B7','Doradca nowe'),('PZU_SME_RENEW','C7','Doradca wznowienie')],
      'GENERALI, GENERALI ŻYCIE':[('GEN_OC','B3','OC Solo'),('GEN_NNW_MO','B4','NNW komunikacyjne'),('GEN_ASS','B5','Assistance'),('GEN_AC','B6','AC'),('GEN_HOME','B8','HOME'),('GEN_TRAVEL','B9','Travel'),('GEN_NNW_GROUP','B10','NNW grupowe'),('GEN_NNW_IND','B11','NNW indywidualne')],
      'WARTA, WARTA ŻYCIE':[('W_OC','B3','OC'),('W_OC_ZP1','B4','OC ZP1'),('W_AC','B5','AC'),('W_SME','B6','SME'),('W_HOME','B7','DOM'),('W_HOME_PLUS','B8','DOM KOMFORT'),('W_FARM','B9','Rolne'),('W_TRAVEL','B10','Travel')],
      'WARTA OLA':[('OLA_W_OC','A5','OC indywidualne'),('OLA_W_OC_ZP1','A6','OC ZP1'),('OLA_W_AC','A4','AC'),('OLA_W_ASS','A7','Assistance'),('OLA_W_NNW','A8','NNW komunikacyjne'),('OLA_W_HOME','A32','DOM'),('OLA_W_HOME_PLUS','A33','DOM KOMFORT')],
      'UNIQA, UNIQA ŻYCIE':[('U_OC','B3','OC panel'),('U_AC','B4','AC panel'),('U_RIDERS','B5','Riders panel'),('U_SCHOOL','B7','NNW szkolne'),('U_HOME','B8','Mieszkania domy MSP'),('U_FARM_TRAVEL','B9','Rolne turystyczne')],
      'UNIQA OLA':[('OLA_U_OC','A4','OC panel'),('OLA_U_AC','A5','AC panel'),('OLA_U_RIDERS','A6','Riders panel'),('OLA_U_HOME','A21','Dom'),('OLA_U_SCHOOL','A29','Szkolne')],
      'ERGO HESTIA-iPegaz,iHestia':[('H_OC','B3','OC'),('H_AC_RIDERS','B4','AC i ridersy'),('H_TRAVEL','B5','Podróż'),('H_HOME','B6','Majątek'),('H_SME','B7','SME')],
      'ALLIANZ; ALLIANZ ŻYCIE':[('A_OC','B3','OC'),('A_OC_RIDERS','B4','OC+riders'),('A_AC','B5','AC'),('A_PACKAGE','B6','OC+AC'),('A_NNW','B7','NNW'),('A_HOME','B8','HOME'),('A_SME','B9','SME')],
      'COMPENSA; COMPENSA ŻYCIE':[('C_SME','B3','Firmowe'),('C_OC','B4','OC indywidualne'),('C_AC','B5','AC indywidualne'),('C_RIDERS','B6','NNW ASS komunikacyjne'),('C_HOME','B7','Dom'),('C_NNW','B8','NNW'),('C_TRAVEL','B9','Voyage')],
      'WIENER':[('WI_OC','B3','OC'),('WI_AC','B4','AC'),('WI_RIDERS','B5','Riders'),('WI_SME','B6','GoBiznes'),('WI_HOME','B7','Mieszkania')],
      'INTERRISK':[('I_OC','B3','OC'),('I_AC','B4','AC')],
      'LINK4':[('L_OC','B3','OC'),('L_RIDERS','B5','OC+riders'),('L_PACKAGE','B6','OC+AC'),('L_HOME','B7','Majątek')],
      'EUROINS':[('E_MOTOR','B3','Komunikacja')],
      'TUW TUW':[('TW_OC','B3','OC'),('TW_AC','B4','AC'),('TW_NNW','B5','NNW'),('TW_HOME','B8','Home')],
      'TUZ':[('TZ_OC','B3','OC'),('TZ_AC','B5','AC'),('TZ_RIDERS','B6','Riders'),('TZ_HOME','B7','Dom')],
      'MTU-JUPITER':[('MTU_ASS','B8','Assistance szyby'),('MTU_NNW','B9','NNW'),('MTU_RENEW_OC','G4','OC wznowienie')],
      'PROAMA':[('PR_OC_LOW','B4','OC niski próg'),('PR_OC_HIGH','C4','OC wysoki próg')],
    }
    for sheet, entries in specs.items():
        for key, cell, label in entries: add(key,sheet,cell,label)
    book.close()
    return {'version':'v1','description':'Eksperymentalne reguły odczytane z aktualnych tabel. Bez ustalonej historii stawek.',
        'source_sha256':digest(source),'created_at':dt.datetime.now(dt.timezone.utc).isoformat(),
        'confirmed_formats':[], 'rules':rules}

def select_rule(row, policy, policy_rows):
    """Wybór bez używania otrzymanego procentu jako wskazówki dla stawki oczekiwanej."""
    tu = row['insurer']; code = norm(row['risk_code']); risk = norm(row['risk_name'])
    profile = norm(row['profile']); group = norm(row['group']); typ = norm(row['type'])
    ola = row['agent'] == 'Ola'
    if row['source_type'] == 'WARTA': return None, 'Warta bez procentu i rozbicia na ryzyka.'
    if row['agent'] not in ['Ola','Maciek']: return None, 'Agent spoza ustalonej pary; brak przypisanej tabeli.'
    if rate_decimal(row['inkaso']) is not None and rate_decimal(row['inkaso']) <= 0: return None, 'Zwrot/korekta lub zerowe inkaso: osobna interpretacja rozliczenia.'
    if 'KOREKT' in norm(row['note']) or 'ZWROT' in typ: return None, 'Korekta lub zwrot: do osobnego wyjaśnienia.'
    motor='KOMUNIKACYJNE' in norm(policy.get('product_group',''))
    if tu=='AGRO':
        if not motor:return None,'Kod AGRO wymaga potwierdzenia komunikacyjnego rodzaju polisy w CRM.'
        if code=='BP5/OC':return 'AG_OC',''
        if code=='BP5/NNW':return 'AG_NNW',''
        if code in ['BP5/ZK','BP5/BEZPIECZNA_SZYBA']:return 'AG_RIDERS',''
        if code in ['BP5/ASSTUW','BP5/ASSST']:return 'AG_ASS',''
        return None,'Brak osobnej stawki dla tego kodu AGRO, np. utraty zniżek; nie rozciągamy stawki riders.'
    if tu == 'GENERALI':
        return {'OC':'GEN_OC','AC':'GEN_AC','NNW_MO':'GEN_NNW_MO','ASS':'GEN_ASS','HOME':'GEN_HOME','TRAVEL':'GEN_TRAVEL','NNW_GRUP':'GEN_NNW_GROUP','NNW_IND':'GEN_NNW_IND'}.get(code), 'Brak reguły dla kodu Generali.'
    if tu == 'EUROINS':
        return ('E_MOTOR','') if code in ['MTPL','PERSONAL ACCIDENT','ASSISTANCE'] else (None,'Nieznane ryzyko Euroins.')
    if tu=='OMINIMO':
        if not motor:return None,'OMINIMO: do zastosowania stawek motor potrzebne potwierdzenie komunikacyjnego rodzaju polisy.'
        if risk=='OC' and code in ['MTPL','OC']:return 'OM_OC',''
        if risk=='AC':return 'OM_AC',''
        if risk in ['AC MINI','MINI AC','MINICASCO']:return 'OM_MINI',''
        if risk in ['NNW','ASSISTANCE','SZYBY']:return 'OM_RIDERS',''
        return None,'Nieodwzorowane ryzyko OMINIMO.'
    if tu == 'WARTA':
        if ola:
            explicit={'WARTA TRAVEL':'OLA_W_TRAVEL','WARTA EKSTRABIZNES PLUS':'OLA_W_SME','SMARTBIZNES':'OLA_W_SMART',
                'WARTA TWOJE NNW':'OLA_W_PERSONAL_NNW','HDI TWOJ DOM':'OLA_W_HDI_HOME',
                'WARTA ROLNE':'OLA_W_FARM','HDI ROLNE':'OLA_W_HDI_FARM','WARTA OC SZYBKA WYPLATA':'OLA_W_FAST',
                'HDI AUTOCASCO +':'OLA_W_HDI_AC'}
            if code in explicit:return explicit[code],''
            if motor:
                motor_rules={'ASSISTANCE':'OLA_W_ASS','NNW':'OLA_W_NNW','SZYBY':'OLA_W_GLASSES','OPONY ASSISTANCE':'OLA_W_TYRES','EKSTRA 2000':'OLA_W_EXTRA'}
                if code in motor_rules:return motor_rules[code],''
        oc = code in ['OC INDYWIDUALNE','HDI UBEZP. OC - POSIADACZY POJAZDOW MECH','HDI ZIELONA KARTA']
        key = 'W_OC_ZP1' if oc and group=='ZP1' else 'W_OC' if oc else None
        if code in ['HDI AC POJAZDÓW MECHANICZNYCH','HDI AC POJAZDOW MECHANICZNYCH','AC KOMFORT','AUTOCASCO STANDARD','AUTOCASCO KOMFORT']: key='W_AC'
        if code=='WARTA DOM': key='W_HOME'
        if code=='WARTA DOM KOMFORT': key='W_HOME_PLUS'
        if code=='WARTA TRAVEL': key='W_TRAVEL'
        if ola and key and 'OLA_'+key in ['OLA_W_OC','OLA_W_OC_ZP1','OLA_W_AC','OLA_W_HOME','OLA_W_HOME_PLUS']: key='OLA_'+key
        elif ola: return None,'Nieodwzorowany wyjątek Oli dla tego ryzyka Warty.'
        return key,'Zbiorcza nazwa produktu lub brak ryzyka w tabeli Warty.'
    if tu == 'ERGO HESTIA' and profile=='IHESTIA':
        if risk=='OC': return 'H_OC',''
        if risk in ['AC','NNW','NNW, SZYBY','ASSISTANCE','NNW, ASSISTANCE']: return 'H_AC_RIDERS',''
    if tu == 'MTU':
        if profile=='YCD': return None,'Profil YCD i kod grupy MTU24.PL wymagają ustalenia właściwej tabeli.'
        if profile=='JUPITER (MTU)':
            if code=='A01': return 'MTU_NNW',''
            if code in ['S04','S16']: return None,'Mapowanie kodu MTU na assistance/szyby wymaga potwierdzenia.'
            if code in ['J07','J12'] and 'WZNOWIEN' in typ: return 'MTU_RENEW_OC',''
            return None,'Nieustalony próg inkasa MTU lub kod ryzyka.'
    if tu == 'PROAMA': return None,'Nieustalony sposób liczenia progu inkasa Proamy.'
    if tu == 'UNIQA':
        if profile=='UNIQA (POS)' and ola:
            pos={'MALY PAKIET':'OLA_U_POS_SMALL','DUZY PAKIET':'OLA_U_POS_BIG','KOCAUT':'OLA_U_POS_KOCAUT',
                'AC + ASSISTANCE AUTO PLUS24 (WARIANT BEZPLATNY)':'OLA_U_POS_AC_ASS'}
            if risk in pos:return pos[risk],''
            if code in pos:return pos[code],''
            return None,'POS/flota UNIQA: brak jednoznacznego wariantu w raporcie; nie stosujemy warunków panelu ani Flotiqa.'
        if profile!='UNIQA (PANEL AGENTA)': return None,'Tabela panelu agenta nie rozstrzyga automatycznie stawek profilu POS/flot.'
        explicit_ola={'OC MALA FLOTA FLOTIQA':'OLA_U_FLEET_OC','AC MALA FLOTA FLOTIQA':'OLA_U_FLEET_AC',
            'MSP / TWOJ BIZNES PLUS':'OLA_U_SME','TWOJE MIEJSCE / TWOJ DOM PLUS':'OLA_U_HOME','TURYSTYCZNE':'OLA_U_TRAVEL',
            'ROLNE':'OLA_U_FARM','ROBAUT / ROCAUT':'OLA_U_ROBAUT','ASSISTANCE W PODROZY':'OLA_U_TRAVEL_ASS',
            'OC ZAWODOWE PRZEWOZNIKA':'OLA_U_CARRIER','HEJT W INTERNECIE':'OLA_U_HEJT',
            'NNW GRUPOWE / WYPADEK & PRZEZORNOSC':'OLA_U_GROUP_NNW'}
        if ola and risk in explicit_ola:return explicit_ola[risk],''
        if risk.startswith('UBEZPIECZENIA KOMUNIKACYJNE: OC,'): key='U_OC'
        elif risk.startswith('UBEZPIECZENIA KOMUNIKACYJNE: NNW;'): key='U_RIDERS'
        elif 'AUTOCASCO' in risk or risk in ['AC','UBEZPIECZENIA KOMUNIKACYJNE: AC']: key='U_AC'
        elif risk=='NNW SZKOLNE': key='U_SCHOOL'
        else: return None,'Nieodwzorowana nazwa ryzyka UNIQA.'
        return ('OLA_'+key if ola else key),''
    if tu == 'WIENER':
        if code=='001' and risk=='OC': return 'WI_OC',''
        if code=='005' and risk=='AUTOCASCO': return 'WI_AC',''
        if code in ['004','006','074','219','064','384']: return 'WI_RIDERS',''
        if risk=='PAKIET "CZTERY KATY"': return 'WI_HOME',''
    if tu == 'COMPENSA':
        if risk=='OC': return 'C_OC',''
        if risk=='AC': return 'C_AC',''
        if risk=='NNW, ASSISTANCE POMOC, GAP, OCHRONA PRAWNA': return 'C_RIDERS',''
        if risk=='COMPENSA FIRMA, COMPENSA MOJ BIZNES': return 'C_SME',''
        if risk in ['UBEZPIECZENIE ROLNE','ROLNE']:return 'C_FARM',''
    if tu == 'ALLIANZ':
        has_ac = any(norm(r['risk_name'])=='AC' for r in policy_rows if r['insurer']==tu)
        has_oc = any(norm(r['risk_name'])=='OC' for r in policy_rows if r['insurer']==tu)
        if risk in ['OC','AC'] and has_oc and has_ac: return None,ALLIANZ_PACKAGE_RATE_GAP
        if risk=='MOJA FIRMA':return None,'W tabeli jest SME (28%), ale brak jednoznacznego powiązania produktu Moja Firma z tą kategorią. Poprzednie przypisanie było robocze.'
        return {'OC':'A_OC','AC':'A_AC','NNW':'A_NNW','OC+ RIDERS':'A_OC_RIDERS','OC + RIDERS':'A_OC_RIDERS','BEZPIECZNY DOM, BEZPIECZNY DOM PLUS, MOJ DOM':'A_HOME'}.get(risk),'Brak jednoznacznej pozycji w tabeli Allianz.'
    if tu == 'INTERRISK':
        if risk in ['OC','OC POJAZDOW LADOWYCH OSOBOWYCH']: return 'I_OC',''
        if risk in ['AC','UBEZPIECZENIE CASCO POJAZDOW LADOWYCH OSOBOWYCH']: return 'I_AC',''
        if risk=='AC PAKIET PO KRADZIEZY': return None,'Szczególne ryzyko AC po kradzieży: brak osobnej stawki w tabeli, nie stosujemy ogólnej stawki AC.'
    if tu == 'LINK4':
        if risk=='OC + RIDERS': return 'L_RIDERS',''
        if risk=='OC + AUTOCASCO': return 'L_PACKAGE',''
        if code=='TPL' and 'OBOWIAZKOWEGO UBEZPIECZENIA' in risk: return 'L_OC',''
    if tu == 'TUW TUW': return {'33':'TW_OC','14':'TW_AC','11':'TW_NNW','RG':'TW_HOME'}.get(code),'Nieodwzorowany kod TUW.'
    if tu=='TUZ':
        if motor and risk in ['OC','OC + RIDERS']:return 'TZ_OC',''
        if motor and risk=='AC':return 'TZ_AC',''
        if motor and risk in ['NNW','ASSISTANCE','SZYBY']:return 'TZ_RIDERS',''
        direct={'PAKIET DOM':'TZ_HOME','PAKIET ROLNIK':'TZ_FARM','PAKIET PRZEDSIEBIORCA':'TZ_SME',
            'OCK KROTKO TERMINOWE':'TZ_OC_SHORT','OCK GRANICZNE':'TZ_OC_BORDER','UBEZPIECZENIE UPRAW':'TZ_CROPS'}
        if risk in direct:return direct[risk],''
        return None,'TUZ: kod bez opisu lub OC Agenta nie ma odpowiednika w przekazanej tabeli; komunikacyjne OC nie jest OC zawodowym.'
    if tu == 'PZU':
        marker_conflict = pzu_marker_conflict(row)
        if marker_conflict: return None, marker_conflict
        if 'INKASO OBCE' in group: return None,'Prowizja obsługowa kwotowa, poza procentową tabelą.'
        names = {norm(r['risk_code']) for r in policy_rows if r['insurer']=='PZU'}
        packaged = ('PZU AUTO OC' in names and 'PZU AUTO AC' in names) or 'PAKIET' in group
        if code in ['PZU AUTO OC','PZU AUTO AC'] and packaged: return None,'Możliwy pakiet PZU: trzeba rozstrzygnąć tabelę OC+AC+NNW.'
        renewal='WZNOWIENIE AKTYWNE' in group or 'WZNOWIENIE AKTYWNE' in typ
        new_business='NOWY BIZNES' in group or 'NOWY BIZNES' in typ
        if renewal and new_business:return None,'Sprzeczny rodzaj sprzedaży PZU: nowa i wznowienie aktywne w jednej pozycji.'
        suffix = '_RENEW' if renewal else '_NEW' if new_business else None
        if suffix is None: return None,'Nieustalony rodzaj sprzedaży PZU.'
        if code=='PZU AUTO OC': return 'PZU_OC'+suffix,''
        if code=='PZU AUTO AC': return 'PZU_AC'+suffix,''
        if code.startswith('PZU DOM '): return 'PZU_HOME'+suffix,''
        if risk=='PZU DORADCA, PZU FIRMA' or code=='PZU DORADCA': return 'PZU_SME'+suffix,''
    return None,'Brak jednoznacznego mapowania produktu/ryzyka do tabeli.'


def pzu_2026_override(row, policy, rule_id, reason):
    """User-approved trial rates for the inspected CRM issue-date window and OFWCA.

    Rates outside this limited evidence window continue to come from the pinned
    dictionary. Corrections and ambiguous matches remain unresolved.
    """
    if (row.get('insurer') != 'PZU' or row.get('source_type') != 'ASF'
            or row.get('agent') != 'Maciek'
            or not '2026-06-01' <= policy.get('issued', '') <= '2026-09-30'):
        return None
    if pzu_marker_conflict(row):
        return None
    income = rate_decimal(row.get('inkaso'))
    if (income is None or income <= 0 or 'KOREKT' in norm(row.get('note', ''))
            or 'ZWROT' in norm(row.get('type', ''))):
        return None
    package_reason = 'Możliwy pakiet PZU: trzeba rozstrzygnąć tabelę OC+AC+NNW.'
    if not rule_id and reason != package_reason:
        return None
    code = norm(row.get('risk_code', ''))
    risk = norm(row.get('risk_name') or row.get('risk_code', ''))
    group = norm(row.get('group', ''))
    sale = norm(row.get('type', ''))
    explicit_package = bool(re.search(r'\bPAKIET\b', group + ' ' + sale))
    if re.search(r'\bBEZ\s+PAKIET(?:U)?\b', group + ' ' + sale):
        explicit_package = False
    if code == 'PZU AUTO OC':
        name, rate = ('OC_PAKIET', 15) if explicit_package else ('OC', 10)
    elif code == 'PZU AUTO AC':
        name, rate = ('AC_PAKIET', 15) if explicit_package else ('AC', 15)
    elif rule_id and risk in {
        'PZU DOM ASSISTANCE', 'PZU DOM NIERUCHOMOSCI', 'PZU DOM RUCHOMOSCI POZOSTALE',
        'PZU DOM OC', 'PZU DOM OCHRONA PRAWNA',
    }:
        name, rate = 'DOM', 25
    elif rule_id and risk == 'PZU DORADCA, PZU FIRMA':
        name, rate = 'DORADCA_FIRMA', 25
    else:
        return None
    identifier = f'PZU_TEST_202606_202609_{name}'
    return identifier, {
        'rate': rate, 'label': f'PZU {name.replace("_", " ")}',
        'sheet': 'Reguła zatwierdzona', 'cell': identifier,
        'source': 'Zatwierdzona reguła próbna PZU', 'owner': 'Maciek', 'ofwca': 'Maciek',
        'insurer': 'PZU', 'variant': 'PAKIET' if name.endswith('_PAKIET') else None,
        'effective_from': '2026-06-01', 'effective_to': '2026-09-30',
        'date_basis': 'CRM_ISSUE_DATE', 'validity_status': 'KNOWN',
        'confidence': 'TRIAL', 'priority': 100, 'origin': 'approved_pzu_trial_2026',
    }

def run(args):
    base=Path(args.source); out=Path(args.output)
    if (out/'wyniki.json').exists():
        initial=out; serial=2
        while (out/'wyniki.json').exists():
            out=initial.with_name(initial.name+f'_{serial:03d}');serial+=1
    out.mkdir(parents=True,exist_ok=True)
    active_file=ROOT/'presets'/'active-preset.json'
    active=json.loads(active_file.read_text(encoding='utf-8')) if not args.preset and active_file.exists() else None
    preset_path=Path(args.preset) if args.preset else ROOT/'presets'/active['filename'] if active else ROOT/'presets'/'preset-v1.json'
    if not preset_path.exists():
        if args.preset: raise FileNotFoundError(preset_path)
        preset_path.parent.mkdir(parents=True,exist_ok=True)
        preset_path.write_text(json.dumps(create_preset(base),ensure_ascii=False,indent=2),encoding='utf-8')
    preset=json.loads(preset_path.read_text(encoding='utf-8-sig'))
    validate_rule_metadata(preset)
    client_resolver=None
    if preset.get('client_dictionary'):
        from .client_dictionary import ClientDictionaryResolver
        client_resolver=ClientDictionaryResolver(preset)
    if client_resolver is None:
        raise ValueError('Brak aktywnego słownika prowizji dla tej analizy.')
    confirmed=set(preset.get('confirmed_formats',[])) | set(args.confirm_format)
    begin=dt.date.fromisoformat(args.start); end=dt.date.fromisoformat(args.end)
    if end<begin: raise ValueError('Data końcowa wcześniejsza od początkowej.')
    manifest=[]; warnings_out=[]; policies={}; all_crm={}; records=[]; counter=collections.Counter()
    def register(f,typ):
        item={'file':str(f),'type':typ,'sha256':digest(f),'rows':0,'included':True};manifest.append(item);return item
    for f in sorted((base/'TABELA PROWIZJI').glob('*.xlsx')):
        entry=register(f,'TABELA');entry['rows']=None
        entry['included']=f.name=='PROPOZYCJA PROWIZJI.xlsx'
        entry['note']='Stawki w przebiegu pochodzą ze snapshotu presetu, plik jest materiałem odniesienia.'
    if preset.get('client_dictionary'):
        info=preset['client_dictionary']
        manifest.append({'file':info.get('source_name','aktywny słownik'),'type':'SLOWNIK_KLIENTA',
            'sha256':info['source_sha256'],'rows':info['stats']['entries'],'included':True,
            'note':'Niezmienna wersja słownika; stawki osobno dla Oli i Maćka.'})
    for f in sorted((base/'LISTA WYSTAWIONYCH POLIS').glob('*.xlsx')):
        entry=register(f,'CRM'); book=load_book(f)
        entry['inspection'] = inspect_source_file(f.read_bytes(), 'CRM', f.name)
        for warning in entry['inspection']['warnings']:
            warnings_out.append(f'Kontrola CRM {f.name}: {warning["code"]}, arkusz {warning["sheet"]}, wiersz {warning["row"] or "—"}.')
        for sheet,rs in book.items():
            header=next((i for i,r in enumerate(rs[:15]) if r and norm(r[0])=='NR. POLISY'),None)
            if header is None: continue
            entry['recognized']=True
            for i,r in enumerate(rs[header+1:],header+2):
                if not r or not r[0]: continue
                if len(r)<18:
                    warnings_out.append(f'Niepełny wiersz CRM {f.name}:{i}; pominięto zgodnie z kontrolą importu.')
                    continue
                if not clean(r[1]):
                    warnings_out.append(f'Brak towarzystwa CRM {f.name}:{i}; pominięto zgodnie z kontrolą importu.')
                    continue
                d=parse_crm_date(r[3])
                if d is None:
                    warnings_out.append(f'Nieprawidłowa data wystawienia CRM: {f.name}, {sheet}, wiersz {i}.');continue
                entry['rows']+=1
                key=(brand(r[1]),number(r[0]))
                ref={'file':str(f),'sheet':sheet,'row':i}
                material=(d.isoformat(),clean(r[5]),clean(r[8]),clean(r[15]),clean(r[11]),clean(r[7]).split('/')[0].strip())
                if key not in all_crm:
                    all_crm[key]={'id':f'C{len(all_crm)+1:06}','insurer':key[0], 'number':clean(r[0]),
                        'issued':d.isoformat(),'file':str(f),'sheet':sheet,'row':i,'material':material}
                    if key[0]=='WARTA':
                        all_crm[key]['warta_customer_key']=warta_customer_key(r[5])
                elif all_crm[key]['material'] != material:
                    all_crm[key]['crm_conflict']=True
                if not begin<=d<=end: continue
                if key in policies:
                    existing=policies[key]
                    existing['crm_refs'].append(ref)
                    prior=(existing['issued'],existing['customer'],clean(existing['premium']),existing['crm_status'],existing['crm_agent'],existing['product_group'])
                    if material != prior:
                        existing['crm_conflict']=True
                        warnings_out.append(f'Sprzeczne wiersze CRM dla polisy: {key[0]} {key[1]}.')
                    else:
                        warnings_out.append(f'Powtórzona polisa CRM: {key[0]} {key[1]}.')
                    continue
                policies[key]={'id':f'P{len(policies)+1:05}','number':clean(r[0]),'insurer':key[0],'raw_insurer':clean(r[1]),
                    'issued':d.isoformat(),'customer':clean(r[5]),'premium':r[8], 'crm_status':clean(r[15]),
                    'crm_agent':clean(r[11]),'product_group':clean(r[7]).split('/')[0].strip(),'crm_refs':[ref], 'crm_conflict':False}
        if not entry.get('recognized'): raise ValueError(f'Nie rozpoznano listy polis CRM: {f.name}')
        if entry['rows'] != entry['inspection']['rowCount']:
            raise ValueError(f'SOURCE_INSPECTION_MISMATCH:{f.name}:CRM:{entry["rows"]}:{entry["inspection"]["rowCount"]}')
    if not policies:
        from .importers.workbook import WorkbookInputError
        raise WorkbookInputError('NO_CRM_POLICIES_IN_PERIOD', 'Brak polis CRM w wybranym okresie.')
    seen_files={}
    for folder,idx,header_name in [('ASF',8,'OFWCA imię i nazwisko (z pliku)'),('WARTA',2,'Numer OFWCA')]:
        for f in sorted((base/folder).glob('*.xlsx')):
            entry=register(f,folder)
            entry['inspection'] = inspect_source_file(f.read_bytes(), folder, f.name)
            for warning in entry['inspection']['warnings']:
                warnings_out.append(f'Kontrola {folder} {f.name}: {warning["code"]}, arkusz {warning["sheet"]}, wiersz {warning["row"] or "—"}.')
            if entry['sha256'] in seen_files:
                entry['included']=False;entry['duplicate_of']=seen_files[entry['sha256']];continue
            seen_files[entry['sha256']]=str(f)
            for sheet,rs in load_book(f, {11} if folder == 'ASF' else None).items():
                hi=next((i for i,r in enumerate(rs[:20]) if r and norm(r[0])==norm(header_name)),None)
                if hi is None: continue
                entry['recognized']=True
                warta_columns = {}
                warta_metadata_columns = {}
                if folder == 'WARTA':
                    report_period = warta_report_period(rs[:hi])
                    customer_columns = [col for col, name in enumerate(rs[hi]) if norm(name) == 'UBEZPIECZAJACY']
                    customer_col = customer_columns[0] if len(customer_columns) == 1 else None
                    metadata_headers = {
                        'transaction_id': {'ID POZYCJI', 'IDENTYFIKATOR POZYCJI', 'ID TRANSAKCJI', 'NR TRANSAKCJI', 'ID ROZLICZENIA', 'IDENTYFIKATOR ROZLICZENIA', 'ID PLATNOSCI'},
                        'period': {'OKRES ROZLICZENIOWY', 'OKRES ROZLICZENIA', 'DATA ROZLICZENIA', 'DATA TRANSAKCJI', 'DATA PLATNOSCI'},
                        'adjustment': {'TYP POZYCJI', 'RODZAJ POZYCJI', 'TYP ROZLICZENIA', 'RODZAJ ROZLICZENIA', 'KOREKTA/Zwrot'.upper()},
                    }
                    for col, name in enumerate(rs[hi]):
                        normalized = norm(name)
                        if normalized == 'PROWIZJA ZAFAKTUROWANA (PLN)': warta_columns['invoiced'] = col
                        if normalized == 'PROWIZJA DO ZAFAKTUROWANIA (PLN)': warta_columns['pending'] = col
                        for field, names in metadata_headers.items():
                            if normalized in names: warta_metadata_columns[field] = col
                    if len(warta_columns) == 2: reject_critical_formulas(f, {index + 1 for index in warta_columns.values()})
                for i,r in enumerate(rs[hi+1:],hi+2):
                    if len(r)<=idx or not clean(r[idx]): continue
                    if folder=='ASF' and len(r)<24:
                        warnings_out.append(f'Niepełny wiersz ASF {f.name}:{i}; pominięto zgodnie z kontrolą importu.')
                        continue
                    if folder=='WARTA' and len(r)<10:
                        warnings_out.append(f'Niepełny wiersz Warty {f.name}:{i}; pominięto zgodnie z kontrolą importu.')
                        continue
                    entry['rows']+=1
                    raw_tu,profile=(r[5],r[6]) if folder=='ASF' else ('WARTA','Bezpośrednia Warta')
                    row={'id':f'R{len(records)+1:06}','source_type':folder,'file':str(f),'sheet':sheet,'row':i,
                        'file_sha256':entry['sha256'],
                        'number':clean(r[idx]),'raw_insurer':clean(raw_tu),'insurer':brand(raw_tu,profile,r[idx]),'profile':clean(profile),
                        'agent':agent(r[1]),'ofwca':clean(r[1]),'ofwca_original':clean(r[0]),
                        'rate':r[10] if folder=='ASF' else None,'commission':r[11] if folder=='ASF' else None,
                        'inkaso':r[12] if folder=='ASF' else r[4],'risk_code':clean(r[15]) if folder=='ASF' else '',
                        'risk_name':clean(r[16]) if folder=='ASF' else '', 'group':clean(r[17]) if folder=='ASF' else '',
                        'type':clean(r[21]) if folder=='ASF' else '', 'note':clean(r[23]) if folder=='ASF' else '',
                        'contract_date':clean(r[14])[:10] if folder=='ASF' else ''}
                    if folder == 'WARTA':
                        if customer_col is not None and customer_col < len(r):
                            row['warta_customer_key'] = warta_customer_key(r[customer_col])
                        period_col = warta_metadata_columns.get('period')
                        period_value = r[period_col] if period_col is not None and period_col < len(r) else None
                        period, period_status = warta_period(period_value)
                        if not clean(period_value) and report_period:
                            period, period_status = report_period, 'KNOWN_PERIOD'
                        id_col = warta_metadata_columns.get('transaction_id')
                        adjustment_col = warta_metadata_columns.get('adjustment')
                        if set(warta_columns) == {'invoiced', 'pending'}:
                            invoiced = r[warta_columns['invoiced']] if warta_columns['invoiced'] < len(r) else None
                            pending = r[warta_columns['pending']] if warta_columns['pending'] < len(r) else None
                            selected_commission, commission_status = warta_commission(invoiced, pending)
                            row.update(commission=selected_commission, warta_invoiced=invoiced, warta_pending=pending,
                                       warta_selected_commission=selected_commission, warta_commission_status=commission_status,
                                       warta_transaction_id=clean(r[id_col]) if id_col is not None and id_col < len(r) else '',
                                       warta_settlement_date=clean(period_value), warta_period=period, warta_period_status=period_status,
                                       warta_adjustment_marker=clean(r[adjustment_col]) if adjustment_col is not None and adjustment_col < len(r) else '')
                        else:
                            row.update(warta_invoiced=None, warta_pending=None,
                                       warta_selected_commission=None, warta_commission_status='BRAK_KOLUMN',
                                       warta_transaction_id=clean(r[id_col]) if id_col is not None and id_col < len(r) else '',
                                       warta_settlement_date=clean(period_value), warta_period=period, warta_period_status=period_status,
                                       warta_adjustment_marker=clean(r[adjustment_col]) if adjustment_col is not None and adjustment_col < len(r) else '')
                        classify_warta_position(row)
                    records.append(row)
            if not entry.get('recognized'): raise ValueError(f'Nie rozpoznano raportu {folder}: {f.name}')
            if entry['rows'] != entry['inspection']['rowCount']:
                raise ValueError(f'SOURCE_INSPECTION_MISMATCH:{f.name}:{folder}:{entry["rows"]}:{entry["inspection"]["rowCount"]}')
    records,_collapsed_warta_ids=classify_warta_identities(records)
    mark_possible_warta_transitions(records)
    exact=collections.defaultdict(list);alts=collections.defaultdict(list);by_num=collections.defaultdict(list)
    for row in records:
        exact[(row['insurer'],number(row['number']))].append(row);by_num[number(row['number'])].append(row)
        for key in alternative_keys(row['insurer'],row['number']): alts[(row['insurer'],key)].append(row)
    duplicate_candidates=report_duplicate_candidates(records)
    warta_aliases=verified_warta_aliases(all_crm.values(),records)
    asf_aliases=verified_asf_aliases(all_crm.values(),records)
    guarded=guarded_policy_matches(all_crm.values(),exact,alts,by_num,confirmed,warta_aliases,asf_aliases)
    examples=collect_asf_examples(guarded,duplicate_candidates)
    verified_report_ids={
        row['id'] for status, rows, why in guarded.values()
        if status == 'FORMAT_PRZYJETY' and (why == WARTA_VERIFIED_ALIAS or why in ASF_VERIFIED_ALIASES.values())
        for row in rows
    }
    issues=[];unresolved=[];details=[];summaries=[]
    for key, policy in policies.items():
        crm_id=all_crm[key]['id']
        status,matches,why=guarded[crm_id]
        asf_format=why in ASF_VERIFIED_ALIASES.values()
        policy['match_status']=status;policy['agents']=sorted({r['agent'] for r in matches})
        policy['sources']=sorted({r['source_type'] for r in matches});policy['report_numbers']=sorted({r['number'] for r in matches})
        policy['report_count']=len(matches);policy['wrong_rows']=0;policy['unchecked_rows']=0;policy['checked_rows']=0
        counter[status]+=1
        def item(kind,reason,row=None,rule=None):
            rr=row or {}; rule=rule or {}
            actual=rate_decimal(rr.get('rate'))
            expected=rate_decimal(rule.get('rate'))
            difference=float(actual-expected) if actual is not None and actual.is_finite() and expected is not None else None
            normalize=asf_alias_core if asf_format else normalized_number
            return {'policy_id':policy['id'],'kind':kind,'number':policy['number'],'report_number':rr.get('number',''),
                'insurer':policy['insurer'],'issued':policy['issued'],'customer':policy['customer'],'crm_status':policy['crm_status'],
                'agent':rr.get('agent',' / '.join(policy['agents']) or 'Nieustalony'),'source_type':rr.get('source_type',''),
                'risk':rr.get('risk_name') or rr.get('risk_code',''),'profile':rr.get('profile',''),
                'risk_code':rr.get('risk_code',''),'risk_name':rr.get('risk_name',''),
                'group':rr.get('group',''),'sale_type':rr.get('type',''),'contract_date':rr.get('contract_date',''),
                'raw_report_insurer':rr.get('raw_insurer',''),
                'normalized_crm_number':normalize(policy['insurer'],number(policy['number'])),
                'normalized_report_number':normalize(rr.get('insurer',policy['insurer']),number(rr.get('number',''))),
                'actual_rate':rr.get('rate'),'expected_rate':rule.get('rate'),
                'difference_pp':difference,
                'commission':rr.get('commission'),'inkaso':rr.get('inkaso'),'reason':display_reason(reason),
                'match_reason':why if asf_format or why==WARTA_VERIFIED_ALIAS else '',
                'warta_invoiced':rr.get('warta_invoiced'),'warta_pending':rr.get('warta_pending'),
                'warta_selected_commission':rr.get('warta_selected_commission'),
                'warta_commission_status':rr.get('warta_commission_status'),
                'warta_transaction_id':rr.get('warta_transaction_id',''),'warta_period':rr.get('warta_period',''),
                'warta_period_status':rr.get('warta_period_status','UNKNOWN_PERIOD'),
                'warta_settlement_date':rr.get('warta_settlement_date',''),
                'warta_position_type':rr.get('warta_position_type','UNRESOLVED'),
                'warta_counted':rr.get('warta_counted',False),
                'warta_unresolved_reason':rr.get('warta_unresolved_reason',''),
                'warta_identity_status':rr.get('warta_identity_status',''),
                'warta_identity_reason':rr.get('warta_identity_reason',''),
                'warta_duplicate_refs':rr.get('warta_duplicate_refs',[]),
                'rule_id':rr.get('rule_id') or rule.get('rule_id',''),'rule_label':rule.get('label',''),
                'rule_source':f"{rule.get('sheet','')}!{rule.get('cell','')}" if rule else '',
                'rule_source_file':rule.get('source',''),'rule_origin':rule.get('origin',''),
                'rule_insurer':rule.get('insurer',policy['insurer'] if rule else ''),
                'rule_profile':rule.get('profile',''),'rule_risk_code':rule.get('risk_code',''),
                'rule_variant':rule.get('variant',''),'rule_ofwca':rule.get('ofwca',rule.get('owner','')),
                'rule_effective_from':rule.get('effective_from'),'rule_effective_to':rule.get('effective_to'),
                'rule_date_basis':rule.get('date_basis','CRM_ISSUE_DATE' if rule else ''),
                'rule_validity_status':rule.get('validity_status','UNKNOWN' if rule else ''),
                'rule_confidence':rule.get('confidence','LEGACY' if rule else ''),
                'rule_priority':rule.get('priority',0) if rule else None,
                'file':rr.get('file',''),'sheet':rr.get('sheet',''),'row':rr.get('row'),
                'crm_file':policy['crm_refs'][0]['file'],'crm_sheet':policy['crm_refs'][0]['sheet'],'crm_row':policy['crm_refs'][0]['row'],
                'candidates':'; '.join(policy['report_numbers']) if status=='DO_POTWIERDZENIA' else ''}
        if status=='BRAK': issues.append(item('BRAK_PROWIZJI',why))
        elif status=='DO_POTWIERDZENIA':
            unresolved.append(item('DOPASOWANIE_NUMERU',why))
            for row in matches:
                if row['source_type'] == 'WARTA':
                    row = {**row, 'warta_counted': False, 'warta_position_type': 'UNRESOLVED',
                           'warta_unresolved_reason': 'Niepotwierdzone dopasowanie numeru polisy do CRM.'}
                details.append(item('DOPASOWANIE_NUMERU',why,row))
        else:
            if len(policy['agents'])>1: unresolved.append(item('ROZNI_AGENCI','Pozycje tej polisy wskazują więcej niż jednego OFWCA.'))
            for row in matches:
                if row['source_type']=='WARTA' and row.get('warta_identity_status')=='POSSIBLE_STATUS_TRANSITION':
                    rec=item('MOZLIWA_ZMIANA_STATUSU_WARTY',row['warta_unresolved_reason'],row)
                    unresolved.append(rec);details.append(rec);policy['unchecked_rows']+=1
                    continue
                if row['source_type']=='WARTA' and row.get('warta_identity_status')=='IDENTIFIER_CONFLICT':
                    row={**row,'warta_counted':False,'warta_position_type':'UNRESOLVED',
                         'warta_unresolved_reason':row.get('warta_identity_reason') or 'Identyfikator pozycji Warty ma sprzeczne wartości.'}
                    rec=item('DUPLIKAT_ID_WARTY',row['warta_unresolved_reason'],row)
                    unresolved.append(rec);details.append(rec);policy['unchecked_rows']+=1
                    continue
                if row['id'] in duplicate_candidates:
                    reason='Identyczny wiersz występuje w kilku plikach. Możliwy duplikat z nakładających się raportów; nie liczony jako potwierdzona rozbieżność.'
                    if row['source_type']=='WARTA':
                        row={**row,'warta_counted':False,'warta_position_type':'UNRESOLVED',
                             'warta_unresolved_reason':'Identyczny widoczny wiersz bez wiarygodnego ID: kandydat na duplikat, wyłączony z potwierdzonej sumy.'}
                    rec=item('POTENCJALNY_DUPLIKAT_RAPORTU',reason,row)
                    rec['duplicate_group']=duplicate_candidates[row['id']]
                    unresolved.append(rec);details.append(rec);policy['unchecked_rows']+=1
                    continue
                rid,reason=select_rule(row,policy,matches)
                marker_conflict=pzu_marker_conflict(row) if row.get('insurer')=='PZU' and row.get('source_type')=='ASF' else ''
                if marker_conflict:
                    rid,reason=None,marker_conflict
                elif row.get('insurer')=='PZU' and row.get('source_type')=='ASF' and not rid and 'Nieustalony rodzaj sprzedaży PZU.' in reason:
                    rid=None
                elif client_resolver:rid,reason=client_resolver.resolve(row,policy,matches,rid,reason)
                # A broken reference is different from a missing business rule.
                if rid and rid not in preset['rules']:
                    reason=f'Brak wymaganej stawki {rid} w wybranej wersji presetu.';rid=None
                override = pzu_2026_override(row, policy, rid, reason)
                if override:
                    rid, approved_rule = override
                    if rid in preset['rules'] and preset['rules'][rid] != approved_rule:
                        raise ValueError('Konflikt identyfikatora reguły PZU.')
                    preset['rules'][rid] = approved_rule
                    reason = ''
                suggestion = suggest_asf_rate(examples,row,crm_id,reason,matches) if not rid else None
                if suggestion:
                    rid, suggested_rule = suggestion
                    preset['rules'][rid] = suggested_rule
                rule=preset['rules'].get(rid)
                if rid and not rule:
                    reason=f'Brak wymaganej stawki {rid} w wybranej wersji presetu.';rid=None
                row={**row,'rule_id':rid or ''}
                if suggestion:
                    state=rate_status(row['rate'],rule['rate'])
                    if state=='ZGODNA':
                        explanation='Procent zgodny z próbną stawką z innych dopasowanych polis ASF.'
                        if reason==ALLIANZ_PACKAGE_RATE_GAP:
                            explanation+=' Porównanie dotyczy pojedynczego ryzyka przy identycznym zestawie ryzyk ASF. Podstawa stawki całego pakietu wymaga potwierdzenia.'
                        rec=item(state,explanation,row,rule)
                        policy['checked_rows']+=1
                    else:
                        rec=item('BRAK_WERYFIKACJI_PROCENTU',
                            'Stawka próbna z innych polis ASF. Procent w tej pozycji jest inny lub go brakuje; sprawdź warunki rozliczenia.',
                            row,rule)
                        unresolved.append(rec);policy['unchecked_rows']+=1
                elif rule and rate_decimal(row['rate']) is not None:
                    state=rate_status(row['rate'],rule['rate']);policy['checked_rows']+=1
                    msg=('Porównano z zatwierdzoną próbną regułą PZU dla Maćka i dat wystawienia CRM 01.06–30.09.2026.'
                         if rule.get('origin') == 'approved_pzu_trial_2026'
                         else 'Porównano procent z tabelą; zastosowano aktualną wersję do całego badanego okresu.')
                    rec=item(state,msg,row,rule)
                    if state=='BLEDNY_PROCENT':issues.append(rec);policy['wrong_rows']+=1
                else:
                    rec=item('BRAK_WERYFIKACJI_PROCENTU',reason or 'Brak procentu w raporcie.',row)
                    unresolved.append(rec);policy['unchecked_rows']+=1
                details.append(rec)
        policy['result']='BRAK_PROWIZJI' if status=='BRAK' else 'DOPASOWANIE_NUMERU' if status=='DO_POTWIERDZENIA' else 'BLEDNY_PROCENT' if policy['wrong_rows'] else 'CZESCIOWA_WERYFIKACJA' if policy['unchecked_rows'] else 'SPRAWDZONE_POZYCJE_ZGODNE'
        if norm(policy['crm_status'])=='ANULOWANA': warnings_out.append(f'Polisa {policy["number"]} jest anulowana w CRM; pozostawiona w wyniku do oceny.')
        summaries.append(policy)
    reverse=reverse_audit(all_crm.values(),records,confirmed,begin,end,verified_report_ids)
    warta_rows=[row for row in details if row.get('source_type')=='WARTA']
    warta_invoiced=Decimal('0.00');warta_pending=Decimal('0.00')
    for row in warta_rows:
        if not row.get('warta_counted'):continue
        amount=rate_decimal(row.get('warta_selected_commission'))
        if amount is None:continue
        if row.get('warta_position_type') in {'INVOICED','CORRECTION_INVOICED'}:warta_invoiced+=amount
        elif row.get('warta_position_type') in {'PENDING','CORRECTION_PENDING'}:warta_pending+=amount
    warta_reconciliation={'invoiced_total':str(warta_invoiced.quantize(Decimal('0.01'))),
        'pending_total':str(warta_pending.quantize(Decimal('0.01'))),
        'unresolved_count':sum(not row.get('warta_counted',False) for row in warta_rows),
        'position_count':len(warta_rows),
        'known_period_count':sum(row.get('warta_period_status')=='KNOWN_PERIOD' for row in warta_rows),
        'unknown_period_count':sum(row.get('warta_period_status')!='KNOWN_PERIOD' for row in warta_rows),
        'rows':warta_rows}
    assumptions=[
      'Polisy wybiera data wystawienia CRM; obie daty graniczne są włączone.',
      'Przeszukiwane są wszystkie dostarczone raporty, niezależnie od miesiąca rozliczenia.',
      'Brak oznacza brak w dostarczonych plikach, nie dowód niewypłacenia należnej prowizji.',
      'Aktualne tabele stosowane eksperymentalnie do całego okresu; historia obowiązywania nie jest znana.',
      'Różnice procentów są rozbieżnościami względem presetu, wymagają oceny biznesowej przed reklamacją.',
      'OFWCA określa właściciela prowizji; sprzedawca CRM nie zastępuje OFWCA.',
      'Niepewne formaty numerów i różnice marki są wyłączone z listy pewnych braków.',
      'Dla Warty bezpośredniej nie obliczamy procentu z kwot i zerowego inkasa.',
      'Zwroty, zerowe inkaso i nieustalone pakiety/progi/ryzyka są nierozstrzygnięte.',
      'Obecność pozycji nie potwierdza kompletności wszystkich ryzyk, rat ani faktycznej wypłaty.',
      'Anulowane polisy pozostawiono z jawnym statusem CRM; reguła ich wyłączania nie jest ustalona.',
      'Kwoty nie są sumowane jako niedopłata; stawka procentowa jest porównywana bez zaokrąglania do pełnych punktów.',
      'Identyczne wiersze z różnych plików pozostają widoczne i wymagają potwierdzenia; nie zwiększają liczników pewnych rozbieżności. Identyczny plik liczony raz w przebiegu.',
      'Warta: okres odczytujemy z jawnego pola pozycji lub wiersza okresu rozliczeniowego nad tabelą. Brak okresu pozostaje widoczny jako nieznany. Potwierdzone sumy odrzucają sprzeczne kwoty, nieprawidłowe wartości i kandydatów na duplikaty bez ID.',
      'Brak PESEL, REGON i telefonów w raporcie; dane identyfikacyjne klienta ograniczono do nazwy z CRM.'
    ]
    summary={'policies':len(summaries),'missing_policies':sum(p['result']=='BRAK_PROWIZJI' for p in summaries),
        'candidate_policies':sum(p['result']=='DOPASOWANIE_NUMERU' for p in summaries),
        'matched_policies':sum(p['match_status'] in ['DOKLADNE','FORMAT_PRZYJETY'] for p in summaries),
        'wrong_rate_rows':sum(r['kind']=='BLEDNY_PROCENT' for r in issues),
        'wrong_rate_policies':len({r['policy_id'] for r in issues if r['kind']=='BLEDNY_PROCENT'}),
        'checked_rate_rows':sum(p['checked_rows'] for p in summaries),
        'unverified_rate_rows':sum(p['unchecked_rows'] for p in summaries),
        'potential_duplicate_report_rows':len(duplicate_candidates),
        'report_records':len(records),'duplicate_files':sum(bool(f.get('duplicate_of')) for f in manifest)}
    if confirmed: assumptions.append('Roboczo przyjęte uproszczenia numerów: '+', '.join(sorted(confirmed))+'. Nie oznacza to ustalenia znaczenia prefiksów ani sufiksów.')
    if any(rule.get('origin') == 'approved_pzu_trial_2026' for rule in preset['rules'].values()):
        assumptions.append('Dla Maćka i dat wystawienia CRM 01.06–30.09.2026 użyto zatwierdzonych próbnie stawek PZU: OC 10% lub 15% przy jawnym pakiecie, AC 15%, wskazane ryzyka Dom oraz Doradca/Firma 25%. Pozostałe stawki pochodzą ze słownika; zwroty i korekty pozostają bez oceny.')
    if any(rule.get('origin') == ASF_EXAMPLE_ORIGIN for rule in preset['rules'].values()):
        assumptions.append('Przy braku reguły użyto stawek próbnych z co najmniej dwóch innych, dopasowanych polis ASF z tym samym TU, OFWCA, profilem, ryzykiem, grupą i rodzajem sprzedaży. Te stawki obowiązują w obrębie wyniku analizy.')
    if client_resolver:
        assumptions.append('Użyto uzupełnionego słownika klienta z 05.11.2026. Brak oferowania / nierozpoznany kod nie usuwa faktycznych rozliczeń z audytu. Tylko jednoznaczne „za to nie ma prowizji” oznacza 0%.')
    summary.update(warta_invoiced_confirmed_total=warta_reconciliation['invoiced_total'],
        warta_pending_confirmed_total=warta_reconciliation['pending_total'],
        warta_unresolved_rows=warta_reconciliation['unresolved_count'],
        asf_unverified_rate_rows=sum(row['source_type']=='ASF' and row['kind'] in
            {'BRAK_WERYFIKACJI_PROCENTU','POTENCJALNY_DUPLIKAT_RAPORTU'} for row in details),
        warta_position_count=warta_reconciliation['position_count'])
    data={'start':args.start,'end':args.end,'summary':summary,'preset_version':preset['version'],
        'preset_sha256':digest(preset_path),'engine_sha256':digest(Path(__file__)),
        'generated_at':dt.datetime.now(dt.timezone.utc).isoformat(),'confirmed_formats':sorted(confirmed),
        'assumptions':assumptions,'warnings':warnings_out,'manifest':manifest,
        'issues':issues,'unresolved':unresolved,'policies':summaries,'details':details,'rules':preset['rules'],
        'warta_reconciliation':warta_reconciliation,'warta_status_transition_check':True,'reverse_audit':reverse}
    (out/'wyniki.json').write_text(json.dumps(data,ensure_ascii=False,indent=2,default=str),encoding='utf-8')
    return data
