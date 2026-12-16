import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
import unittest

from pipeline.site.build import BAD_HTML, DISCLAIMER, ROOT, build, canonical_series, lint_pages, receipts, score_row


class SiteTests(unittest.TestCase):
    def test_tracker_pages_use_the_standard_disclaimer(self):
        lint_pages(ROOT, tracker_only=True)
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            for text in ("Public data. No investment advice.", DISCLAIMER + DISCLAIMER):
                (root / "index.html").write_text(f"<footer>{text}</footer>")
                with self.assertRaisesRegex(ValueError, "index.html: expected one standard investment disclaimer"):
                    lint_pages(root)
            (root / "index.html").write_text(f"<footer>{DISCLAIMER}</footer><script>{DISCLAIMER}</script>")
            lint_pages(root)
            (root / "index.html").write_text("<footer>Legacy pilot copy</footer>")
            lint_pages(root, tracker_only=True)
            with self.assertRaisesRegex(ValueError, "index.html: expected one standard investment disclaimer"):
                lint_pages(root)

    def test_lints_visible_tokens_but_not_snapshot_metadata(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            page = root / "index.html"
            for token in ("nu&#108;l", "None", "NaN", "Unverified"):
                with self.subTest(token=token):
                    page.write_text(f"<p>{token}</p><footer>{DISCLAIMER}</footer>")
                    with self.assertRaisesRegex(ValueError, "index.html: prohibited visible token"):
                        lint_pages(root)
            page.write_text(f'<p><span data-record="unverified">Pending</span></p><footer>{DISCLAIMER}</footer>'
                            '<script>{"value":null}</script><style>span{display:none}</style>')
            lint_pages(root)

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
            points = json.loads((root / "components/data.json").read_bytes())["series"]["cms:ELV"]
            point = points[0]
            chart_table = (root / "components/company/elv/index.html").read_text().split("</svg>", 1)[1]
            self.assertIn(f'<td data-label="Period">{point["period"]}</td>', chart_table)
            self.assertIn(f'>{point["value"]:,}</a>', chart_table)
            self.assertIn(f'href="{point["url"]}" title="Captured ', chart_table)
            methodology = (root / "components/methodology/index.html").read_text().split("Known failures and limits", 1)[1]
            self.assertTrue(methodology.startswith("</h2><p><strong>Elevance:</strong> No gain over the seasonal naive baseline"))
            self.assertLess(methodology.index("<strong>Centene:</strong> Not backtested"), methodology.index("NJ only"))

    def test_proposal_is_not_scored(self):
        forecast = next(item for item in receipts(ROOT) if item["id"] == "2026-12-draftkings-nj")
        columns, _ = score_row(forecast | {"proposed": True, "actual": {}})
        self.assertEqual(columns[6:9], ["—", "—", "—"])
        self.assertEqual(columns[-1], "Awaiting confirmation")

    def test_latest_status_annotation_wins_without_replacing_older_notes(self):
        ident = "2026-12-draftkings-nj"
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            shutil.copytree(ROOT / "receipts", root / "receipts")
            revisions = root / "receipts/annotations" / ident
            revisions.mkdir()
            for rev, status, note in [(3, {}, "Follow-up note"), (2, {"status": "void"}, "CMS: scope error"),
                                      (1, {"status": "superseded"}, "Replacement issued")]:
                (revisions / f"{rev:06}.json").write_text(json.dumps({"receipt_id": ident, "note": note, **status}))
            receipt = next(item for item in receipts(root) if item["id"] == ident)
            columns, void = score_row(receipt)
            self.assertEqual(columns[-1], "Void")
            self.assertTrue(void)
            self.assertEqual(receipt["expected"], "2027-01")
            self.assertEqual([note["note"] for note in receipt["notes"]][1:],
                             ["Replacement issued", "CMS: scope error", "Follow-up note"])
            (root / "components").mkdir()
            shutil.copyfile(ROOT / "components/data.json", root / "components/data.json")
            build(root)
            self.assertIn("CMS: scope error", (root / f"components/receipts/{ident}/index.html").read_text())

    def test_raw_keys_still_fail_html_lint(self):
        for key in ("cms:HUM", "cms_ma:HUM", "igaming:BETMGM", "sports:DKNG", "tw:2330", "kind:forecast_partial"):
            with self.subTest(key=key):
                self.assertIsNotNone(BAD_HTML.search(f"<td>{key}</td>"))

    def test_rejects_revision_for_a_different_receipt(self):
        ident = "2026-12-draftkings-nj"
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            shutil.copytree(ROOT / "receipts", root / "receipts")
            revisions = root / "receipts/annotations" / ident
            revisions.mkdir()
            (revisions / "000001.json").write_text('{"receipt_id":"2026-12-humana-ma","status":"void","note":"Wrong receipt"}')
            with self.assertRaisesRegex(ValueError, f"Annotation receipt_id does not match {ident}"):
                list(receipts(root))
