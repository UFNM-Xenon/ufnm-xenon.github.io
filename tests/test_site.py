from collections import Counter, defaultdict
import csv
from datetime import datetime, timezone
from html import escape
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory
import unittest
from xml.etree import ElementTree

from pipeline.site.build import (BAD_HTML, DISCLAIMER, RECEIPT_FEED, ROOT, SCOREBOARD_JSON,
                                 build, canonical_series, lint_pages, live_calls, receipts, score_row, syndication)
from pipeline.site.nj_audit import licensee_aliases, normalize_licensee


def copy_backtest_inputs(root):
    (root / "data/reports").mkdir(parents=True)
    shutil.copyfile(ROOT / "data/reports/cms_backtest_actuals.csv", root / "data/reports/cms_backtest_actuals.csv")


class SiteTests(unittest.TestCase):
    def test_monthly_public_context_has_recent_sourced_data_and_stays_off_the_homepage(self):
        from pipeline.site.publish import canonical, renderer

        homepage = (ROOT / "index.html").read_text()
        self.assertIn('id="search-form"', homepage)
        self.assertNotIn('Monthly context', homepage)
        self.assertNotIn('/search/public/', homepage)
        design = renderer()
        script = (ROOT / "search/search.js").read_text()
        coverage = json.loads(re.search(r"^const publicCoverage = (.*);$", script, re.M)[1])
        self.assertEqual(coverage["0000027904"], ["airlines"])
        self.assertEqual(coverage["0000100885"], ["rail", "transit", "highway"])
        self.assertEqual(coverage["0000104169"], ["retail"])
        self.assertEqual(script, canonical(design.build_search(write=False)))

        for source, attribution, groups in (
            ("bls", "U.S. Bureau of Labor Statistics", {"macro", "retail"}),
            ("bts", "U.S. DOT, Bureau of Transportation Statistics", {"airlines", "rail", "transit", "highway"}),
        ):
            with self.subTest(source=source):
                payload = json.loads((ROOT / "search/public" / f"{source}.json").read_text())
                self.assertEqual(payload["schema_version"], 1)
                self.assertEqual(payload["attribution"], attribution)
                self.assertEqual(payload["scope_notice"],
                                 "U.S. monthly aggregate data, not company-reported results or a point-in-time archive.")
                snapshot = datetime.fromisoformat(payload["snapshot_at"])
                self.assertEqual(snapshot.tzinfo, timezone.utc)
                self.assertEqual({group for row in payload["series"].values() for group in row["groups"]}, groups)
                for series in payload["series"].values():
                    months = [point["month"] for point in series["observations"]]
                    self.assertEqual(months, sorted(set(months), reverse=True))
                    self.assertEqual(series["latest_month"], months[0])
                    self.assertLessEqual(0, (snapshot.date() - datetime.fromisoformat(months[0]).date()).days)
                    self.assertLess((snapshot.date() - datetime.fromisoformat(months[0]).date()).days, 180)
                    if source == "bts":
                        self.assertEqual(series["source_url"],
                                         "https://data.bts.gov/Research-and-Statistics/Monthly-Transportation-Statistics/crem-w557")
                    else:
                        self.assertTrue(series["source_url"].startswith("https://download.bls.gov/pub/time.series/"))

    def test_data_page_credits_the_cleared_sector_sources(self):
        page = (ROOT / "components/data/index.html").read_text()
        section = page.split('id="sector-sources"', 1)[1].split("</section>", 1)[0]
        self.assertIn('<a href="https://api.fdic.gov/banks/docs/">'
                      'FDIC BankFind Suite / Research Information System</a>', section)
        self.assertIn("Bank-subsidiary Call Report financials", section)
        self.assertIn("USDOT Airline Quarterly Financial Review", section)
        visible = re.sub(r"<[^>]+>", "", section)
        self.assertIn("Form 41", visible)
        self.assertIn("Quarterly (~50 days post-quarter)", visible)
        self.assertIn("Quarterly (~108 days post-quarter)", visible)
        self.assertIn('<a href="https://data.transportation.gov/Aviation/Airline-Quarterly-Financial-Review-Majors/evch-7vws">'
                      'Department of Transportation Office of the Assistant Secretary of Transportation for Aviation and International Affairs</a>',
                      section)
        self.assertIn("labeled carrier rows only", section.lower())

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

    def test_legacy_renderer_is_deterministic_and_lint_clean(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            shutil.copytree(ROOT / "receipts", root / "receipts")
            (root / "components").mkdir()
            shutil.copyfile(ROOT / "components/data.json", root / "components/data.json")
            copy_backtest_inputs(root)
            if (ROOT / "proofs").exists():
                shutil.copytree(ROOT / "proofs", root / "proofs")
            build(root)
            generated = {p.relative_to(root): p.read_text() for p in root.rglob('index.html')}
            build(root)
            self.assertEqual(generated, {p.relative_to(root): p.read_text() for p in root.rglob('index.html')})
            for path in root.rglob("index.html"):
                text = path.read_text()
                self.assertIsNone(BAD_HTML.search(text), path)
            landing = (root / "components/index.html").read_text()
            intro, live = landing.split("<h2>Live calls</h2>", 1)
            self.assertIn("Medicare publishes monthly enrollment files; we add up enrollment across Humana’s plans", intro)
            self.assertIn('<a href="/verify/">verify it</a>', intro)
            self.assertNotIn("<table>", intro)
            calls = live.split("</ul>", 1)[0]
            self.assertIn("/components/receipts/2026-12-humana-ma/", calls)
            self.assertIn("7,194,147 members. Expected report: February 2027", calls)
            self.assertIn("/components/receipts/2026-12-draftkings-nj/", calls)
            self.assertIn("$293.1M. Expected report: January 2027", calls)
            self.assertIn("No receipts resolved yet", landing)
            self.assertNotIn("Taiwan", landing)
            self.assertIn("BetMGM (MGM/Entain JV)", landing)
            self.assertIn("No gain", (root / "components/company/elv/index.html").read_text())
            self.assertIn("Not backtested", (root / "components/company/cnc/index.html").read_text())
            points = json.loads((root / "components/data.json").read_bytes())["series"]["cms:ELV"]
            point = points[0]
            chart_table = (root / "components/company/elv/index.html").read_text().split("</svg>", 1)[1]
            self.assertRegex(chart_table, rf'<td data-label="Period"><a [^>]+>{point["period"]}</a></td>')
            self.assertIn(f'>{point["value"]:,}</a>', chart_table)
            self.assertIn(f'href="{point["url"]}" title="Captured ', chart_table)
            methodology = (root / "components/methodology/index.html").read_text().split("Known failures and limits", 1)[1]
            self.assertTrue(methodology.startswith("</h2><p><strong>Elevance:</strong> No gain over the seasonal naive baseline"))
            self.assertLess(methodology.index("<strong>Centene:</strong> Not backtested"), methodology.index("NJ only"))
            for text in (landing, methodology):
                self.assertIn("State-level gross revenue for NJ only.", text)
                self.assertIn("Pennsylvania gaming data is excluded because written permission is required.", text)
                self.assertIn("Michigan gaming data is excluded because the regulator’s site blocks access.", text)
            self.assertIn("RW + CMS delta error", landing)
            for artifact in (RECEIPT_FEED, SCOREBOARD_JSON):
                self.assertIn(f'href="{artifact}"', landing)
                relative = artifact.lstrip("/")
                self.assertEqual((root / relative).read_bytes(), (ROOT / relative).read_bytes())

    def test_live_calls_use_pending_receipt_data(self):
        pending = {
            "id": "example", "company": "Example", "legacy": False, "status": None, "supersedes": None,
            "expected": "2027-01-08", "basis": "Issuer calendar",
            "target": {"definition": "Quarterly customers", "period_end": "2026-12-31"},
            "estimate": {"point": "1234", "unit": "customers"}, "actual": {}, "proposed": False, "void": False,
        }
        calls = live_calls([pending])
        self.assertIn('href="/components/receipts/example/"', calls)
        self.assertIn("Example — Quarterly customers (period ending December 31, 2026): "
                      "1,234 customers. Expected report: January 8, 2027", calls)
        non_pending = [pending | change for change in (
            {"void": True}, {"actual": {"value": "1235"}}, {"status": "superseded"}, {"proposed": True}
        )]
        self.assertEqual(live_calls(non_pending), "<h2>Live calls</h2><p>No pending calls.</p>")

        for prior in ("example", "example-v1"):
            with self.subTest(prior=prior):
                replacement = pending | {"id": "example-v2", "supersedes": prior}
                calls = live_calls([pending, replacement])
                self.assertIn('href="/components/receipts/example-v2/"', calls)
                self.assertNotIn('href="/components/receipts/example/"', calls)
                self.assertIn('href="/components/receipts/example/"', live_calls([pending, replacement | {"void": True}]))
                for status in ({"actual": {"value": "1235"}}, {"proposed": True}):
                    self.assertEqual(live_calls([pending, replacement | status]),
                                     "<h2>Live calls</h2><p>No pending calls.</p>")

    def test_syndication_only_publishes_confirmed_results(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "components").mkdir()
            shutil.copytree(ROOT / "receipts", root / "receipts")
            ident = "2026-12-humana-ma"
            resolution = root / "receipts/resolutions" / f"{ident}.json"
            resolution.parent.mkdir(exist_ok=True)
            payload = {
                "actual": {"value": "7200000", "unit": "members", "published_utc": "2027-02-10T13:00:00Z",
                           "source_url": "https://www.sec.gov/example", "snippet": "Private source excerpt"},
                "scores": {"abs_pct_error": "0.0008129", "interval_hit": None},
                "resolver": {"human_confirmed": False},
                "resolved_utc": "2027-02-10T14:00:00Z",
            }
            api = root / SCOREBOARD_JSON.lstrip("/")
            feed = root / RECEIPT_FEED.lstrip("/")
            digest = root / "components/digest/index.html"
            ns = {"a": "http://www.w3.org/2005/Atom"}

            for confirmed in (False, True):
                with self.subTest(confirmed=confirmed):
                    payload["resolver"]["human_confirmed"] = confirmed
                    resolution.write_text(json.dumps(payload))
                    syndication(root, receipts(root), {ident, "2026-12-draftkings-nj"})
                    record = next(r for r in json.loads(api.read_bytes())["receipts"] if r["id"] == ident)
                    self.assertEqual(record["status"], "Resolved" if confirmed else "Awaiting confirmation")
                    self.assertEqual("actual" in record, confirmed)
                    self.assertNotIn("interval_hit", record)
                    self.assertNotIn("Private source excerpt", api.read_text())
                    atom = ElementTree.parse(feed)
                    entry = next(e for e in atom.findall("a:entry", ns) if e.findtext("a:id", namespaces=ns) == record["url"])
                    self.assertIn(record["sha256"], entry.findtext("a:summary", namespaces=ns))
                    self.assertEqual(entry.findtext("a:published", namespaces=ns), record["timestamped_utc"])
                    self.assertEqual(entry.findtext("a:updated", namespaces=ns),
                                     payload["resolved_utc"] if confirmed else record["timestamped_utc"])
                    self.assertIn("Result confirmed" if confirmed else "Receipt timestamped", digest.read_text())
                    self.assertEqual("DraftKings" in digest.read_text(), not confirmed)

            revisions = root / "receipts/annotations" / ident
            revisions.mkdir()
            pending_ident = "2026-12-draftkings-nj"
            pending_revisions = revisions.parent / pending_ident
            pending_revisions.mkdir()
            for folder, receipt_id, stamp in ((revisions, ident, "2027-02-10T13:30:00Z"),
                                               (pending_revisions, pending_ident, "2027-01-20T12:00:00Z")):
                (folder / "000001.json").write_text(json.dumps(
                    {"receipt_id": receipt_id, "status": "void", "note": "Source scope changed", "annotated_utc": stamp}))
            syndication(root, receipts(root), {ident, pending_ident})
            self.assertEqual(ElementTree.parse(feed).findtext("a:entry/a:updated", namespaces=ns), payload["resolved_utc"])
            (revisions / "000002.json").write_text(json.dumps(
                {"receipt_id": ident, "note": "Scope decision confirmed", "annotated_utc": "2027-02-11T14:00:00Z"}))
            (revisions / "000003.json").write_text(json.dumps(
                {"receipt_id": ident, "note": "Earlier evidence added", "annotated_utc": "2027-02-10T13:30:00Z"}))
            syndication(root, receipts(root), {ident, pending_ident})
            atom = ElementTree.parse(feed)
            entries = atom.findall("a:entry", ns)
            self.assertEqual(len(entries), 2)
            for entry, stamp in zip(entries, ("2027-02-11T14:00:00Z", "2027-01-20T12:00:00Z")):
                self.assertEqual(entry.findtext("a:updated", namespaces=ns), stamp)
                self.assertTrue(entry.findtext("a:summary", namespaces=ns).startswith("Void"))
            self.assertEqual(atom.findtext("a:updated", namespaces=ns), "2027-02-11T14:00:00Z")

    def test_digest_uses_utc_week_for_offset_events(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "components").mkdir()
            shutil.copytree(ROOT / "receipts", root / "receipts")
            items = {item["company"]: item for item in receipts(root)}
            items["DraftKings"]["anchors"] = {"official_timestamp_utc": "2027-02-08T00:30:00+01:00"}
            items["Humana"]["actual"] = {
                "actual": {"value": "7200000", "unit": "members", "published_utc": "2027-02-07T20:00:00Z",
                           "source_url": "https://www.sec.gov/example"},
                "scores": {},
                "resolved_utc": "2027-02-07T23:30:00-02:00",
            }
            syndication(root, items.values(), {item["id"] for item in items.values()})
            digest = (root / "components/digest/index.html").read_text()
            self.assertIn("Week of 2027-02-08", digest)
            self.assertIn("Result confirmed:", digest)
            self.assertIn("Humana", digest)
            self.assertNotIn("DraftKings", digest)

    def test_proposal_is_not_scored(self):
        forecast = next(item for item in receipts(ROOT) if item["id"] == "2026-12-draftkings-nj")
        columns, _ = score_row(forecast | {"proposed": True, "actual": {}})
        self.assertEqual(columns[6:9], ["—", "—", "—"])
        self.assertEqual(columns[-1], "Awaiting confirmation")

    def test_nj_reconciliation_matches_vintages_and_extracted_rows(self):
        releases = json.loads((ROOT / "components/vintages.json").read_bytes())["releases"]
        archive = {(r["period"], v["artifact_sha256"]) for r in releases if r["source"] == "nj" for v in r["vintages"]}
        reports = ROOT / "data/reports"
        def key(row):
            return row["period"], row["metric"], row["sha256"]

        with (reports / "nj_original_digests.csv").open(newline="") as rows:
            audited = {(r["period"], r["sha256"]) for r in csv.DictReader(rows)
                       if r["vintage_status"] == "matched published vintage"}
        self.assertTrue(audited.issubset(archive))
        sums, counts = Counter(), Counter()
        aliases = licensee_aliases(ROOT)
        caesars_licensees = set()
        with (reports / "nj_brand_rows.csv").open(newline="") as rows:
            for row in csv.DictReader(rows):
                sums[key(row)] += int(row["gross_revenue_usd"])
                counts[key(row)] += 1
                metric, brand, licensee = row["metric"], row["brand"], row["licensee"]
                self.assertEqual(normalize_licensee(aliases, metric, brand, licensee), licensee)
                if (metric, brand) == ("sports", "Caesars Sportsbook"):
                    caesars_licensees.add(licensee)
        self.assertEqual(caesars_licensees, {"Monmouth", "CIENJ (Tropicana)"})
        self.assertEqual(set(counts), {(p, metric, digest) for p, digest in audited for metric in ("igaming", "sports")})
        with (reports / "nj_brand_reconciliation.csv").open(newline="") as rows:
            reconciliation = list(csv.DictReader(rows))
        self.assertCountEqual([key(row) for row in reconciliation], counts.keys())
        for row in reconciliation:
            self.assertEqual(counts[key(row)], int(row["row_count"]))
            self.assertEqual(sums[key(row)], int(row["parsed_usd"]))
            self.assertLessEqual(abs(sums[key(row)] - int(row["printed_usd"])), 1)

    def test_nj_extraction_aliases_preserve_distinct_licensees(self):
        aliases = licensee_aliases(ROOT)
        self.assertEqual({normalize_licensee(aliases, "sports", "Caesars Sportsbook", name)
                          for name in ("Monmouth", "Ca Monmouth", "Cae Monmouth")}, {"Monmouth"})
        self.assertEqual(normalize_licensee(aliases, "sports", "Caesars Sportsbook", "CIENJ (Tropicana)"),
                         "CIENJ (Tropicana)")
        self.assertEqual(normalize_licensee(aliases, "sports", "Prime", "n C CIENJ (Harrah's)"), "CIENJ (Harrah's)")

    def test_all_tracker_observations_and_receipt_inputs_link_to_archived_sources(self):
        def evidence(row):
            return row["url"], row["first_seen_at"], row["artifact_sha256"]

        class SourceLinks(HTMLParser):
            def __init__(self, html):
                super().__init__()
                self.sources = set()
                self.feed(html)

            def handle_starttag(self, tag, attrs):
                attrs = dict(attrs)
                if tag == 'a' and attrs.get('data-sha') and attrs.get('data-seen'):
                    self.sources.add((attrs['href'], attrs['data-seen'], attrs['data-sha']))

        vintages = json.loads((ROOT / "components/vintages.json").read_bytes())["releases"]
        archive = {(release["period"], *evidence(v)) for release in vintages for v in release["vintages"]}
        series = json.loads((ROOT / "components/data.json").read_bytes())["series"]
        for key, points in series.items():
            family, ticker = canonical_series(key).split(":")
            if family == "tw":
                continue
            for point in points:
                self.assertIn((point["period"], *evidence(point)), archive)
            # CMS full history moved to its own view. Company readouts show
            # the latest 24 months; the unchanged JSON retains every point.
            route = f'history/{ticker.lower()}' if family == 'cms' else f'components/company/{ticker.lower()}'
            links = SourceLinks((ROOT/route/'index.html').read_text()).sources
            for point in points if family == 'cms' else points[-24:]:
                self.assertIn(evidence(point), links, (key, point['period']))

        for path in (ROOT / "receipts").glob("*.json"):
            receipt = json.loads(path.read_bytes())
            html = (ROOT / f"components/receipts/{path.stem}/index.html").read_text()
            for point in receipt["inputs"]:
                if receipt.get("schema_version") == "receipt/2":
                    point = dict(point, first_seen_at=point["first_seen_utc"], artifact_sha256=point["file_sha256"])
                self.assertIn((point["period"], *evidence(point)), archive)
                self.assertIn(evidence(point), SourceLinks(html).sources)
            self.assertIn(f'data-copy-url="/receipts/{path.name}"', html)

    def test_tracker_numbers_have_a_link_or_tooltip(self):
        class NumberSources(HTMLParser):
            def __init__(self):
                super().__init__()
                self.stack = []
                self.unsourced = []

            def handle_starttag(self, tag, attrs):
                if tag not in {"br", "hr", "img", "input", "link", "meta"}:
                    self.stack.append((tag, dict(attrs)))

            def handle_endtag(self, tag):
                for i in range(len(self.stack) - 1, -1, -1):
                    if self.stack[i][0] == tag:
                        del self.stack[i:]
                        break

            def handle_data(self, data):
                if re.search(r"[0-9]", data) and not any(
                    attrs.get("title") or (tag == "a" and attrs.get("href")) or tag in {"script", "style", "nav", "svg", "option"}
                    or (attrs.get('data-derived') and attrs.get('data-source-url'))
                    or 'static' in attrs.get('class', '').split()
                    or (tag == 'code' and re.fullmatch('[a-f0-9]{64}', data.strip()))
                    for tag, attrs in self.stack
                ):
                    self.unsourced.append(data.strip())

        for folder in ("components", "receipts", "taiwan", "verify"):
            for path in (ROOT / folder).rglob("*.html"):
                parser = NumberSources()
                parser.feed(path.read_text())
                self.assertEqual(parser.unsourced, [], path)

    def test_latest_status_annotation_wins_without_replacing_older_notes(self):
        ident = "2026-12-draftkings-nj"
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            shutil.copytree(ROOT / "receipts", root / "receipts")
            revisions = root / "receipts/annotations" / ident
            revisions.mkdir()
            for rev, status, note in [(3, {}, "Follow-up note"), (2, {"status": "void"}, "CMS: scope error"),
                                      (1, {"status": "superseded"}, "Replacement issued")]:
                (revisions / f"{rev:06}.json").write_text(json.dumps(
                    {"receipt_id": ident, "note": note, "annotated_utc": f"2027-01-{rev:02}T00:00:00Z", **status}))
            receipt = next(item for item in receipts(root) if item["id"] == ident)
            columns, void = score_row(receipt)
            self.assertEqual(columns[-1], "Void")
            self.assertTrue(void)
            self.assertEqual(receipt["expected"], "2027-01")
            self.assertEqual([note["note"] for note in receipt["notes"]][1:],
                             ["Replacement issued", "CMS: scope error", "Follow-up note"])
            (root / "components").mkdir()
            shutil.copyfile(ROOT / "components/data.json", root / "components/data.json")
            copy_backtest_inputs(root)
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
