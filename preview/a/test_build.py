"""Regression checks for public receipt semantics in the isolated preview."""
import importlib.util
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("preview_a_build", Path(__file__).with_name("build.py"))
preview = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(preview)


class PreviewReceiptTests(unittest.TestCase):
    def setUp(self):
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        for folder in ("receipts", "components", "api/v1"):
            shutil.copytree(preview.ROOT / folder, self.root / folder)
        self.scoreboard = json.loads((self.root / "api/v1/scoreboard.json").read_text(encoding="utf-8"))

    def render(self):
        (self.root / "api/v1/scoreboard.json").write_text(json.dumps(self.scoreboard), encoding="utf-8")
        with patch.object(preview, "ROOT", self.root):
            return preview.current_home()

    def add_replacement(self):
        ident = "2026-12-humana-ma-v2"
        payload = {"schema_version": "receipt/2", "company": {"name": "Humana"},
                   "kind": "nowcast_complete", "supersedes": "2026-12-humana-ma",
                   "target": {"definition": "Medicare Advantage membership", "period_end": "2026-12-31",
                              "expected_resolution_date": "2027-02-03"},
                   "estimate": {"point": "7194147.25", "unit": "members"}}
        (self.root / "receipts" / f"{ident}.json").write_text(json.dumps(payload), encoding="utf-8")
        original = next(row for row in self.scoreboard["receipts"] if row["company"] == "Humana")
        self.scoreboard["receipts"].append(original | {"id": ident, "headline": False,
            "status": "Pending · Superseded", "estimate": {"value": "7194147.25", "unit": "members"},
            "expected_resolution_date": "2027-02-03"})
        return ident

    def test_decimal_strings_and_structured_targets(self):
        self.add_replacement()
        html = self.render()
        self.assertIn("7,194,147.25", html)
        self.assertIn("December 31, 2026", html)
        self.assertIn("February 3, 2027", html)

    def test_replacement_is_current_not_the_scoring_headline(self):
        ident = self.add_replacement()
        html = self.render()
        self.assertIn(f'/components/receipts/{ident}/', html)
        self.assertNotIn('/components/receipts/2026-12-humana-ma/', html)
        self.assertEqual(html.count('<article class="sealed-call">'), 2)

    def test_resolved_headlines_change_all_resolution_copy(self):
        self.scoreboard["receipts"][0]["status"] = "Resolved"
        html = self.render()
        self.assertIn("1 headline receipt resolved", html)
        self.assertNotIn("No receipts resolved yet", html)
        self.assertNotIn("No accuracy record yet", html)


if __name__ == "__main__":
    unittest.main()
