"""Build preview D from published data; write only beneath preview/d/.

Run: python preview/d/build.py
No collectors, network access, new estimates, or receipt copies.
"""
from datetime import datetime
from decimal import Decimal
from html import escape
import json
from pathlib import Path
import re
import sys
from urllib.parse import urljoin, urlsplit, urlunsplit

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT))
from pipeline.site.build import display_date, receipts, receipt_status, superseded_id

PREFIX = "/preview/d"
ROUTES = ["", "archive", "search", "track-record", "methodology", "out-of-coverage"]
ROUTES += sorted(p.parent.relative_to(ROOT).as_posix()
                 for folder in ("components", "case", "events", "taiwan", "verify", "tsa")
                 for p in (ROOT / folder).rglob("index.html"))
PREVIEW_PATHS = {"/" + route + "/" if route else "/" for route in ROUTES}


def route_links(html, source_route=""):
    """Resolve local assets at their original location; only restyled pages move."""
    def replace(match):
        attr, quote, url = match.groups()
        original = urlsplit(url)
        same_origin = original.scheme in ("", "http", "https") and original.netloc.lower() == "ufnm-xenon.github.io"
        if not url or url.startswith("#") or ((original.scheme or original.netloc) and not same_origin):
            return match[0]
        absolute = urljoin("/" + source_route.strip("/") + "/" if source_route else "/", url)
        parts = urlsplit(absolute)
        path = parts.path
        normalized = path.removesuffix("index.html").rstrip("/") + "/"
        if attr == "href" and normalized in PREVIEW_PATHS:
            path = PREFIX + (normalized if normalized != "/" else "/")
        elif same_origin:
            return match[0]
        return attr + "=" + quote + urlunsplit(("", "", path, parts.query, parts.fragment)) + quote
    return re.sub(r'\b(href|src)=(\x22|\x27)(.*?)\2', replace, html)


def header(route):
    nav = [("components", "The calls"), ("search", "Company search"),
           ("components/methodology", "The method"), ("verify", "Verify")]
    links = "".join(f'<a href="{PREFIX}/{path}/"' + (' aria-current="page"' if path == route else '')
                    + f'>{label}</a>' for path, label in nav)
    return f'''<div class="preview-bar"><span>DESIGN STUDY D <span class="preview-subtitle">/ ON THE RECORD</span></span><a href="/">Current site ↗</a></div>
<a class="skip" href="#content">Skip to content</a>
<header class="site-header"><a class="wordmark" href="{PREFIX}/" aria-label="KPI Signal home"><span class="brand-mark" aria-hidden="true">k/</span>KPI SIGNAL</a><nav aria-label="Main navigation">{links}</nav><span class="header-note">PUBLIC DATA.<br>PUBLIC ACCOUNTABILITY.</span></header>'''


def footer():
    return f'''<footer class="site-footer"><div class="footer-main"><a class="wordmark" href="{PREFIX}/">KPI SIGNAL<span class="footer-dot">.</span></a><p>Experimental research.<br>Not investment advice.</p><a href="https://github.com/UFNM-Xenon/ufnm-xenon.github.io">The public repository ↗</a></div><div class="footer-bottom"><span>PUBLIC INPUTS. SEALED ESTIMATES. OPEN RESULTS.</span><a href="{PREFIX}/archive/">Earlier EPS research pilot ↗</a></div></footer>'''


def shell(route, title, content):
    category = "home" if not route else "search-page" if route == "search" else "document-page"
    breadcrumb = f'<div class="document-top"><a href="{PREFIX}/">← On the record</a><a href="{PREFIX}/components/">Component Tracker ↗</a></div>' if route else ""
    return f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="theme-color" content="#db3b27"><title>{escape(title)} · KPI Signal / D</title><link rel="icon" href="/favicon.ico"><link rel="preload" href="{PREFIX}/barlow-condensed-bold.ttf" as="font" type="font/ttf" crossorigin><link rel="stylesheet" href="{PREFIX}/record.css">{'<script src="' + PREFIX + '/search.js" defer></script>' if route == 'search' else ''}</head>
<body class="{category}">{header(route)}<main id="content">{breadcrumb}{content}</main>{footer()}<script src="{PREFIX}/record.js" defer></script></body></html>'''


def home():
    board = json.loads((ROOT / "api/v1/scoreboard.json").read_text(encoding="utf-8"))
    items = list(receipts(ROOT))
    by_id = {item["id"]: item for item in items}
    replaced = {superseded_id(item["supersedes"], by_id) for item in items if item["supersedes"] and not item["void"]}
    pending = {item["id"] for item in items if item["id"] not in replaced and receipt_status(item) == "Pending"}
    calls = [row for row in board["receipts"] if row["id"] in pending and row.get("estimate")]
    resolved = sum(row["headline"] and row["status"] == "Resolved" for row in board["receipts"])
    cards = []
    for row in sorted(calls, key=lambda item: item["company"], reverse=True):
        payload = json.loads((ROOT / "receipts" / (row["id"] + ".json")).read_text(encoding="utf-8"))
        value = Decimal(str(row["estimate"]["value"]))
        shown = f'${value / 1_000_000:,.1f}M' if row["estimate"]["unit"].lower() == "usd" else f'{value:,}'
        unit = {"2026-12-humana-ma": "Medicare Advantage members", "2026-12-draftkings-nj": "NJ gross gaming revenue"}.get(row["id"], row["estimate"]["unit"])
        expected = display_date(row["expected_resolution_date"]) if row.get("expected_resolution_date") else "Date not announced"
        timestamp = row.get("timestamped_utc")
        stamp = datetime.fromisoformat(timestamp.replace("Z", "+00:00")).strftime("%d %b %Y / %H:%M UTC") if timestamp else "Awaiting independent timestamp"
        target = payload["target"] if isinstance(payload["target"], str) else payload["target"]["definition"]
        period = payload.get("target_period") if isinstance(payload["target"], str) else payload["target"].get("period_end")
        kind = "NOWCAST" if "Nowcast" in row["kind"] else "FORECAST"
        note = "CMS contract aggregate; issuer populations may differ." if row["company"] == "Humana" else "New Jersey only. Not company-reported net revenue."
        cards.append(f'''<article class="receipt-card"><div class="receipt-top"><span>{kind} / {escape(display_date(period))}</span><span class="pending">Pending</span></div><h2>{escape(row['company'])}</h2><div class="receipt-value">{shown}</div><p class="receipt-unit">{escape(unit)}</p><div class="receipt-tear"><span>SEALED ESTIMATE</span><span aria-hidden="true">✳</span></div><div class="receipt-bottom"><p>Expected report: {escape(expected)}<small>{escape(note)}</small></p><a href="{PREFIX}/components/receipts/{escape(row['id'])}/" aria-label="Inspect {escape(row['company'])} sealed receipt">Open receipt <span aria-hidden="true">↗</span></a></div><details class="receipt-details"><summary>Target &amp; timestamp</summary><p>{escape(target)}. Period ending {escape(display_date(period))}.</p><p>{escape(by_id[row['id']]['basis'] or 'Date not announced.')}</p><p>Independent timestamp: {escape(stamp)}</p><p>{escape(row['kind'])}</p></details></article>''')
    explainer = re.search(r'<main><h1>.*?</h1>(<p>.*?</p>)', (ROOT / "components/index.html").read_text(encoding="utf-8"), re.S)[1]
    explainer = route_links(explainer)
    result_note = f"{resolved} headline receipts resolved. Results are on the scoreboard." if resolved else "No receipts resolved yet. No accuracy record yet."
    return f'''<section class="poster" aria-labelledby="poster-title"><div class="poster-copy"><p class="eyebrow"><span class="live-dot" aria-hidden="true"></span>COMPONENT TRACKER / RESEARCH PILOT</p><h1 id="poster-title">ON THE<br>RECORD<span class="period">.</span></h1><p class="poster-intro">An estimate means more<br>when you can’t change it later.</p><p class="poster-description">Public data. A sealed call. Then the actual result.<br>Every step is open for inspection.</p><a class="poster-action" href="{PREFIX}/components/">Inspect the scoreboard <span aria-hidden="true">↗</span></a><div class="poster-baseline"><span>{len(calls):02} OPEN CALLS</span><span>{resolved:02} RESOLVED RECEIPTS</span></div></div><div class="receipt-stack" aria-label="Current sealed estimates">{''.join(cards)}</div><div class="edge-label" aria-hidden="true">ESTIMATES ≠ REPORTED RESULTS</div></section>
<div class="accountability"><span class="seal-icon" aria-hidden="true">✳</span><p>{result_note}</p><a href="{PREFIX}/verify/">Don’t trust it. Verify it. ↗</a></div>
<section class="method-section"><div><p class="eyebrow">THE IDEA, WITHOUT THE JARGON</p><h2>FOLLOW<br>THE INPUTS.</h2><a class="text-link" href="{PREFIX}/case/humana-q4-2026/">The Humana case study ↗</a></div><div class="method-copy">{explainer}<div class="method-steps"><div><b>Source.</b><p>Read the public data.<br>Keep the original evidence.</p></div><div><b>Seal.</b><p>Publish the estimate.<br>Timestamp the exact bytes.</p></div><div><b>Score.</b><p>Wait for the actual.<br>Show the error, not a rewrite.</p></div></div><a class="text-link" href="{PREFIX}/components/methodology/">Read the method &amp; limitations ↗</a></div></section>
<section class="search-section"><div><p class="eyebrow">THE COMPANY FILES</p><h2>YOUR TICKER.<br>YOUR WAY IN.</h2><p>Search the SEC company directory. Read reported figures.<br>Go straight to the original filings.</p></div><form action="{PREFIX}/search/" role="search"><label for="home-query">Company name or ticker</label><div class="search-input-row"><input id="home-query" name="q" type="search" placeholder="e.g. Walmart or WMT" required><button aria-label="Search companies">↗</button></div><a href="{PREFIX}/search/">Open company search →</a></form></section>
<section class="evidence-section"><div class="evidence-heading"><p class="eyebrow">NOTHING BEHIND THE CURTAIN</p><h2>CHECK OUR WORK.</h2></div><div class="evidence-grid"><a href="{PREFIX}/components/data/"><span>THE RAW MATERIAL</span><h3>Open the data.</h3><p>Normalized observations, vintage archives and source links.</p><b aria-hidden="true">↗</b></a><a href="{PREFIX}/verify/"><span>THE EXACT BYTES</span><h3>Verify a receipt.</h3><p>SHA-256 fingerprints and independent timestamp proofs.</p><b aria-hidden="true">↗</b></a><a href="{PREFIX}/components/digest/"><span>THE RUNNING LOG</span><h3>Read the digest.</h3><p>The latest tracker changes, with a public receipt feed.</p><b aria-hidden="true">↗</b></a></div></section>
<aside class="scope"><b>THE FINE PRINT ISN’T HIDDEN.</b><p>State-level gross revenue for NJ only. Not company-reported net revenue. Pennsylvania gaming data is excluded because written permission is required. Michigan gaming data is excluded because the regulator’s site blocks access.</p><p>Estimates are not reported results. CMS and issuer populations may differ. Backfilled capture times do not establish original release times. <a href="{PREFIX}/components/methodology/">All methodology and limitations ↗</a></p><p>Earlier EPS research, coverage and diagnostics remain in the <a href="{PREFIX}/archive/">research archive</a>. <a href="{PREFIX}/taiwan/">Taiwan supplier coverage &amp; attribution</a>.</p></aside>'''


def build():
    for route in ROUTES:
        if not route:
            # Keep sentence spacing when mobile CSS hides decorative line breaks.
            title, content = "On the record", home().replace("<br>", "<br> ")
        else:
            source_route = "" if route == "archive" else route
            raw = (ROOT / source_route / "index.html").read_text(encoding="utf-8")
            raw = re.sub(r"<script\b[^>]*>.*?</script>", "", raw, flags=re.S | re.I)
            title = re.search(r"<title>(.*?)</title>", raw, re.S)[1].split(" · ")[0]
            content = re.search(r"<main\b[^>]*>(.*?)</main>", raw, re.S)[1]
            content = route_links(content, source_route)
            # Keep source-specific attribution in addition to the preview footer.
            source_footer = re.search(r"<footer\b[^>]*>(.*?)</footer>", raw, re.S)
            if source_footer:
                content += '<div class="source-footer">' + route_links(source_footer[1], source_route) + '</div>'
            if route in ("archive", "track-record", "methodology", "out-of-coverage"):
                content = '<aside class="archive-notice"><b>EARLIER EPS RESEARCH PILOT</b><p>The copy below describes the earlier pilot, not the current Component Tracker. <a href="' + PREFIX + '/components/">Current calls &amp; results ↗</a></p></aside>' + content
        output = HERE / route / "index.html"
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(shell(route, title, content), encoding="utf-8")
    search = (ROOT / "search/search.js").read_text(encoding="utf-8")
    search = search.replace('fetch(path, options)', 'fetch(path.startsWith("/") ? path : "/search/" + path, options)')
    search = search.replace('el.href = href;', 'el.href = href.startsWith("/components/") ? "' + PREFIX + '" + href : href;')
    search = search.replace('loadCompany();\nsearchStatus.textContent', 'query.value = new URLSearchParams(location.search).get("q") || "";\nloadCompany();\nsearchStatus.textContent')
    (HERE / "search.js").write_text(search, encoding="utf-8")
    print(f"Built {len(ROUTES)} preview D pages. No writes outside {HERE.relative_to(ROOT)}/.")


if __name__ == "__main__":
    build()
