from copy import deepcopy
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from jsonschema import Draft7Validator, FormatChecker

from pipeline.receipts.draft_cms_change import CIKS, ROOT, draft, half_width, load, relabelled
from pipeline.site.publish import renderer

ISSUED, COMMIT = "2026-12-26T00:00:00Z", "0" * 40


class DraftCmsChangeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = load()
        cls.drafts = {ticker: draft(ticker, "2026Q4", ISSUED, COMMIT, cls.data) for ticker in CIKS}

    def test_every_draft_is_valid_and_adds_up_from_its_own_inputs(self):
        schema = json.loads((ROOT / "pipeline/receipts/receipt.schema.json").read_bytes())
        validator = Draft7Validator(schema, format_checker=FormatChecker())
        roster = {(row[0], row[2]) for row in json.loads((ROOT / "search/index.json").read_bytes())}
        for ticker, payload in self.drafts.items():
            with self.subTest(ticker=ticker):
                validator.validate(payload)
                self.assertIn((ticker, payload["company"]["cik"]), roster)
                reported, start, end, *moved = [int(row["value"]) for row in payload["inputs"]]
                point = int(payload["estimate"]["point"])
                self.assertEqual(reported + end - start - sum(moved), point)
                interval = payload["estimate"]["interval"]
                self.assertTrue(int(interval["low"]) < point < int(interval["high"]))

    def test_a_relabelled_contract_is_not_counted_as_growth(self):
        cvs = self.drafts["CVS"]
        self.assertEqual("cms_relabelled_contract:H5580", cvs["inputs"][3]["source_id"])
        self.assertTrue(any("not counted as growth" in text for text in cvs["caveats"]))
        self.assertTrue(all(len(payload["inputs"]) == 3 for ticker, payload in self.drafts.items() if ticker != "CVS"))
        moves = relabelled("CVS", "2026-09", "2026-12", self.data["parent_map"], self.data["reports"])
        self.assertEqual(["H5580"], [move["contract"] for move in moves])

    def test_relabels_need_a_published_count(self):
        parents = [{"contract_number": "H1", "ticker": "X", "valid_from": "2026-12", "valid_to": "2026-12"}]
        row = {"contract_number": "H1", "previous_parent": "Old", "current_parent": "New", "previous_members": "20", "current_members": ""}
        with self.assertRaisesRegex(ValueError, "review by hand"):
            relabelled("X", "2026-11", "2026-12", parents, lambda period: [row])
        new = {**row, "previous_parent": "", "current_members": "500"}
        self.assertEqual([], relabelled("X", "2026-11", "2026-12", parents, lambda period: [new]))

    def test_the_first_humana_call_stays_the_headline(self):
        humana = self.drafts["HUM"]
        self.assertEqual(("2", "2026-12-humana-ma"), (humana["version"], humana["supersedes"]))
        self.assertEqual("earliest_version_per_target", humana["scoring_rule"]["headline_version_rule"])

    def test_the_range_uses_only_past_same_quarters(self):
        width, sampled = half_width(self.data["sensitivity"], "2026Q4")
        self.assertEqual(11, len(sampled))
        self.assertNotIn("ALHC", sampled)
        self.assertIn("0 of them from this company", " ".join(self.drafts["ALHC"]["caveats"]))
        with self.assertRaisesRegex(ValueError, "Too few"):
            half_width(self.data["sensitivity"], "2024Q4")

    def test_drafts_cannot_be_written_inside_the_public_repository(self):
        command = [sys.executable, str(ROOT / "pipeline/receipts/draft_cms_change.py"), "2026Q4", "--output"]
        result = subprocess.run([*command, str(ROOT / "receipts")], capture_output=True, text=True)
        self.assertNotEqual(0, result.returncode)
        self.assertIn("outside the public repository", result.stderr)
        with TemporaryDirectory() as folder:
            subprocess.run([*command, folder], check=True, capture_output=True)
            self.assertEqual(5, len(list(Path(folder).glob("*.json"))))

    def test_the_call_page_shows_the_arithmetic_and_refuses_a_mismatch(self):
        design, payload = renderer(), self.drafts["CVS"]
        ident, stamp = payload["receipt_id"], "2027-01-02T00:00:00Z"
        row = {"id": ident, "company": payload["company"]["name"], "status": "Pending", "headline": True, "sha256": "a" * 64,
               "kind": "Nowcast (all months observed)", "estimate": {"value": payload["estimate"]["point"], "unit": "members"}}
        anchors = {"official_timestamp_utc": stamp, "rfc3161": [
            {"tsa": "freetsa", "gen_time_utc": stamp, "tsr": f"receipts/{ident}.freetsa.tsr"}]}
        _, page = design.receipt_v2(f"components/receipts/{ident}", row, payload, anchors, "")
        for text in ("80%", "The range is provisional", "H5580 relabelled by CMS, not growth", "Cannot yet be scored",
                     f"{int(payload['estimate']['point']):,}", "First version."):
            self.assertIn(text, page)
        changed = deepcopy(payload)
        changed["estimate"]["point"] = str(int(changed["estimate"]["point"]) + 1)
        with self.assertRaisesRegex(ValueError, "does not follow from its sealed inputs"):
            design.receipt_v2(f"components/receipts/{ident}", row, changed, anchors, "")


if __name__ == "__main__":
    unittest.main()
