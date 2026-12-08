import unittest

from goldis_commissions.client_dictionary import ClientDictionaryResolver
from goldis_commissions.rule_metadata import rule_period_applies, validate_rule_metadata


class RuleMetadataTests(unittest.TestCase):
    def test_date_boundaries_are_inclusive_and_missing_dates_are_unresolved(self):
        rule = {"effective_from": "2026-06-01", "effective_to": "2026-09-30", "date_basis": "CRM_ISSUE_DATE"}
        for issued in ("2026-06-01", "2026-09-30"):
            self.assertEqual(rule_period_applies(rule, {"issued": issued}, {}), (True, ""))
        self.assertIn("brakuje daty wystawienia CRM", rule_period_applies(rule, {}, {})[1])
        self.assertIn("Poza okresem", rule_period_applies(rule, {"issued": "2026-10-01"}, {})[1])

    def test_same_rank_conflicting_rules_cannot_overlap(self):
        base = {"insurer": "PZU", "risk": "PZU AUTO OC", "variant": "NOWY", "ofwca": "OLA", "priority": 10}
        preset = {"rules": {
            "first": {**base, "rate": 10, "effective_from": "2026-01-01", "effective_to": "2026-01-10", "date_basis": "CRM_ISSUE_DATE"},
            "second": {**base, "rate": 12, "effective_from": "2026-01-10", "effective_to": "2026-01-20", "date_basis": "CRM_ISSUE_DATE"},
        }}
        with self.assertRaisesRegex(ValueError, "OVERLAPPING_COMMISSION_RULES:first:second"):
            validate_rule_metadata(preset)

    def test_same_rank_rules_may_have_disjoint_periods_or_selectors(self):
        selectors = {"insurer": "PZU", "risk": "PZU AUTO OC", "variant": "NOWY", "ofwca": "OLA"}
        validate_rule_metadata({"rules": {
            "first": {**selectors, "rate": 10, "effective_from": "2026-01-01", "effective_to": "2026-01-10", "date_basis": "CRM_ISSUE_DATE"},
            "second": {**selectors, "rate": 12, "effective_from": "2026-01-11", "effective_to": "2026-01-20", "date_basis": "CRM_ISSUE_DATE"},
            "renewal": {**selectors, "variant": "WZNOWIENIE AKTYWNE", "rate": 14},
        }})

    def test_published_rules_inherit_their_scope_from_the_dictionary_entry(self):
        first = {"entry_id": "SL-1", "variant": "Nowy", "owner": "Ola", "origin": "client_dictionary", "rate": 25}
        second = {**first, "entry_id": "SL-2", "rate": 11}
        entries = [
            {"id": "SL-1", "tu": "GENERALI", "risk": "GRUPA OTWARTA", "variant": "Nowy"},
            {"id": "SL-2", "tu": "PZU", "risk": "AC", "variant": "Nowy"},
        ]
        preset = {"client_dictionary": {"entries": entries}, "rules": {"first": first, "second": second}}
        validate_rule_metadata(preset)
        entries[1].update(tu=entries[0]["tu"], risk=entries[0]["risk"])
        with self.assertRaisesRegex(ValueError, "OVERLAPPING_COMMISSION_RULES:first:second"):
            validate_rule_metadata(preset)

    def test_resolver_uses_specific_variant_and_never_uses_received_percentage(self):
        def entry(entry_id, variant, rule_id, rate):
            return {"id": entry_id, "tu": "PZU", "risk": "PZU Auto OC", "variant": variant, "legacy_rules": [],
                "agents": {"Ola": {"changed": True, "rule_id": rule_id, "rate": rate, "status": "RATE", "raw": rate, "cell": "D8"}}}
        preset = {"rules": {
            "generic": {"rate": 8, "insurer": "PZU", "risk": "PZU Auto OC", "ofwca": "Ola", "variant": "Nie wskazano", "priority": 0},
            "new": {"rate": 11, "insurer": "PZU", "risk": "PZU Auto OC", "ofwca": "Ola", "variant": "NOWY", "priority": 0},
        }, "client_dictionary": {"entries": [entry("generic", "Nie wskazano", "generic", 8), entry("new", "Nowy", "new", 11)]}}
        resolver = ClientDictionaryResolver(preset)
        row = {"insurer": "PZU", "source_type": "ASF", "agent": "Ola", "profile": "", "risk_name": "PZU Auto OC",
               "risk_code": "PZU Auto OC", "group": "Nowy biznes", "type": "", "inkaso": 100, "rate": 99, "note": ""}
        self.assertEqual(resolver.resolve(row, {"issued": "2026-07-01"}, [row], None, ""), ("new", ""))

    def test_resolver_rejects_a_period_limited_rule_when_date_is_missing_or_outside(self):
        entry = {"id": "dated", "tu": "PZU", "risk": "PZU Auto OC", "variant": "Nie wskazano", "legacy_rules": [],
                 "agents": {"Ola": {"changed": True, "rule_id": "dated", "rate": 10, "status": "RATE", "raw": 10, "cell": "D8"}}}
        preset = {"rules": {"dated": {"rate": 10, "insurer": "PZU", "risk": "PZU Auto OC", "ofwca": "Ola",
                 "effective_from": "2026-06-01", "effective_to": "2026-09-30", "date_basis": "CRM_ISSUE_DATE"}},
                 "client_dictionary": {"entries": [entry]}}
        resolver = ClientDictionaryResolver(preset)
        row = {"insurer": "PZU", "source_type": "ASF", "agent": "Ola", "profile": "", "risk_name": "PZU Auto OC",
               "risk_code": "PZU Auto OC", "group": "Nowy biznes", "type": "", "inkaso": 100, "note": ""}
        missing = resolver.resolve(row, {}, [row], None, "")
        outside = resolver.resolve(row, {"issued": "2026-10-01"}, [row], None, "")
        self.assertIsNone(missing[0]); self.assertIn("brakuje daty wystawienia CRM", missing[1])
        self.assertIsNone(outside[0]); self.assertIn("Poza okresem", outside[1])

    def test_missing_date_does_not_fall_back_from_a_specific_dated_rule(self):
        entries = []
        rules = {}
        for entry_id, variant, rate, period in (
            ("generic", "Nie wskazano", 8, {}),
            ("dated", "Nowy", 11, {"effective_from": "2026-06-01", "effective_to": "2026-09-30", "date_basis": "CRM_ISSUE_DATE"}),
        ):
            rule = {"rate": rate, "insurer": "PZU", "risk": "PZU Auto OC", "ofwca": "Ola", "variant": variant, **period}
            rules[entry_id] = rule
            entries.append({"id": entry_id, "tu": "PZU", "risk": "PZU Auto OC", "variant": variant, "legacy_rules": [],
                "agents": {"Ola": {"changed": True, "rule_id": entry_id, "rate": rate, "status": "RATE", "raw": rate, "cell": "D8"}}})
        resolver = ClientDictionaryResolver({"rules": rules, "client_dictionary": {"entries": entries}})
        row = {"insurer": "PZU", "source_type": "ASF", "agent": "Ola", "profile": "", "risk_name": "PZU Auto OC",
               "risk_code": "PZU Auto OC", "group": "Nowy biznes", "type": "", "inkaso": 100, "note": ""}
        rule_id, reason = resolver.resolve(row, {}, [row], None, "")
        self.assertIsNone(rule_id)
        self.assertIn("Nie wybieram reguły zastępczej", reason)


if __name__ == "__main__":
    unittest.main()
