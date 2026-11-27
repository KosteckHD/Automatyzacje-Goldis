from decimal import Decimal
import datetime as dt
import unittest

from goldis_commissions.engine import alternative_keys, agent, brand, normalized_number, pzu_2026_override, rate_status, reverse_audit


class EngineRulesTests(unittest.TestCase):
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
        self.assertEqual(pzu_2026_override(row, policy, 'existing', '')[1]['rate'], 25)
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


if __name__ == "__main__":
    unittest.main()
