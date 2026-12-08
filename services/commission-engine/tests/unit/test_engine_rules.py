from decimal import Decimal
import datetime as dt
import unittest

from goldis_commissions.engine import (
    ALLIANZ_PACKAGE_RATE_GAP, alternative_keys, agent, brand, collect_asf_examples, guarded_policy_matches, normalized_number,
    pzu_2026_override, pzu_marker_conflict, rate_status, report_duplicate_candidates, reverse_audit,
    select_rule, suggest_asf_rate, verified_asf_aliases, warta_commission,
)


class EngineRulesTests(unittest.TestCase):
    def test_warta_commission_picks_only_unambiguous_nonzero_amount(self):
        for invoiced, pending, expected in [(10, 0, 10), (0, 12, 12), (None, 3, 3), (4, None, 4), (0, 0, 0), (-3, 0, -3)]:
            self.assertEqual(warta_commission(invoiced, pending)[0], expected)
        self.assertEqual(warta_commission(10, 12), (None, 'DWIE_KWOTY'))
        self.assertEqual(warta_commission(None, None), (None, 'BRAK_DANYCH'))
        self.assertEqual(warta_commission('błąd', 12), (None, 'NIEPRAWIDLOWA_KWOTA'))

    def test_reverse_audit_describes_the_selected_period(self):
        result = reverse_audit([], [], {}, dt.date(2026, 11, 1), dt.date(2026, 11, 30))
        self.assertIn("2026-11-01–2026-11-30", result["note"])
        self.assertNotIn("01.06", result["note"])

    def test_policy_number_rules_preserve_leading_zeroes(self):
        self.assertEqual(normalized_number("AGRO", "1002N01740628"), "01740628")
        self.assertEqual(normalized_number("COMPENSA", "22014-1849756"), "1849756")
        self.assertEqual(normalized_number("OMINIMO", "OMPLINS260901320547"), "260901320547")
        self.assertEqual(normalized_number("UNIQA", "2026-4054286584"), "4054286584")

    def test_allianz_only_removes_prefix_when_a_dash_exists(self):
        self.assertEqual(normalized_number("ALLIANZ", "440-26-642-26369430"), "26369430")
        self.assertEqual(normalized_number("ALLIANZ", "26068685972"), "26068685972")

    def test_name_and_brand_aliases(self):
        self.assertEqual(agent("BĄCZKOWSKI MACIEJ"), "Maciek")
        self.assertEqual(agent("Cybulska Aleksandra"), "Ola")
        self.assertEqual(brand("DA Direkt", "", "OMPLINS260901320547"), "OMINIMO")

    def test_percent_comparison_uses_decimal_tolerance(self):
        self.assertEqual(rate_status("13,5000005", "13.5"), "ZGODNA")
        self.assertEqual(rate_status("13.51", "13.5"), "BLEDNY_PROCENT")
        self.assertEqual(rate_status(None, Decimal("0")), "BRAK_DANYCH")

    def test_allianz_short_number_is_only_a_candidate(self):
        self.assertIn("68685972", alternative_keys("ALLIANZ", "26068685972"))

    def test_asf_aliases_require_matching_date_and_unique_crm_number(self):
        date = "2026-08-13"
        crm = {"id": "C1", "insurer": "ALLIANZ", "number": "26000123456", "issued": date}
        report = {"id": "R1", "insurer": "ALLIANZ", "number": "00123456", "source_type": "ASF",
                  "contract_date": "13.08.2026"}
        aliases = verified_asf_aliases([crm], [report])
        self.assertEqual(aliases[("ALLIANZ", "26000123456")], [report])
        self.assertEqual(verified_asf_aliases([crm], [{**report, "contract_date": "2026-08-14"}]), {})
        self.assertEqual(verified_asf_aliases([crm, {**crm, "id": "C2", "number": "00123456"}], [report]), {})
        match = guarded_policy_matches([crm], {}, {}, {}, set(), asf_aliases=aliases)["C1"]
        self.assertEqual(match[0], "FORMAT_PRZYJETY")
        reverse = reverse_audit([crm], [report], set(), dt.date(2026, 8, 1), dt.date(2026, 9, 1), {"R1"})
        self.assertEqual(reverse["rows"], [])

    def test_euroins_and_tuw_variants_respect_insurer_specific_guards(self):
        base = {"id": "C1", "insurer": "EUROINS", "number": "000123456789", "issued": "2026-08-13"}
        first = {**base, "id": "R1", "number": "000123456789/2", "source_type": "ASF", "contract_date": base["issued"]}
        self.assertIn(("EUROINS", base["number"]), verified_asf_aliases([base], [first]))
        self.assertEqual(verified_asf_aliases([base], [first, {**first, "id": "R2", "number": "000123456789/3"}]), {})

        tuw = {**base, "insurer": "TUW TUW", "number": "00560348"}
        oc = {**first, "insurer": "TUW TUW", "number": "3300560348", "risk_code": "33"}
        extra = {**oc, "id": "R2", "number": "F100560348", "risk_code": "F1"}
        self.assertEqual(verified_asf_aliases([tuw], [oc, extra])[("TUW TUW", tuw["number"])], [oc, extra])
        self.assertEqual(verified_asf_aliases([tuw], [oc, {**extra, "risk_code": "H2"}]), {})

    def test_asf_rate_uses_two_other_policies_and_keeps_business_scope(self):
        row = {"id": "R0", "source_type": "ASF", "insurer": "MTU", "agent": "Maciek",
               "profile": "Jupiter (MTU)", "risk_code": "J07", "risk_name": "", "group": "JR/KDIR/MTU",
               "type": "Nowa", "note": "", "inkaso": 200, "rate": 11, "sheet": "ASF",
               "file": "first.xlsx", "file_sha256": "first", "row": 1}
        first = {**row, "id": "R1", "row": 2, "rate": 8}
        second = {**first, "id": "R2", "row": 3}
        matches = {"C0": ("DOKLADNE", [row], ""), "C1": ("DOKLADNE", [first], ""),
                   "C2": ("FORMAT_PRZYJETY", [second], "")}
        reason = "Nieustalony próg inkasa MTU lub kod ryzyka."
        examples = collect_asf_examples(matches, {})
        rule_id, suggestion = suggest_asf_rate(examples, row, "C0", reason)
        self.assertEqual(suggestion["rate"], 8)
        self.assertEqual(suggestion["confidence"], "TRIAL")
        self.assertEqual(suggestion["cell"], "2")
        self.assertEqual(suggest_asf_rate(collect_asf_examples(dict(reversed(list(matches.items()))), {}), row, "C0", reason)[0], rule_id)
        self.assertIsNone(suggest_asf_rate(examples, {**row, "profile": "YCD"}, "C0", reason))
        self.assertIsNone(suggest_asf_rate(examples, {**row, "agent": "Ola"}, "C0", reason))
        self.assertIsNone(suggest_asf_rate(examples, {**row, "note": "Korekta"}, "C0", reason))
        self.assertIsNone(suggest_asf_rate(examples, row, "C0", "Poza okresem obowiązywania reguły."))
        self.assertIsNone(suggest_asf_rate(collect_asf_examples(matches, {"R2": "duplicate"}), row, "C0", reason))
        matches["C2"] = ("FORMAT_PRZYJETY", [{**second, "rate": 0}], "")
        self.assertIsNone(suggest_asf_rate(collect_asf_examples(matches, {}), row, "C0", reason))

    def test_allianz_package_examples_preserve_the_exact_set_of_risks(self):
        oc = {"id": "R1", "source_type": "ASF", "insurer": "ALLIANZ", "agent": "Ola",
              "profile": "", "risk_code": "100", "risk_name": "OC", "group": "", "type": "Nowa",
              "note": "", "inkaso": 100, "rate": 12, "sheet": "ASF", "file": "first.xlsx", "file_sha256": "first", "row": 1}
        ac = {**oc, "id": "R2", "risk_code": "112", "risk_name": "AC", "rate": 15, "row": 2}
        second_oc = {**oc, "id": "R3", "row": 3}
        second_ac = {**ac, "id": "R4", "row": 4}
        examples = collect_asf_examples({"C1": ("DOKLADNE", [oc, ac], ""),
                                         "C2": ("DOKLADNE", [second_oc, second_ac], "")}, {})
        suggestion = suggest_asf_rate(examples, oc, "C3", ALLIANZ_PACKAGE_RATE_GAP, [oc, ac])
        self.assertEqual(suggestion[1]["rate"], 12)
        self.assertIsNone(suggest_asf_rate(examples, oc, "C3", ALLIANZ_PACKAGE_RATE_GAP, [oc]))
        extra = {**oc, "risk_code": "118", "risk_name": "Ochrona Prawna"}
        self.assertIsNone(suggest_asf_rate(examples, oc, "C3", ALLIANZ_PACKAGE_RATE_GAP, [oc, ac, extra]))

    def test_a_report_row_cannot_be_certainly_matched_to_two_policies(self):
        policies = [
            {"id": "P1", "insurer": "COMPENSA", "number": "22014-1849756"},
            {"id": "P2", "insurer": "COMPENSA", "number": "31000-1849756"},
        ]
        report = {"id": "R1", "insurer": "COMPENSA", "number": "1849756"}
        alternatives = {("COMPENSA", "1849756"): [report]}
        result = guarded_policy_matches(policies, {}, alternatives, {}, {"COMPENSA"})
        self.assertEqual(result["P1"][0], "DO_POTWIERDZENIA")
        self.assertEqual(result["P2"][0], "DO_POTWIERDZENIA")
        self.assertIn("kilku polis CRM", result["P1"][2])

    def test_identical_rows_in_different_reports_are_flagged_not_deduplicated(self):
        common = {"id": "R1", "source_type": "ASF", "insurer": "PZU", "number": "P1", "agent": "Ola",
                  "risk_code": "OC", "risk_name": "OC", "group": "Nowy biznes", "type": "", "contract_date": "2026-11-01",
                  "rate": 15, "commission": 25, "inkaso": 100, "note": "", "file": "a.xlsx"}
        second = {**common, "id": "R2", "file": "b.xlsx"}
        candidates = report_duplicate_candidates([common, second])
        self.assertEqual(set(candidates), {"R1", "R2"})
        self.assertEqual(candidates["R1"], candidates["R2"])
        self.assertEqual(len([common, second]), 2)  # candidates remain available for review

    def test_approved_pzu_trial_rates_use_explicit_package_and_risk(self):
        row = {'insurer': 'PZU', 'source_type': 'ASF', 'agent': 'Maciek', 'inkaso': 100,
               'risk_code': 'PZU Auto OC', 'risk_name': 'PZU Auto OC', 'group': 'Nowy biznes', 'type': '', 'note': ''}
        policy = {'issued': '2026-06-01'}
        self.assertEqual(pzu_2026_override(row, policy, 'existing', '')[1]['rate'], 10)
        row['group'] = 'Nowy biznes (pakiet)'
        self.assertEqual(pzu_2026_override(row, policy, None, 'Możliwy pakiet PZU: trzeba rozstrzygnąć tabelę OC+AC+NNW.')[1]['rate'], 15)
        row['risk_code'] = 'PZU Auto AC'
        self.assertEqual(pzu_2026_override(row, policy, 'existing', '')[1]['rate'], 15)
        row.update(risk_code='PZU Dom Assistance', risk_name='PZU Dom Assistance')
        dom_rule = pzu_2026_override(row, policy, 'existing', '')
        self.assertEqual(dom_rule[1]['rate'], 25)
        another_dom_risk = {**row, 'risk_code': 'PZU Dom OC', 'risk_name': 'PZU Dom OC',
                            'group': 'Nowy biznes', 'profile': 'Inny profil'}
        self.assertEqual(pzu_2026_override(another_dom_risk, policy, 'existing', ''), dom_rule)
        row.update(risk_name='')
        self.assertEqual(pzu_2026_override(row, policy, 'existing', '')[1]['rate'], 25)
        row.update(risk_code='PZU Doradca', risk_name='PZU Doradca, PZU Firma')
        self.assertEqual(pzu_2026_override(row, policy, 'existing', '')[1]['rate'], 25)
        row.update(risk_code='PZU Firma - ogień i inne żywioły', risk_name='PZU Firma - ogień i inne żywioły')
        self.assertIsNone(pzu_2026_override(row, policy, 'existing', ''))

    def test_pzu_trial_respects_dates_agent_and_unresolved_safeguards(self):
        row = {'insurer': 'PZU', 'source_type': 'ASF', 'agent': 'Maciek', 'inkaso': 100,
               'risk_code': 'PZU Auto OC', 'risk_name': 'PZU Auto OC', 'group': 'Nowy biznes', 'type': '', 'note': ''}
        policy = {'issued': '2026-09-30'}
        self.assertIsNotNone(pzu_2026_override(row, policy, 'existing', ''))
        for date in ('2026-05-31', '2026-10-01'):
            self.assertIsNone(pzu_2026_override(row, {'issued': date}, 'existing', ''))
        self.assertIsNone(pzu_2026_override({**row, 'agent': 'Ola'}, policy, 'existing', ''))
        self.assertIsNone(pzu_2026_override({**row, 'inkaso': 0}, policy, 'existing', ''))
        self.assertIsNone(pzu_2026_override({**row, 'inkaso': None}, policy, 'existing', ''))
        self.assertIsNone(pzu_2026_override({**row, 'note': 'KOREKTA'}, policy, 'existing', ''))
        self.assertIsNone(pzu_2026_override(row, policy, None, 'Brak stawki w słowniku'))

    def test_pzu_conflicting_sale_and_package_markers_skip_trial_rate(self):
        row = {'insurer': 'PZU', 'source_type': 'ASF', 'agent': 'Maciek', 'inkaso': 100,
               'risk_code': 'PZU Auto OC', 'risk_name': 'PZU Auto OC', 'profile': '', 'group': 'Nowy biznes',
               'type': 'Wznowienie aktywne', 'note': ''}
        policy = {'issued': '2026-07-01', 'product_group': 'Komunikacyjne'}
        self.assertIn('Sprzeczny rodzaj sprzedaży PZU', pzu_marker_conflict(row))
        self.assertIsNone(pzu_2026_override(row, policy, 'valid-rule', ''))
        self.assertIn('Sprzeczny rodzaj sprzedaży PZU', select_rule(row, policy, [row])[1])
        row.update(group='Pakiet', type='Bez pakietu')
        self.assertIn('Sprzeczne oznaczenia PZU', pzu_marker_conflict(row))
        self.assertIsNone(pzu_2026_override(row, policy, 'valid-rule', ''))


if __name__ == "__main__":
    unittest.main()
