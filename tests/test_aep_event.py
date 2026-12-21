from html import unescape
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest

from pipeline.site.build import ROOT, aep_events


class AEPEventTests(unittest.TestCase):
    def test_january_2026_archived_fixture_matches_brief(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for path in ("components/vintages.json", "data/reports/cms_aep_totals.json"):
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_bytes((ROOT / path).read_bytes())
            series = json.loads((ROOT / "components/data.json").read_bytes())["series"]
            labels = json.loads((ROOT / "pipeline/site/labels.json").read_bytes())
            aep_events(root, series, labels, [])
            path = "events/aep-2026/index.html"
            html = (root / path).read_text()
            def visible_cells(document):
                return [unescape(re.sub('<[^>]+>', '', cell)) for cell in
                        re.findall(r'<td[^>]*>(.*?)</td>', document, re.S)]
            self.assertEqual(visible_cells(html), visible_cells((ROOT/path).read_text()))
            table = html.split("<tbody>", 1)[1].split("</tbody>", 1)[0]
            rows = []
            for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", table):
                cells = [unescape(re.sub("<[^>]+>", "", cell))
                         for cell in re.findall(r"<td[^>]*>(.*?)</td>", tr)]
                rows.append(tuple(cells[:4]))
            self.assertEqual(rows, [
                (labels["cms:HUM"], "5,826,980", "6,831,685", "+1,004,705"),
                (labels["cms:UNH"], "10,294,376", "9,406,942", "-887,434"),
                (labels["cms:ELV"], "2,235,148", "1,926,784", "-308,364"),
                (labels["cms:CVS"], "4,196,591", "4,056,152", "-140,439"),
                (labels["cms:ALHC"], "234,749", "265,609", "+30,860"),
                (labels["cms:CNC"], "964,740", "964,941", "+201"),
            ])
            self.assertIn("no event receipt or original publication time is claimed", html)
            self.assertIn("monthly-enrollment-contract-january-2026.zip", html)
            self.assertIn("34,995,672", html)
