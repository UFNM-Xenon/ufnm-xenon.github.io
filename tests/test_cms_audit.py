import csv
from pathlib import Path
import unittest

from pipeline.site.cms_audit import check_contracts, check_latest


ROOT = Path(__file__).resolve().parents[1]


class CMSAuditTests(unittest.TestCase):
    def test_latest_published_cms_vintage_has_no_unreviewed_large_candidates(self):
        check_latest(ROOT)

    def test_exclusions_are_explicit_and_not_permanent(self):
        with (ROOT / "data/cms_parent_map.csv").open(newline="", encoding="utf-8") as f:
            mapping = list(csv.DictReader(f))
        rows = [
            {"contract_number": "H3219", "parent": "Allina Health and Aetna Insurance Holding Company", "members": 57131},
            {"contract_number": "H8947", "parent": "West Virginia United Health System, Inc.", "members": 13032},
        ]
        period = "2026-12"
        check_contracts(period, rows, mapping)
        with self.assertRaisesRegex(ValueError, r"Unmapped CMS contracts: H3219 .*H8947"):
            check_contracts(period, rows, [row for row in mapping if row["ticker"] != "EXCLUDE"])
        changed_parent = [dict(rows[0], parent="Aetna Inc."), rows[1]]
        with self.assertRaisesRegex(ValueError, "CMS mapping needs review"):
            check_contracts(period, changed_parent, mapping)
