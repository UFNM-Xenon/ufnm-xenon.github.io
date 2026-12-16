from decimal import Decimal
import unittest

from pipeline.site.backtest import compare


class BacktestTests(unittest.TestCase):
    def test_as_is_and_walk_errors_use_same_quarters_without_future_data(self):
        component = {
            "2025-12": {"value": 95, "first_seen_at": "2025-12-22T15:00:00Z"},
            "2026-03": {"value": 110, "first_seen_at": "2026-03-22T15:00:00Z"},
            "2026-06": {"value": 130, "first_seen_at": "2026-07-23T15:00:00Z"},
        }
        reported = {
            "2025-12": {"members": "90", "published_utc": "2026-01-24T15:00:00Z"},
            "2026-03": {"members": "120", "published_utc": "2026-04-24T15:00:00Z"},
            "2026-06": {"members": "140", "published_utc": "2026-07-23T15:00:00Z"},
        }
        self.assertEqual([(period, errors) for period, errors, *_ in compare(component, reported)],
                         [("2026-03", (Decimal(10) / 120, Decimal("0.25"), Decimal("0.125")))])
        reported["2025-12"]["published_utc"] = "2026-03-23T15:00:00Z"
        self.assertEqual(list(compare(component, reported)), [])
        reported["2025-12"]["published_utc"] = ""
        reported["2025-12"]["edgar_accepted_utc"] = "2026-01-24T15:00:00Z"
        self.assertEqual(list(compare(component, reported)), [])
