"""Render the component tracker from the published archive, without network access."""
import argparse
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from html import escape
from html.parser import HTMLParser
from pathlib import Path
import json
import re
from statistics import median
from urllib.parse import urlparse
from xml.etree import ElementTree

if __package__:
    from .backtest import archived_comparisons
else:
    from backtest import archived_comparisons

ROOT = Path(__file__).resolve().parents[2]
REPO = "https://github.com/UFNM-Xenon/ufnm-xenon.github.io"
SITE = "https://ufnm-xenon.github.io"
RECEIPT_FEED = "/components/feed.xml"
SCOREBOARD_JSON = "/api/v1/scoreboard.json"
DISCLAIMER = "Experimental research. Not investment advice."
NJ_LIMIT = "State-level gross revenue for NJ only. Not company-reported net revenue."
GAMING_ACCESS_LIMIT = ("Pennsylvania gaming data is excluded because written permission is required. "
                       "Michigan gaming data is excluded because the regulator’s site blocks access.")
AUDIT_LOG = REPO + "/blob/main/docs/verification-log.md"
KINDS = {
    "nowcast_complete": "Nowcast (all months observed)",
    "forecast_partial": "Forecast (some months projected)",
    "directional": "Directional call",
    "observation": "Timestamped observation",
}
STATUSES = {
    "ELV": "No gain over the seasonal naive baseline in the brief’s diagnostic. Three continuing contracts account for most of the December 2025 to January 2026 CMS drop, without a change in their reported parent. This does not explain the backtest result; the treatment of dual-eligible members in issuer filings remains unresolved.",
    "CNC": "Not backtested: the reported Medicare membership row includes Medicare Supplement and Applicable Integrated Plans, not just Medicare Advantage. Prescription Drug Plan membership is listed separately.",
    "DKNG": "The split-model update is not issued: older state reports group revenue by licensee, not by brand. The archive does not support a 36-month DraftKings iGaming error history or a consistently defined sportsbook hold series.",
}
BAD_HTML = re.compile(r"(?i:\b(?:null|unverified|NaN|None|proprietary|alpha|edge|guaranteed)\b|predicts the stock)"
                      r"|\b(?:cms_ma|cms|igaming|sports):[A-Z][A-Z0-9]*\b|\btw:[0-9]+\b|\bkind:[a-z_]+\b")
RAW_TEXT_TOKEN = re.compile(r"\b(?:null|None|NaN)\b", re.I)
COLUMNS = ("Receipt", "Company", "Target", "Kind", "Estimate", "80% range", "Actual", "Error",
           "In range?", "Timestamped", "Status")


def read(path, default=None):
    return json.loads(path.read_bytes()) if path.is_file() else default


def h(value):
    return escape(str(value), quote=True)


def link(url, label, title=""):
    if not url.startswith("/") and (urlparse(url).scheme != "https" or not urlparse(url).netloc):
        raise ValueError(f"Unsupported link: {url}")
    return f'<a href="{h(url)}" title="{h(title)}">{h(label)}</a>' if title else f'<a href="{h(url)}">{h(label)}</a>'


def explain(label, title):
    return f'<span title="{h(title)}">{h(label)}</span>'


def status_notice(ticker):
    text = STATUSES[ticker]
    if ticker == "ELV":
        claim = "Three continuing contracts account for most of the December 2025 to January 2026 CMS drop"
        return h(text).replace(claim, link(AUDIT_LOG + "#elevance-and-centene-filings", claim))
    if ticker == "DKNG":
        return h(text).replace("36-month DraftKings iGaming error history",
                               link(AUDIT_LOG + "#nj-draftkings", "36-month DraftKings iGaming error history"))
    return h(text)


def utc(stamp):
    return datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def provenance(point, label):
    title = f"Captured {utc(point['first_seen_at'])} · SHA-256 {point['artifact_sha256']}"
    return link(point["url"], label, title)


def number(value, unit=""):
    if value is None:
        return "—"
    value = Decimal(value)
    if unit.lower() == "usd":
        return f"${value / 1000000:,.1f}M"
    return f"{value:,}"


def canonical_series(key):
    family, ticker = key.split(":")
    return f'{"cms" if family == "cms_ma" else family}:{"BETMGM" if ticker == "MGM" else ticker}'


def table(columns, rows):
    headings = "".join(f'<th scope="col">{link("/components/methodology/#intervals", col) if col == "80% range" else h(col)}</th>'
                       for col in columns)
    body = ""
    for values, void in rows:
        cells = "".join(f'<td data-label="{h(col)}">{value}</td>' for col, value in zip(columns, values))
        body += f'<tr class="{"void" if void else "table-row"}">{cells}</tr>'
    return f"<table><thead><tr>{headings}</tr></thead><tbody>{body}</tbody></table>"


def page(root, route, title, content):
    output = root / route.strip("/") / "index.html"
    html = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{h(title)} · Component Tracker</title><link rel="icon" href="/favicon.ico"><link rel="stylesheet" href="/components/tracker.css"></head>
<body><header><a href="/components/">Component Tracker</a><a href="/components/methodology/">Methodology</a>
<a href="/components/data/">Data</a><a href="/verify/">Verify</a><a href="/">Research pilot</a></header>
<main><h1>{h(title)}</h1>{content}</main><footer>{DISCLAIMER}</footer></body></html>
"""
    if match := BAD_HTML.search(html):
        raise ValueError(f"{route}: prohibited public token {match[0]}")
    if len(html.encode()) > 300_000:
        raise ValueError(f"{route}: page-size violation")
    output.parent.mkdir(parents=True, exist_ok=True)
    if not output.exists() or output.read_text() != html:
        output.write_text(html, encoding="utf-8")


class PageText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ignored = None
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if self.ignored is None and tag in {"script", "style"}:
            self.ignored = tag

    def handle_endtag(self, tag):
        if tag == self.ignored:
            self.ignored = None

    def handle_data(self, data):
        if self.ignored is None:
            self.parts.append(data)


def lint_pages(root, *, tracker_only=False):
    for path in root.rglob("*.html"):
        if tracker_only and path.relative_to(root).parts[0] not in {"components", "events", "receipts", "taiwan", "verify"}:
            continue
        source = path.read_text(encoding="utf-8")
        parser = PageText()
        parser.feed(source)
        parser.close()
        visible = " ".join(parser.parts)
        if (visible.count(DISCLAIMER) != 1 or visible.lower().count("investment advice") != 1
                or "public data. no investment advice." in source.lower()):
            raise ValueError(f"{path.relative_to(root)}: expected one standard investment disclaimer")
        if match := RAW_TEXT_TOKEN.search(visible):
            raise ValueError(f"{path.relative_to(root)}: prohibited visible token {match[0]}")
        # A raw status placeholder is not publishable. In narrative research
        # prose, however, "unverified earliest release times" is a necessary
        # limitation, not a missing-value token.
        if any(part.strip().lower() == 'unverified' for part in parser.parts):
            raise ValueError(f"{path.relative_to(root)}: prohibited visible token unverified")


def receipts(root):
    for path in sorted((root / "receipts").glob("*.json")):
        ident = path.stem
        raw = read(path)
        annotations = root / "receipts/annotations"
        paths = [annotations / path.name, *sorted((annotations / ident).glob("[0-9][0-9][0-9][0-9][0-9][0-9].json"))]
        paths = [path for path in paths if path.is_file()]
        notes = [read(path) for path in paths]
        if any(note.get("receipt_id") != ident for note in notes):
            raise ValueError(f"Annotation receipt_id does not match {ident}")
        if any(note.get("status") == "void" and not note.get("note", "").strip() for note in notes):
            raise ValueError(f"Void annotation for {ident} needs a public reason")
        annotation_times = []
        for annotation, note in zip(paths, notes):
            stamp = note.get("annotated_utc")
            if stamp is None and annotation == annotations / path.name and "status" not in note:
                continue
            try:
                when = datetime.fromisoformat(stamp.replace("Z", "+00:00")) if isinstance(stamp, str) else None
            except ValueError:
                when = None
            if when is None or when.utcoffset() != timedelta(0):
                raise ValueError(f"Annotation {annotation.name} for {ident} needs an annotated_utc UTC timestamp")
            annotation_times.append(when)
        metadata = {key: value for note in notes for key, value in note.items()}
        status = next((note["status"] for note in reversed(notes) if "status" in note), None)
        anchors = read(root / "receipts/anchors" / path.name, {})
        resolution = read(root / "receipts/resolutions" / path.name, {})
        proposal = read(root / "proposals" / path.name, {})
        legacy = "schema_version" not in raw
        target = {} if legacy else raw["target"]
        expected_source = next(("/" + p.relative_to(root).as_posix() for p, note in reversed(list(zip(paths, notes)))
                                if "expected_resolution_date" in note), None)
        if target.get("expected_resolution_date"):
            expected_source = "/" + path.relative_to(root).as_posix()
        estimate = {"point": raw["value"], "unit": raw["unit"]} if legacy else raw.get("estimate", {})
        actual = resolution if resolution.get("resolver", {}).get("human_confirmed") is True else {}
        yield dict(id=ident, notes=notes, annotation_times=annotation_times, anchors=anchors, raw=raw, legacy=legacy, target=target,
                   company=raw["company"] if legacy else raw["company"]["name"],
                   kind=("forecast_partial" if "draftkings" in ident else "nowcast_complete") if legacy else raw["kind"],
                   estimate=estimate, expected=target.get("expected_resolution_date") or metadata.get("expected_resolution_date"),
                   expected_source=expected_source,
                   basis=target.get("expected_resolution_basis") or metadata.get("expected_resolution_basis"),
                   supersedes=raw.get("supersedes"), actual=actual, proposed=bool(proposal or resolution),
                   status=status, void=status == "void")


def receipt_url(item):
    return f"/components/receipts/{item['id']}/"


def receipt_status(item, superseded=False):
    status = ("Void" if item["void"] else "Resolved" if item["actual"] else
              "Awaiting confirmation" if item["proposed"] else "Pending")
    if (superseded or item["status"] == "superseded") and not item["void"]:
        status += " · Superseded"
    return status


def score_row(item, superseded=False):
    url = receipt_url(item)
    e = item["estimate"]
    interval = e.get("interval")
    resolved = item["actual"]
    scores = resolved.get("scores", {})
    actual = resolved.get("actual", {})
    timestamp = item["anchors"].get("official_timestamp_utc")
    status = receipt_status(item, superseded)
    company = item["company"]
    target = ("Quarter-end Medicare Advantage membership" if company == "Humana" else
              "Quarterly NJ online gaming and sportsbook gross revenue") if item["legacy"] else item["target"]["definition"]
    target = target if len(target) <= 60 else target[:59].rstrip() + "…"
    return ([
        link(url, item["id"]), h(company), h(target),
        f'<span class="tag">{h(KINDS[item["kind"]])}</span>',
        link(url, number(e["point"], e["unit"]), f'{e["point"]} {e["unit"]}') if e else "—",
        link(url, f'{number(interval["low"], e["unit"])} – {number(interval["high"], e["unit"])}',
             f'{interval["low"]} – {interval["high"]} {e["unit"]}') if interval else "—",
        link(actual["source_url"], number(actual["value"], actual["unit"]), actual["published_utc"]) if actual else "—",
        link(url, f'{Decimal(scores["abs_pct_error"]) * 100:.2f}%') if scores.get("abs_pct_error") is not None else "—",
        link(url, "✓ Yes" if scores["interval_hit"] else "✗ No") if scores.get("interval_hit") is not None else "—",
        link(url, timestamp) if timestamp else "Awaiting timestamp", status,
    ], item["void"])


def summary(items):
    resolved = [item for item in items if item["actual"] and not item["void"]]
    scores = [item["actual"]["scores"] for item in resolved]
    errors = [Decimal(s["abs_pct_error"]) for s in scores if s.get("abs_pct_error") is not None]
    hits = [s["interval_hit"] for s in scores if s.get("interval_hit") is not None]
    error_text = f"{median(errors) * 100:.2f}%" if errors else "not yet available"
    coverage = f"{sum(hits) / len(hits):.0%} vs 80% nominal" if hits else "not yet available"
    count = explain(f"{len(resolved)} resolved", "Count of confirmed, non-void headline receipts in this group")
    if errors:
        error_text = explain(error_text, "Median absolute percentage error across the scored headline receipts below")
    if hits:
        coverage = explain(coverage, "Fraction of headline receipts with scored intervals whose actual fell within the range")
    return f"<p>{count} · Median absolute error: {error_text} · Coverage: {coverage}</p>"


def backtest_gap(ticker, sector):
    if ticker == "CNC":
        return "No comparable MA-only reported actuals."
    if sector == "NJ DGE":
        return "The NJ revenue archive does not contain a comparable quarterly as-is model and baseline series."
    return "The archive does not establish a pre-release CMS capture and comparable current and prior issuer actuals with first-public times."


def comparison_section(grouped, comparisons, *, highlight_q1=False):
    rows = []
    for ticker, (label, sector, _) in grouped.items():
        company = link(f"/components/company/{ticker.lower()}/", label)
        quarters = comparisons.get(ticker, [])
        if not quarters:
            rows.append(([company, "—", "—", "—", "—", h(backtest_gap(ticker, sector))], False))
        for period, errors, actual, prior, current_cms, prior_cms in quarters:
            actual_link = link(actual["source_url"], period, f'Reported: {int(actual["members"]):,} members')
            if highlight_q1 and period.endswith("-03"):
                actual_link = f"<strong>{actual_link}</strong>"
            sources = " · ".join([provenance(current_cms, "Current CMS"), provenance(prior_cms, "Prior CMS"),
                                  link(prior["source_url"], "Prior issuer actual", f'{int(prior["members"]):,} members')])
            values = [explain(f"{error:.2%}", "Absolute percentage error using the sources in this row") for error in errors]
            rows.append(([company, actual_link, *values, sources], False))
    return ('<section id="quarterly-backtest"><h2>Quarterly baseline comparison</h2>'
            '<p>Absolute percentage error on the same eligible quarters. Dashes mean no eligible comparison, '
            'not zero error. This does not change the receipt scores. '
            + link(AUDIT_LOG + "#backtest-and-publication-timing", "Archived inputs and limits") + '.</p>'
            + table(("Company", "Quarter end / issuer actual", "CMS as-is error", "Random walk error",
                     "RW + CMS delta error", "Evidence or limitation"), rows) + "</section>")


def display_date(value):
    if len(value) == 7:
        return date.fromisoformat(value + "-01").strftime("%B %Y")
    parsed = date.fromisoformat(value)
    return f'{parsed:%B} {parsed.day}, {parsed.year}'


def superseded_id(prior, receipts_by_id):
    return prior.removesuffix("-v1") if prior not in receipts_by_id else prior


def live_calls(items):
    receipts_by_id = {item["id"]: item for item in items}
    replaced = {superseded_id(item["supersedes"], receipts_by_id) for item in receipts_by_id.values()
                if item["supersedes"] and not item["void"]}
    current = sorted((item for item in receipts_by_id.values()
                      if item["id"] not in replaced and receipt_status(item) == "Pending"),
                     key=lambda item: (item["company"] != "Humana", item["expected"] or "9999", item["id"]))
    rows = []
    for item in current:
        target = item["raw"]["target"] if item["legacy"] else item["target"]["definition"]
        period = item["raw"].get("target_period") if item["legacy"] else item["target"].get("period_end")
        if period:
            target += f' (period ending {display_date(period)})'
        estimate = item["estimate"]
        value = "Estimate not available"
        if estimate:
            unit = estimate["unit"]
            value = number(estimate["point"], unit)
            if unit.lower() != "usd":
                value += " " + unit
        timing = ("Expected report: " + display_date(item["expected"]) if item["expected"]
                  else "Report date not available")
        label = f'{item["company"]} — {target}: {value}. {timing}'
        rows.append(f'<li>{link(receipt_url(item), label, item["basis"] or "")}</li>')
    return "<h2>Live calls</h2>" + ("<ul>" + "".join(rows) + "</ul>" if rows else "<p>No pending calls.</p>")


def scoreboard(root, items, grouped, comparison):
    sections = []
    parents = {item["id"]: item for item in items}

    def headline(item):
        seen = {item["id"]}
        while (prior := item["supersedes"]) is not None:
            prior = superseded_id(prior, parents)
            if prior in seen or prior not in parents:
                raise ValueError(f"Invalid supersession for {item['id']}")
            seen.add(prior)
            item = parents[prior]
        return item["id"]

    sort = lambda i: (bool(i["actual"]), -datetime.fromisoformat(i["actual"]["resolved_utc"].replace("Z", "+00:00")).timestamp()
                      if i["actual"] else i["expected"] or "9999", i["id"])
    heads = [item for item in items if headline(item) == item["id"]]
    for kind, label in KINDS.items():
        group = sorted([i for i in heads if i["kind"] == kind], key=sort)
        if not group and kind not in {"nowcast_complete", "forecast_partial"}:
            continue
        sections.append(f"<section><h2>{h(label)}</h2>" + summary(group))
        sections.append(table(COLUMNS, [score_row(i) for i in group]) if group else "<p>No receipts in this group.</p>")
        for item in group:
            later = sorted([i for i in items if i["id"] != item["id"] and headline(i) == item["id"]], key=sort)
            if later:
                sections.append(f"<details><summary>Later versions of {h(item['company'])}</summary>"
                                + table(COLUMNS, [score_row(i, True) for i in later]) + "</details>")
        sections.append("</section>")
    companies = "".join(f'<article><h3>{link(f"/components/company/{ticker.lower()}/", label)}</h3>'
                        f'<p>{h(sector)}</p></article>' for ticker, (label, sector, _) in grouped.items())
    empty = ""
    if not any(i["actual"] and not i["void"] for i in items):
        empty = '<p class="notice">No receipts resolved yet.</p>'
    voids = sum(i["void"] for i in items)
    page(root, "components", "Component Tracker scoreboard",
         "<p>Medicare publishes monthly enrollment files; we add up enrollment across Humana’s plans to estimate "
         "how many Medicare Advantage members Humana will report. The tracker uses early public data like this "
         "to estimate company figures before they’re reported. We seal and timestamp each estimate in advance, "
         f'and anyone can {link("/verify/", "verify it")}. '
         "Once the company reports, we score the estimate against the actual figure.</p>"
         + live_calls(items) + empty + f"<p>{NJ_LIMIT} {GAMING_ACCESS_LIMIT}</p>"
         + "".join(sections) + (f'<p>{explain(f"Voided receipts: {voids}", "Count of void receipt versions on this scoreboard")}</p>'
                                if voids else "") + comparison
         + f'<p>{link("/components/digest/", "Weekly digest")} · {link(RECEIPT_FEED, "Receipt Atom feed")} · '
           f'{link(SCOREBOARD_JSON, "Scoreboard JSON API")}</p>'
         + '<h2>Company trackers</h2><div class="cards">' + companies + "</div>")
    return {item["id"] for item in heads}


def syndication(root, items, headline_ids):
    def event_time(stamp):
        return datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone(timezone.utc)

    records = []
    entries = []
    events = []
    for item in items:
        ident = item["id"]
        url = SITE + receipt_url(item)
        checksum = (root / "receipts" / f"{ident}.sha256").read_text().split()[0]
        estimate = item["estimate"]
        record = {
            "id": ident, "company": item["company"], "kind": KINDS[item["kind"]],
            "status": receipt_status(item, ident not in headline_ids), "headline": ident in headline_ids,
            "url": url, "sha256": checksum,
        }
        if estimate:
            record["estimate"] = {"value": estimate["point"], "unit": estimate["unit"]}
            if interval := estimate.get("interval"):
                record["estimate"]["interval"] = {key: interval[key] for key in ("low", "high")}
        if item["expected"] and not item["void"]:
            record["expected_resolution_date"] = item["expected"]
        if timestamp := item["anchors"].get("official_timestamp_utc"):
            record["timestamped_utc"] = utc(timestamp)
            events.append((event_time(record["timestamped_utc"]), ident, "Receipt timestamped", record))
        resolution = item["actual"]
        resolved_at = event_time(resolution["resolved_utc"]) if resolution else None
        if resolution and not item["void"]:
            actual = item["actual"]["actual"]
            record["actual"] = {key: actual[key] for key in ("value", "unit", "source_url", "published_utc")}
            record["resolved_utc"] = utc(resolution["resolved_utc"])
            events.append((resolved_at, ident, "Result confirmed", record))
            scores = item["actual"]["scores"]
            record.update({key: scores[key] for key in ("abs_pct_error", "interval_hit") if scores.get(key) is not None})
        if timestamp:
            update_times = [event_time(timestamp), *item["annotation_times"]]
            if resolved_at is not None:
                update_times.append(resolved_at)
            entries.append((max(update_times), ident, record))
        records.append(record)

    output = root / SCOREBOARD_JSON.lstrip("/")
    output.parent.mkdir(parents=True, exist_ok=True)
    payload = {"disclaimer": DISCLAIMER, "nj_limit": NJ_LIMIT, "scoreboard_url": SITE + "/components/", "receipts": records}
    output.write_text(json.dumps(payload, ensure_ascii=False, allow_nan=False, indent=2) + "\n", encoding="utf-8")

    entries.sort(key=lambda entry: entry[:2], reverse=True)
    atom_date = lambda stamp: stamp.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    feed = ElementTree.Element("feed", {"xmlns": "http://www.w3.org/2005/Atom"})
    feed_url = SITE + RECEIPT_FEED
    for name, value in (("id", feed_url), ("title", "Component Tracker receipts"), ("subtitle", DISCLAIMER),
                        ("updated", atom_date(entries[0][0]) if entries else "1970-01-01T00:00:00Z")):
        ElementTree.SubElement(feed, name).text = value
    ElementTree.SubElement(ElementTree.SubElement(feed, "author"), "name").text = "Component Tracker"
    ElementTree.SubElement(feed, "link", {"href": feed_url, "rel": "self"})
    ElementTree.SubElement(feed, "link", {"href": SITE + "/components/", "rel": "alternate"})
    for updated, ident, record in entries:
        entry = ElementTree.SubElement(feed, "entry")
        summary = f'{record["status"]} · SHA-256 {record["sha256"]}. {DISCLAIMER}'
        for name, value in (("id", record["url"]), ("title", f'{record["company"]}: {ident}'),
                            ("published", record["timestamped_utc"]), ("updated", atom_date(updated)), ("summary", summary)):
            ElementTree.SubElement(entry, name).text = value
        ElementTree.SubElement(entry, "link", {"href": record["url"], "rel": "alternate"})
    ElementTree.indent(feed)
    ElementTree.ElementTree(feed).write(root / RECEIPT_FEED.lstrip("/"), encoding="utf-8", xml_declaration=True)

    text = "<p>Latest UTC week with a recorded receipt timestamp or confirmed result.</p>"
    if events:
        events.sort(key=lambda event: event[:3], reverse=True)
        latest = events[0][0].date()
        monday = latest - timedelta(days=latest.weekday())
        text += f'<h2>{explain(f"Week of {monday}", "UTC week of the latest timestamp or confirmed result")}</h2><ul>'
        for timestamp, ident, event, record in events:
            if timestamp.date() < monday:
                break
            text += f'<li>{event}: {link(record["url"], record["company"] + " · " + ident)}</li>'
        text += "</ul>"
    else:
        text += "<p>No timestamped receipts yet.</p>"
    page(root, "components/digest", "Weekly scoreboard digest",
         text + f'<p>{link("/components/", "Full scoreboard")} · {link(RECEIPT_FEED, "Receipt Atom feed")}</p>')


def receipt_page(root, item, labels):
    raw = item["raw"]
    path = f"receipts/{item['id']}"
    checksum = (root / f"{path}.sha256").read_text()
    method = raw["method"] if item["legacy"] else raw["method"]["description"]
    payload_url = "/" + path + ".json"
    text = f'<p>{explain(method, "Method recorded in the downloadable receipt payload")}</p>'
    text += f'<p>{link("/" + path + ".sha256", "SHA-256: " + checksum.strip())}</p>'
    if item["company"] == "DraftKings":
        text = f'<p class="notice">{NJ_LIMIT} {status_notice("DKNG")}</p>' + text
    if item["status"] in {"void", "superseded"}:
        text += f'<p>Status: {h(item["status"].capitalize())}</p>'
    for note in item["notes"]:
        notice = link(note["public_mirror"], note["note"]) if note.get("public_mirror") else explain(note["note"], "Public receipt status annotation")
        text += f'<p class="notice">{notice}</p>'
    if item["expected"]:
        source = item["expected_source"]
        basis = explain(item["basis"], "Basis recorded in the linked receipt metadata") if item["basis"] else ""
        text += f'<p>Expected resolution: {link(source, item["expected"])}. {basis}</p>'
    e = item["estimate"]
    if e:
        text += f'<p>Estimate: {link("/" + path + ".json", number(e["point"], e["unit"]), str(e["point"]) + " " + e["unit"])}</p>'
    if e.get("interval"):
        r = e["interval"]
        text += f'<p>{link(payload_url, "80% range: " + number(r["low"], e["unit"]) + " – " + number(r["high"], e["unit"]))}</p>'
    anchors = item["anchors"]
    if anchors:
        text += f'<p>Official timestamp: {link("/receipts/anchors/" + item["id"] + ".json", anchors["official_timestamp_utc"])}</p><ul>'
        for stamp in anchors["rfc3161"]:
            text += f'<li>{link("/" + stamp["tsr"], stamp["tsa"] + " proof", stamp["gen_time_utc"])} · {link("/" + stamp["tsq"], "Request")}</li>'
        text += "</ul>"
    proof = f'{item["id"]}.json.ots'
    if (root / "proofs" / proof).exists():
        text += f'<p>{link("/proofs/" + proof, "OpenTimestamps Bitcoin attestation")}</p>'
    elif (root / "receipts" / proof).exists():
        text += f'<p>{link("/receipts/" + proof, "OpenTimestamps proof (pending Bitcoin confirmation)")}</p>'
    text += f'<p>{link("/verify/", "Verify this receipt")}</p><pre title="Command for the receipt linked above">python3 pipeline/receipts/verify.py {h(item["id"])}</pre>'
    actual = item["actual"].get("actual")
    if actual:
        text += f'<p>Actual: {link(actual["source_url"], number(actual["value"], actual["unit"]), actual["published_utc"])}</p>'
        if actual.get("snippet"):
            text += f'<blockquote>{link(actual["source_url"], actual["snippet"])}</blockquote>'
    elif item["proposed"]:
        text += "<p>Awaiting confirmation.</p>"
    payload = json.loads(json.dumps(raw))
    if not item["legacy"]:
        payload["series_ids"] = [labels[canonical_series(key)] for key in payload["series_ids"]]
        payload.pop("supersedes", None) if payload.get("supersedes") is None else None
        payload.pop("disclaimer", None)
    if raw.get("inputs"):
        text += "<h2>Source inputs</h2><ul>"
        for source in raw["inputs"]:
            source_point = source if item["legacy"] else {
                "url": source["url"], "first_seen_at": source["first_seen_utc"],
                "artifact_sha256": source["file_sha256"],
            }
            value = f'{source["period"]} · {number(source["value"], e.get("unit", ""))}'
            text += f'<li>{provenance(source_point, value)}</li>'
        text += "</ul>"
    text += f'<p>{link(payload_url, "Download exact payload")}</p><pre title="Fields from the downloadable receipt payload above">{h(json.dumps(payload, indent=2, ensure_ascii=False))}</pre>'
    page(root, receipt_url(item), f'{item["company"]} receipt', text)
    if not (root / path / "index.html").exists():
        page(root, path, f'{item["company"]} receipt',
             f'<p>{link(receipt_url(item), "Open the receipt, proofs and resolution status")}</p>')


def chart(points, highlight=""):
    values = [p["value"] for p in points]
    low, high = min(values), max(values)
    step = 584 / max(len(points) - 1, 1)
    xy = [(8 + 584 * t / max(len(points) - 1, 1), 150 - 140 * (p["value"] - low) / max(high - low, 1))
          for t, p in enumerate(points)]
    line = " ".join(f"{x:.2f},{y:.2f}" for x, y in xy)
    halo, dots = "", []
    hit_width = min(10, step)
    for p, (x, y) in zip(points, xy):
        selected = p["period"] == highlight
        if selected:
            halo = (f'<circle cx="{x:.2f}" cy="{y:.2f}" r="5" fill="#8b2500" '
                    'fill-opacity=".35" class="chart-decoration" aria-hidden="true"/>')
        hit = (f'<rect x="{x - hit_width / 2:.6f}" y="{y - 5:.2f}" width="{hit_width:.6f}" '
               'height="10" fill="transparent" pointer-events="all"/>') if highlight else ""
        decoration = ' class="chart-decoration"' if highlight else ""
        fill = "#8b2500" if selected else "#124f92"
        dots.append(f'<a href="{h(p["url"])}"><title>{h(p["period"])} · {p["value"]:,} · captured {utc(p["first_seen_at"])}</title>'
                    f'{hit}<circle cx="{x:.2f}" cy="{y:.2f}" r="2" fill="{fill}"{decoration}/></a>')
    return (f'<svg viewBox="0 0 600 160" aria-label="Source-linked monthly series">'
            f'<polyline points="{line}" fill-opacity="0" stroke="#124f92"/>{halo}{"".join(dots)}</svg>')


def company_page(root, ticker, label, sector, series, items, comparisons):
    text = f'<p>{h(ticker)} · {h(sector)}</p>'
    if sector == "NJ DGE":
        text += f'<p class="notice">{NJ_LIMIT}</p>'
    if ticker == "BETMGM":
        text += "<p>BetMGM is a joint venture; the tracker does not allocate revenue to either owner.</p>"
    if ticker in STATUSES:
        text += f'<p class="notice">{status_notice(ticker)}</p>'
    if ticker == "ELV":
        text += f'<p>{link(REPO + "/blob/main/docs/verification-log.md#elevance-and-centene-filings", "See the filing comparison and remaining checks")}</p>'
    if ticker == "CNC":
        text += f'<p>{link("https://www.sec.gov/Archives/edgar/data/1071739/000107173926000194/a20261027ex991pressrelease.htm", "Centene results release: membership footnote (4)")}</p>'
    for metric, points in series:
        if not points:
            continue
        unit = "USD" if sector == "NJ DGE" else "members"
        last = points[-1]
        stamp = provenance(last, last["period"])
        value = provenance(last, number(last["value"], unit))
        text += f'<h2>{h(metric)}</h2><p>Latest: {value} ({stamp})</p>'
        date = last["period"]
        y, m = map(int, date.split("-"))
        for name, prior_period in [("Month-on-month", f"{y - (m == 1):04d}-{(m - 2) % 12 + 1:02d}"),
                                   ("Year-on-year", f"{y-1:04d}-{m:02d}")]:
            prior = next((p for p in points if p["period"] == prior_period), None)
            if prior and prior["value"]:
                change = last["value"] - prior["value"]
                change_label = number(change, unit) + " (" + format(change / prior["value"], "+.1%") + ")"
                text += f'<p>{name}: {provenance(last, change_label)} '
                text += f'vs {provenance(prior, prior_period)}</p>'
        text += chart(points)
        history = [([provenance(point, point["period"]), provenance(point, ("$" if unit == "USD" else "") + number(point["value"]))],
                    False) for point in points]
        text += table(("Period", "Gross revenue (USD)" if unit == "USD" else "Members"), history)
    related = [i for i in items if i["company"] == label]
    if related:
        text += "<h2>Receipts</h2><ul>" + "".join(f'<li>{link(receipt_url(i), i["id"])}</li>' for i in related) + "</ul>"
    if ticker == "HUM" and any(i["id"] == "2026-12-humana-ma" for i in related):
        text += f'<p>{link("/case/humana-q4-2026/", "Humana case study")}</p>'
    gap = "" if comparisons else h(backtest_gap(ticker, sector)) + " "
    text += "<h2>Backtest</h2><p>" + gap + link("/components/methodology/#quarterly-backtest",
                                                "Quarterly baseline comparison") + "</p>"
    page(root, f"components/company/{ticker.lower()}", label, text)


def build(root, *, lint_all=False):
    labels = read(ROOT / "pipeline/site/labels.json")
    data = read(root / "components/data.json")
    grouped = {}
    component_series = {}
    for key, points in data["series"].items():
        family, ticker = canonical_series(key).split(":")
        if family == "tw":
            if key not in labels:
                raise ValueError(f"Missing label for {key}")
            continue
        component_series[f"{family}:{ticker}"] = points
        label = labels[f"{family}:{ticker}"]
        sector = "CMS" if family == "cms" else "NJ DGE"
        metric = {"cms": "Medicare Advantage enrollment", "igaming": "Online casino gross revenue",
                  "sports": "Online sportsbook gross revenue"}[family]
        grouped.setdefault(ticker, (label, sector, []))[2].append((metric, points))
    items = list(receipts(root))
    comparisons = archived_comparisons(root, component_series)
    humana_case(root, items, grouped, comparisons)
    comparison = comparison_section(grouped, comparisons)
    headline_ids = scoreboard(root, items, grouped, comparison)
    syndication(root, items, headline_ids)
    for item in items:
        receipt_page(root, item, labels)
    for ticker, (label, sector, series) in grouped.items():
        company_page(root, ticker, label, sector, series, items, comparisons.get(ticker))
    source_pages(root, comparison)
    aep_events(root, component_series, labels, items)
    lint_pages(root, tracker_only=not lint_all)


def aep_events(root, series, labels, items):
    totals = read(root / "data/reports/cms_aep_totals.json", {})
    cms = {key: {p["period"]: p for p in points} for key, points in series.items() if key.startswith("cms:")}
    if not totals:
        return
    archive = read(root / "components/vintages.json")["releases"]
    vintages = {(r["period"], v["artifact_sha256"]): v for r in archive if r["source"] == "cms" for v in r["vintages"]}
    for period, national in sorted(totals.items()):
        if not period.endswith("-01"):
            continue
        year = int(period[:4])
        dec, jan_prior, dec_prior = f"{year - 1}-12", f"{year - 1}-01", f"{year - 2}-12"
        prior = totals[dec]
        prior_source = vintages[(dec, prior["sha256"])]
        current_source = vintages[(period, national["sha256"])]
        rows = []
        for key, points in cms.items():
            before, after = points[dec], points[period]
            if (before["artifact_sha256"], after["artifact_sha256"]) != (prior["sha256"], national["sha256"]):
                raise ValueError(f"AEP national total and parent rollup use different CMS vintages: {period}")
            change = after["value"] - before["value"]
            old_share = before["value"] / prior["known_members"]
            new_share = after["value"] / national["known_members"]
            prior_change = "—"
            if dec_prior in points and jan_prior in points:
                older, newer = points[dec_prior], points[jan_prior]
                earlier_delta = newer["value"] - older["value"]
                prior_change = f'{provenance(newer, f"{earlier_delta:+,}")} vs {provenance(older, dec_prior)}'
            cells = [h(labels[key]), provenance(before, f'{before["value"]:,}'), provenance(after, f'{after["value"]:,}'),
                     provenance(after, f"{change:+,}"), provenance(after, f'{change / before["value"]:+.2%}'),
                     provenance(before, f"{old_share:.2%}"), provenance(after, f"{new_share:.2%}"),
                     provenance(after, f"{(new_share - old_share) * 100:+.2f} pp"), prior_change]
            rows.append((change, labels[key], after, cells))
        rows.sort(key=lambda row: (-abs(row[0]), row[1]))
        maximum = max([1, *(abs(row[0]) for row in rows)])
        bars = ""
        for i, (change, label, after, _) in enumerate(rows):
            y = 16 + 26 * i
            width = 115 * abs(change) / maximum
            x = 420 - width if change < 0 else 420
            bars += (f'<text x="12" y="{y + 14}">{h(label)}</text><a href="{h(after["url"])}">'
                     f'<title>{h(label)}: {change:+,} CMS members</title>'
                     f'<rect x="{x:.2f}" y="{y}" width="{width:.2f}" height="18" fill="#124f92"/></a>')
        chart = (f'<svg viewBox="0 0 560 {26 * len(rows) + 24}" role="img" '
                 'aria-label="Tracked insurers ranked by change magnitude. Exact values and sources follow.">'
                 f'<line x1="420" x2="420" y1="8" y2="{26 * len(rows) + 10}" stroke="#15243b"/>{bars}</svg>')
        receipt = next((i for i in items if i["id"] == f"{period}-cms-aep-observation-v1"
                        and i["anchors"].get("official_timestamp_utc") and not i["void"]), None)
        evidence = ("Historical fixture; no event receipt or original publication time is claimed." if not receipt else
                    "Observation timestamp: " + link(receipt_url(receipt), receipt["anchors"]["official_timestamp_utc"])
                    + " · " + link("/verify/", "Verify"))
        count = lambda record, source: provenance(source, f'{record["known_members"]:,}') + " (" + provenance(
            source, f'{record["suppressed_contracts"]:,} suppressed or blank contract counts') + ")"
        national_delta = national["known_members"] - prior["known_members"]
        page(root, f"events/aep-{year}", "January CMS enrollment",
             f'<p>{provenance(prior_source, dec)} → {provenance(current_source, period)}. {evidence}</p>'
             f'<p>National MA enrollment with published contract counts: '
             f'{count(prior, prior_source)} → {count(national, current_source)}. '
             f'Change: {provenance(current_source, f"{national_delta:+,}")}.</p>' + chart
             + table(("Insurer", "December members", "January members", "Member change", "Change (%)",
                      "December share", "January share", "Share change (pp)", "Prior January change"),
                     [(cells, False) for _, _, _, cells in rows])
             + '<h2>What we can and cannot say</h2><p>These are CMS contract counts, not insurer-reported membership. '
               'Shares use published counts from eligible national contracts; suppressed or blank counts are omitted, '
               'not estimated. February and March can revise the picture as members switch plans. '
             + link(AUDIT_LOG + "#cms-mapping-and-audit-coverage", "Parent mapping and its limits") + '.</p>')


def sector_sources(root):
    feeds = read(root / "search/sector/index.json", {}).get("feeds", {})
    entries = []
    for key, title in (("fdic_bankfind", "FDIC BankFind Suite"),
                       ("usdot_airline_majors", "USDOT Airline Quarterly Financial Review — Majors (Form 41)")):
        if key in feeds:
            feed = feeds[key]
            entries.append(f'<li><strong>{title}</strong><p>{link(feed["source_url"], feed["attribution"])}'
                           f' · {h(feed["cadence"])}.</p><p class="small">{h(feed["scope_notice"])}</p></li>')
    return ('<section id="sector-sources"><h2>Quarterly sector sources</h2><ul>' +
            "".join(entries) + '</ul></section>') if entries else ""


def source_pages(root, comparison):
    page(root, "verify", "Verify a receipt", f"""
<p>A {link("https://doi.org/10.6028/NIST.FIPS.180-4", "SHA-256")} hash is a fingerprint of the exact forecast bytes. A signed {link("https://www.rfc-editor.org/rfc/rfc3161", "RFC 3161")} timestamp proves an independent authority saw that fingerprint by the stated UTC time. The original Git committer time does not establish that. Compare the verified time with the target's actual release time to check whether the forecast predates the result. An {link("https://opentimestamps.org/", "OpenTimestamps proof")} supplies a second, Bitcoin-backed check once confirmed.</p>
<p>Clone the public repo. Run the verifier with Python and OpenSSL:</p><pre title="Commands for the verifier linked below">git clone {REPO}
cd ufnm-xenon.github.io
python3 pipeline/receipts/verify.py --all --require-anchors</pre>
<p>{link("https://raw.githubusercontent.com/UFNM-Xenon/ufnm-xenon.github.io/main/pipeline/receipts/verify.py", "Verifier source")} ·
{link("https://opentimestamps.org/", "OpenTimestamps verifier")}</p>""")
    page(root, "taiwan", "Taiwan supplier revenue",
         '<p class="notice">Forward capture since <a href="/components/vintages.json">2026-11</a>. Not yet backtested. No receipts.</p>'
         '<p>Company releases have not been independently matched to the archive. '
         'Source: Securities and Futures Bureau, Financial Supervisory Commission (FSC), Taiwan. '
         '<a href="https://data.gov.tw/dataset/18420">Listed monthly revenue (dataset 18420)</a> and '
         '<a href="https://data.gov.tw/dataset/56510">OTC monthly revenue (dataset 56510)</a>. '
         '<a href="https://data.gov.tw/en/license">Taiwan Open Government Data License v1.0</a>.</p>')
    page(root, "components/data", "Data downloads",
         '<p><a href="/components/data.json" download>Normalized observations (JSON)</a> · '
         '<a href="/components/vintages.json" download>Vintage archive (JSON)</a></p>'
         '<p>Each archive vintage records its source URL, <a href="https://doi.org/10.6028/NIST.FIPS-180-4">SHA-256</a> and UTC capture time.</p>'
         + sector_sources(root))
    sections = [
        ("Components, not correlates", "Earlier experiments with related series did not reliably beat a seasonal naive baseline. This tracker instead uses public data that directly measures part of a reported KPI."),
        ("Sources and licences", link(REPO + "/blob/main/docs/sources.md", "Source and licence table") + '. CMS publishes contract enrollment, NJ DGE publishes regulator reports, and Taiwan FSC datasets use the <a href="https://data.gov.tw/en/license">Taiwan Open Government Data License v1.0</a>.'),
        ("Mapping", "The current CMS archive uses the parent name reported in each month's file and included plan types. NJ release rows are mapped by brand, not casino licensee. Contract-level manual review cannot be verified from aggregate captures."),
        ("Point-in-time rules", "Archive time is when we captured a file, not when it first became public. There is not enough live lag evidence or filing time coverage to calculate a day rule or minimum lead time. No Wayback bounds are used."),
        ("Baselines and metrics", "Seasonal naive takes the same quarter last year. The sealed Humana receipt and the comparison table use CMS as-is: the quarter-end CMS count without bias correction. Random walk uses the prior quarter’s reported members; random walk plus CMS delta adds the change between the two quarter-end CMS counts. A quarter qualifies only if the prior actual and both CMS counts were available at the archived cutoff and the current actual was still unpublished. We cannot establish whether the earlier diagnostic used CMS as-is or corrected its bias."),
        ("Intervals", "The planned method applies empirical percentiles of previous walk-forward forecast error to a new estimate. The scoreboard counts interval hits only for confirmed resolutions with an interval. The original receipts did not include intervals."),
        ("Receipts", "New payloads are canonical JSON with string-valued numbers. RFC timestamps authenticate exact bytes; OpenTimestamps supplies a separate attestation. Payloads cannot be changed. Later versions and void reasons remain public; the earliest receipt is used in headline scores."),
        ("Known failures and limits", f"<strong>Elevance:</strong> {status_notice('ELV')} "
         f"<strong>Centene:</strong> {status_notice('CNC')} {NJ_LIMIT} {GAMING_ACCESS_LIMIT} "
         "BetMGM is a joint venture. Taiwan is forward-only. CMS and issuer membership definitions may differ."),
        ("What this is not", "We do not compare against licensed sell-side consensus. The tracker is experimental research."),
        ("Changelog", link(REPO + "/blob/main/CHANGELOG.md", "Read the changelog") + " · " + link(REPO + "/tree/main/pipeline", "Read the pipeline code")),
    ]
    page(root, "components/methodology", "Component Tracker methodology",
         "".join(f'<section id="{title.lower().replace(" ", "-")}"><h2>{h(title)}</h2><p>{body}</p></section>' +
                 (comparison if title == "Baselines and metrics" else "") for title, body in sections))


def humana_case(root, items, grouped, comparisons):
    item = next((i for i in items if i["id"] == "2026-12-humana-ma"), None)
    if not item or "HUM" not in grouped:
        return
    path = "/receipts/" + item["id"]
    estimate = item["estimate"]
    input_point = item["raw"]["inputs"][0]
    target = input_point["period"]
    points = grouped["HUM"][2][0][1]
    points = sorted([p for p in points if p["period"] != target] + [input_point], key=lambda p: p["period"])
    checksum = (root / (path[1:] + ".sha256")).read_text().strip()
    evidence = f'<p>{link(path + ".json", "Download exact sealed JSON")} · {link(path + ".sha256", "SHA-256: " + checksum)}</p>'
    evidence += f'<pre title="Fields from the downloadable sealed JSON above">{h(json.dumps(item["raw"], indent=2))}</pre>'
    if stamp := item["anchors"].get("official_timestamp_utc"):
        evidence += f'<p>Independent timestamp: {link("/receipts/anchors/" + item["id"] + ".json", stamp)}</p><ul>'
        for proof in item["anchors"]["rfc3161"]:
            evidence += f'<li>{link("/" + proof["tsr"], proof["tsa"] + " timestamp proof", proof["gen_time_utc"])}</li>'
        evidence += "</ul>"
    evidence += (f'<p>{link(receipt_url(item), "Receipt, anchors and resolution status")} · {link("/verify/", "Verification guide")}</p>'
                 f'<pre title="Command from the verification guide above">python3 pipeline/receipts/verify.py {h(item["id"])}</pre>')
    confirmed = item["actual"]
    if item["void"]:
        result = f'<p>Void. See {link(receipt_url(item), "receipt status and reason")}.</p>'
    elif confirmed:
        actual, scores = confirmed["actual"], confirmed.get("scores", {})
        resolution = f'/receipts/resolutions/{item["id"]}.json'
        result = f'<p>Reported actual: {link(actual["source_url"], number(actual["value"], actual["unit"]), actual["published_utc"])}.</p>'
        if scores.get("abs_pct_error") is not None:
            error = f'{Decimal(scores["abs_pct_error"]) * 100:.2f}%'
            result += f'<p>Absolute percentage error: {link(resolution, error)}.</p>'
        hit = scores.get("interval_hit")
        result += (f'<p>Interval hit: {link(resolution, "Yes" if hit else "No")}.</p>' if hit is not None
                   else f'<p>{link(path + ".json", "The sealed receipt did not issue an interval")}.</p>')
        if actual.get("snippet"):
            result += f'<blockquote>{link(actual["source_url"], actual["snippet"])}</blockquote>'
    else:
        expected = link(item["expected_source"], item["expected"], item["basis"] or "") if item["expected"] else ""
        filings = link("https://www.sec.gov/edgar/browse/?CIK=49071", "Humana’s SEC filings")
        result = (f'<p>Pending.{" Expected around " + expected + "." if expected else ""} No issuer actual has been confirmed.</p>'
                  f'<p>{filings} (lookup, not a linked result).</p>')
    sections = [
        ("The question", "<p>Can quarter-end CMS enrollment estimate Humana’s reported Medicare Advantage membership?</p>"),
        ("Data", f'<p>Monthly CMS archive since {provenance(points[0], points[0]["period"])}. The receipt input is highlighted: '
         f'{provenance(input_point, target)} · {provenance(input_point, number(estimate["point"], estimate["unit"]))} members.</p>'
         + chart(points, highlight=target)),
        ("The receipt", evidence),
        ("The method", "<ul><li>Group eligible CMS Medicare Advantage contracts by reported parent.</li>"
         "<li>Use Humana’s quarter-end CMS count as-is, without bias correction.</li>"
         "<li>Compare with issuer-reported membership only after the source filing is confirmed.</li></ul>"),
        ("Backtest context", "<p>The first quarter is the focus of the January enrollment test; eligible first-quarter rows are highlighted.</p>"
         + comparison_section({"HUM": grouped["HUM"]}, comparisons, highlight_q1=True)),
        ("Result", result),
        ("What the next January CMS file can tell us",
         '<p>The file has not been validated for the January event. It is an early view of the new enrollment year, not an issuer result.</p>'),
        ("Caveats", f'<p>CMS and Humana may count different populations. Backfilled capture times do not establish original release times. '
         f'{link("/components/methodology/", "Read the methodology and limitations")}.</p>'),
    ]
    page(root, "case/humana-q4-2026", "Humana case study", "".join(f"<section><h2>{h(title)}</h2>{body}</section>"
                                                               for title, body in sections))
    lint_pages(root / "case")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--lint-all-pages", action="store_true")
    args = parser.parse_args()
    build(args.root, lint_all=args.lint_all_pages)
    if args.root.resolve() == ROOT.resolve():
        if __package__:
            from .publish import publish
        else:
            from publish import publish
        publish(args.root, sector_sources=sector_sources(args.root))
