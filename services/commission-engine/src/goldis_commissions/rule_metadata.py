"""Validation and date selection for versioned commission rules."""
from __future__ import annotations

import datetime as dt
from decimal import Decimal

DATE_BASES = {"CRM_ISSUE_DATE", "REPORT_CONTRACT_DATE"}
CONFIDENCE_LEVELS = {"CONFIRMED", "TRIAL", "LEGACY", "UNVERIFIED"}
SELECTORS = ("insurer", "profile", "risk_code", "risk", "variant", "ofwca")


def _iso_date(value: object, field: str, rule_id: str) -> dt.date | None:
    if value in (None, ""):
        return None
    if not isinstance(value, str):
        raise ValueError(f"INVALID_RULE_METADATA:{rule_id}:{field}")
    try:
        parsed = dt.date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError(f"INVALID_RULE_METADATA:{rule_id}:{field}") from exc
    if parsed.isoformat() != value:
        raise ValueError(f"INVALID_RULE_METADATA:{rule_id}:{field}")
    return parsed


def validate_rule_metadata(preset: dict) -> None:
    """Reject malformed periods and equal-rank rules that can both apply differently."""
    rules = preset.get("rules", {})
    if not isinstance(rules, dict):
        raise ValueError("INVALID_RULE_METADATA:rules")
    entries = {
        entry['id']: entry
        for entry in preset.get('client_dictionary', {}).get('entries', [])
        if isinstance(entry, dict) and isinstance(entry.get('id'), str)
    }
    prepared = []
    for rule_id, rule in rules.items():
        if not isinstance(rule, dict):
            raise ValueError(f"INVALID_RULE_METADATA:{rule_id}")
        if "rate" in rule:
            try:
                rate = Decimal(str(rule["rate"]))
            except Exception as exc:
                raise ValueError(f"INVALID_RULE_METADATA:{rule_id}:rate") from exc
            if not rate.is_finite() or rate < 0 or rate > 100:
                raise ValueError(f"INVALID_RULE_METADATA:{rule_id}:rate")
        starts = _iso_date(rule.get("effective_from"), "effective_from", rule_id)
        ends = _iso_date(rule.get("effective_to"), "effective_to", rule_id)
        if starts and ends and starts > ends:
            raise ValueError(f"INVALID_RULE_METADATA:{rule_id}:period")
        basis = rule.get("date_basis")
        if basis is not None and basis not in DATE_BASES:
            raise ValueError(f"INVALID_RULE_METADATA:{rule_id}:date_basis")
        if (starts or ends) and basis not in DATE_BASES:
            raise ValueError(f"INVALID_RULE_METADATA:{rule_id}:date_basis")
        confidence = rule.get("confidence")
        if confidence is not None and confidence not in CONFIDENCE_LEVELS:
            raise ValueError(f"INVALID_RULE_METADATA:{rule_id}:confidence")
        validity = rule.get("validity_status")
        if validity is not None and validity not in {"KNOWN", "UNKNOWN"}:
            raise ValueError(f"INVALID_RULE_METADATA:{rule_id}:validity_status")
        if validity is not None and validity != ("KNOWN" if starts or ends else "UNKNOWN"):
            raise ValueError(f"INVALID_RULE_METADATA:{rule_id}:validity_status")
        priority = rule.get("priority", 0)
        if isinstance(priority, bool) or not isinstance(priority, int) or priority < -10000 or priority > 10000:
            raise ValueError(f"INVALID_RULE_METADATA:{rule_id}:priority")
        scope = rule
        entry_id = rule.get("entry_id")
        entry = entries.get(entry_id) if isinstance(entry_id, str) else None
        if entry and rule.get("origin") == "client_dictionary":
            # Published dictionaries stored these selectors on the owning entry.
            scope = {"insurer": entry.get("tu"), "risk": entry.get("risk"),
                     "variant": entry.get("variant"), "ofwca": rule.get("owner"), **rule}
        selectors = {}
        for field in SELECTORS:
            selector = scope.get(field)
            if selector is None:
                continue
            normalized = str(selector).strip().upper()
            if normalized and not (field == "variant" and normalized in {"NIE WSKAZANO", "*", "ALL"}):
                selectors[field] = normalized
        if selectors:
            if "rate" not in rule:
                raise ValueError(f"INVALID_RULE_METADATA:{rule_id}:rate")
            prepared.append((rule_id, rule, selectors, len(selectors), priority, starts, ends))

    for index, left in enumerate(prepared):
        left_id, left_rule, left_selectors, left_specificity, left_priority, left_start, left_end = left
        for right in prepared[index + 1:]:
            right_id, right_rule, right_selectors, right_specificity, right_priority, right_start, right_end = right
            if left_specificity != right_specificity or left_priority != right_priority:
                continue
            if any(left_selectors[key] != right_selectors[key]
                   for key in set(left_selectors) & set(right_selectors)):
                continue
            if left_end and right_start and left_end < right_start:
                continue
            if right_end and left_start and right_end < left_start:
                continue
            try:
                different_rate = Decimal(str(left_rule.get("rate"))) != Decimal(str(right_rule.get("rate")))
            except Exception:
                different_rate = left_rule.get("rate") != right_rule.get("rate")
            if different_rate:
                raise ValueError(f"OVERLAPPING_COMMISSION_RULES:{left_id}:{right_id}")


def rule_period_applies(rule: dict, policy: dict, row: dict) -> tuple[bool, str]:
    """Apply an optional inclusive rule period using its declared date basis."""
    starts = rule.get("effective_from")
    ends = rule.get("effective_to")
    if not starts and not ends:
        return True, ""
    basis = rule.get("date_basis", "CRM_ISSUE_DATE")
    value = policy.get("issued") if basis == "CRM_ISSUE_DATE" else row.get("contract_date")
    if not value:
        source = "daty wystawienia CRM" if basis == "CRM_ISSUE_DATE" else "daty umowy w raporcie"
        return False, f"Reguła ma okres obowiązywania, ale brakuje {source}."
    try:
        date = dt.date.fromisoformat(str(value)[:10])
        begin = dt.date.fromisoformat(starts) if starts else None
        end = dt.date.fromisoformat(ends) if ends else None
    except ValueError:
        return False, "Nie można ustalić daty dla okresu obowiązywania reguły."
    if begin and date < begin or end and date > end:
        return False, "Poza okresem obowiązywania reguły."
    return True, ""
