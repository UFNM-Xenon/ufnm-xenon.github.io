import json
import unittest

from pipeline.site.cms_delta_backtest import ROOT, available, compare, summarise


def row(quarter, actual, cms, accepted):
    return {"ticker": "X", "quarter": quarter, "actual_members": actual, "cms_members": cms, "sec_accepted_at_utc": accepted}


class CmsDeltaBacktestTests(unittest.TestCase):
    prior = row("2025Q4", 100, 120, "2026-02-10T12:00:00Z")

    def test_constant_definition_gap_cancels_in_the_change_method(self):
        [scored] = compare([self.prior, row("2026Q1", 150, 170, "2026-04-29T12:00:00Z")], 15)
        self.assertEqual(0, scored["errors"]["last_plus_cms_change"])
        self.assertGreater(scored["errors"]["cms_level"], 0)

    def test_quarters_reported_before_the_assumed_date_are_excluded(self):
        early = row("2026Q1", 150, 170, "2026-04-14T12:00:00Z")
        self.assertEqual([], compare([self.prior, early], 15))
        late_prior = {**self.prior, "sec_accepted_at_utc": "2026-04-20T12:00:00Z"}
        self.assertEqual([], compare([late_prior, row("2026Q1", 150, 170, "2026-04-29T12:00:00Z")], 15))

    def test_missing_actuals_are_not_imputed(self):
        self.assertEqual([], compare([{**self.prior, "actual_members": None}, row("2026Q1", 150, 170, "2026-04-29T12:00:00Z")], 15))
        self.assertEqual("2026-04-15", available("2026Q1", 15).date().isoformat())

    def test_archived_data_supports_the_change_method_in_both_groups(self):
        summary = summarise(compare(json.loads((ROOT/"data/cms-sensitivity.json").read_text())["rows"], 15))
        for group in summary.values():
            self.assertLess(group["mape_pct"]["last_plus_cms_change"], group["mape_pct"]["last_reported"])
            self.assertGreater(2 * group["wins_vs_last_reported"], group["n"])


if __name__ == "__main__":
    unittest.main()
