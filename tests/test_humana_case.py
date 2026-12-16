import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
import unittest
from xml.etree import ElementTree

from pipeline.site.build import ROOT, humana_case, receipts


class HumanaCaseTests(unittest.TestCase):
    def test_pending_and_confirmed_rendering(self):
        ident = "2026-12-humana-ma"
        with TemporaryDirectory() as directory:
            root = Path(directory)
            shutil.copytree(ROOT / "receipts", root / "receipts")
            points = json.loads((ROOT / "components/data.json").read_bytes())["series"]["cms:HUM"]
            grouped = {"HUM": ("Humana", "CMS", [("Medicare Advantage enrollment", points)])}
            path = root / "case/humana-q4-2026/index.html"
            item = next(i for i in receipts(root) if i["id"] == ident)
            self.assertFalse(item["actual"])
            humana_case(root, [item], grouped, {})
            pending = path.read_text()
            self.assertIn("Pending. Expected around", pending)
            self.assertIn(f'href="/receipts/annotations/{ident}.json"', pending)
            self.assertIn(f'href="/receipts/{ident}.sha256"', pending)
            self.assertIn(f'href="/receipts/{ident}.digicert.tsr"', pending)
            self.assertIn('r="5" fill="#8b2500"', pending)
            self.assertIn("7,194,147", pending)
            self.assertNotIn("Reported actual:", pending)
            chart = ElementTree.fromstring("<svg" + pending.split("<svg", 1)[1].split("</svg>", 1)[0] + "</svg>")
            halo = chart.find("circle")
            self.assertEqual(halo.get("class"), "chart-decoration")
            self.assertIn(".chart-decoration{pointer-events:none}", (ROOT / "components/tracker.css").read_text())
            november, december = chart.findall("a")[-2:]
            for marker, period in ((november, "2026-11"), (december, "2026-12")):
                self.assertTrue(marker.find("title").text.startswith(period))
                self.assertEqual(marker.get("href"), next(p["url"] for p in points if p["period"] == period))
                self.assertEqual(marker.find("circle").get("class"), "chart-decoration")
                self.assertEqual(marker.find("rect").get("pointer-events"), "all")
            nov_hit, dec_hit = november.find("rect"), december.find("rect")
            self.assertLessEqual(float(nov_hit.get("x")) + float(nov_hit.get("width")),
                                 float(dec_hit.get("x")) + 1e-6)

            resolutions = root / "receipts/resolutions"
            resolutions.mkdir(exist_ok=True)
            payload = {
                "actual": {"value": "7200000", "unit": "members", "published_utc": "2027-02-10T13:00:00Z",
                           "source_url": "https://www.sec.gov/example", "snippet": "Medicare Advantage: 7,200,000"},
                "scores": {"abs_pct_error": "0.0008129", "interval_hit": None},
                "resolver": {"human_confirmed": False},
            }
            resolution = resolutions / f"{ident}.json"
            resolution.write_text(json.dumps(payload))
            humana_case(root, receipts(root), grouped, {})
            self.assertEqual(path.read_text(), pending)

            payload["resolver"]["human_confirmed"] = True
            resolution.write_text(json.dumps(payload))
            humana_case(root, receipts(root), grouped, {})
            result = path.read_text()
            self.assertNotIn("Pending. Expected around", result)
            self.assertIn('>7,200,000</a>', result)
            self.assertIn(">0.08%</a>", result)
            self.assertIn(">Medicare Advantage: 7,200,000</a>", result)
            self.assertIn("The sealed receipt did not issue an interval", result)
