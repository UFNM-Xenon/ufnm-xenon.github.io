from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
import unittest

from pipeline.site.build import BAD_HTML, ROOT, build, canonical_series, receipts, score_row


class SiteTests(unittest.TestCase):
    def test_betmgm_aliases_resolve_to_current_labels(self):
        self.assertEqual(canonical_series("igaming:MGM"), "igaming:BETMGM")
        self.assertEqual(canonical_series("sports:MGM"), "sports:BETMGM")

    def test_build_is_current_and_lint_clean(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            shutil.copytree(ROOT / "receipts", root / "receipts")
            (root / "components").mkdir()
            shutil.copyfile(ROOT / "components/data.json", root / "components/data.json")
            if (ROOT / "proofs").exists():
                shutil.copytree(ROOT / "proofs", root / "proofs")
            build(root)
            for path in root.rglob("index.html"):
                text = path.read_text()
                self.assertIsNone(BAD_HTML.search(text), path)
                self.assertEqual(text, (ROOT / path.relative_to(root)).read_text(), path)
            landing = (root / "components/index.html").read_text()
            self.assertIn("No receipts resolved yet", landing)
            self.assertNotIn("Taiwan", landing)
            self.assertIn("BetMGM (MGM/Entain JV)", landing)
            self.assertIn("No gain", (root / "components/company/elv/index.html").read_text())
            self.assertIn("Not backtested", (root / "components/company/cnc/index.html").read_text())

    def test_proposal_is_not_scored(self):
        forecast = next(item for item in receipts(ROOT) if item["id"] == "2026-12-draftkings-nj")
        columns, _ = score_row(forecast | {"proposed": True, "actual": {}})
        self.assertEqual(columns[6:9], ["—", "—", "—"])
        self.assertEqual(columns[-1], "Awaiting confirmation")
