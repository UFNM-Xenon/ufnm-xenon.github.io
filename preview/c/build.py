"""Build the isolated Signal Register design study. Writes only to preview/c/."""
from datetime import datetime
from decimal import Decimal
from html import escape
from pathlib import Path
import json
import re
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT))
from pipeline.site.build import display_date, receipts, receipt_status, superseded_id

PREFIX = "/preview/c"
ROUTES = ["", "archive", "search", "track-record", "methodology", "out-of-coverage"]
ROUTES += sorted(p.parent.relative_to(ROOT).as_posix()
                 for folder in ("components", "case", "events", "taiwan", "verify", "tsa")
                 for p in (ROOT / folder).rglob("index.html"))
PREVIEW_ROUTES = {"/" + route + "/" if route else "/" for route in ROUTES}


def local_link(match):
    lead, url, end = match.groups()
    path = url.split("#", 1)[0].split("?", 1)[0]
    normalized = path.rstrip("/") + "/" if path != "/" else path
    return lead + (PREFIX + url if normalized in PREVIEW_ROUTES else url) + end


def header(route):
    links = [("", "Overview"), ("components", "Signal register"),
             ("search", "Company search"), ("components/methodology", "Method")]
    nav = "".join(f'<a href="{PREFIX}/{path + "/" if path else ""}"'
                  + (' aria-current="page"' if route == path else '')
                  + f'>{label}</a>' for path, label in links)
    return f'''<a class="skip" href="#content">Skip to content</a>
<aside class="preview-strip"><span>DESIGN STUDY C <span class="preview-name">/ THE SIGNAL REGISTER</span></span><a href="/">Current site ↗</a></aside>
<header class="site-header"><a class="wordmark" href="{PREFIX}/" aria-label="KPI signals home"><span class="brand-symbol" aria-hidden="true">↗</span>kpi signals</a>
<nav aria-label="Main navigation">{nav}</nav><span class="header-note">PUBLIC DATA.<br>PUBLIC RECORD.</span></header>'''


def footer(route):
    attribution = '<p><a href="https://www.sec.gov/search-filings/edgar-application-programming-interfaces">Data: SEC EDGAR</a></p>' if route == 'search' else ''
    return f'''<footer class="site-footer"><a class="footer-brand" href="{PREFIX}/">kpi signals ↗</a><div><p>Experimental research. Not investment advice.</p><p>Estimates are not reported results.</p>{attribution}</div><a href="{PREFIX}/components/methodology/">Methodology &amp; limitations ↗</a></footer>'''


def home():
    scoreboard = json.loads((ROOT / "api/v1/scoreboard.json").read_text())
    items = list(receipts(ROOT))
    by_id = {item["id"]: item for item in items}
    replaced = {superseded_id(item["supersedes"], by_id) for item in items
                if item["supersedes"] and not item["void"]}
    current = {item["id"] for item in items
               if item["id"] not in replaced and receipt_status(item) == "Pending"}
    calls = [row for row in scoreboard["receipts"] if row["id"] in current and row.get("estimate")]
    resolved = sum(row["headline"] and row["status"] == "Resolved" for row in scoreboard["receipts"])
    rows = []
    for i, row in enumerate(sorted(calls, key=lambda r: r["company"], reverse=True), 1):
        payload = json.loads((ROOT / "receipts" / (row["id"] + ".json")).read_text())
        value = Decimal(str(row["estimate"]["value"]))
        usd = row["estimate"]["unit"].lower() == "usd"
        shown = f'${value / 1_000_000:,.1f}M' if usd else f'{value:,}'
        unit = "NJ gross revenue" if usd else "Medicare Advantage members"
        target = payload["target"] if isinstance(payload["target"], str) else payload["target"]["definition"]
        period = payload.get("target_period") if isinstance(payload["target"], str) else payload["target"].get("period_end")
        expected = display_date(row["expected_resolution_date"]) if row.get("expected_resolution_date") else "Date not announced"
        stamp = datetime.fromisoformat(row["timestamped_utc"].replace("Z", "+00:00")).strftime("%d %b %Y · %H:%M UTC") if row.get("timestamped_utc") else "Awaiting independent timestamp"
        url = f'{PREFIX}/components/receipts/{row["id"]}/'
        kind = row["kind"].split(" (")[0]
        explanation = "All months observed" if kind == "Nowcast" else "Some months projected"
        rows.append(f'''<article class="signal-row"><div class="signal-identity"><span class="row-index">0{i}</span><div><span class="signal-type">{escape(kind)} / {escape(explanation)}</span><h3><a href="{url}">{escape(row['company'])}<span aria-hidden="true">↗</span></a></h3><p>{escape(target)}</p></div></div>
<div class="signal-value"><strong>{shown}</strong><span>{unit} · estimate</span><small>Period ending {display_date(period)}</small></div>
<div class="signal-evidence"><span class="pending">PENDING RESULT</span><p>Expected report<br><b>{expected}</b></p><a href="{url}">Read sealed receipt ↗</a></div>
<div class="signal-foot"><span>SEALED {stamp}</span><span>{escape(by_id[row['id']]['basis'] or 'See receipt for timing limitations.')}</span></div></article>''')
    intro = re.search(r'<main><h1>.*?</h1>(<p>.*?</p>)', (ROOT / "components/index.html").read_text(), re.S)[1]
    return f'''<section class="hero" aria-labelledby="hero-title"><div class="hero-top"><span>INDEPENDENT RESEARCH / OPEN EVIDENCE</span><span>ESTIMATES / SEALED IN PUBLIC</span></div>
<div class="hero-body"><div class="hero-type"><h1 id="hero-title">Ahead of<br>the report<span class="lime">.</span></h1><p>Early public data. A company estimate.<br>A permanent record of what we said.</p><a class="hero-link" href="#register">Inspect the open calls <span>↓</span></a></div><div class="hero-mark" aria-hidden="true"><span class="mark-orbit"></span><span class="mark-arrow">↗</span><span class="mark-caption">OBSERVE → SEAL → COMPARE</span></div></div>
<div class="hero-bottom"><span>THE COMPONENT TRACKER</span><span>Every estimate has a receipt.</span><a href="{PREFIX}/verify/">Verify the evidence ↗</a></div></section>
<section class="register" id="register" aria-labelledby="register-title"><div class="section-head"><div class="section-heading"><span class="section-index">01 /</span><h2 id="register-title">On the record</h2></div><div class="register-status"><span><b>{len(calls):02}</b> open calls</span><span><b>{resolved:02}</b> resolved</span></div></div>
<div class="register-caption"><span>SEALED ESTIMATES, NOT REPORTED RESULTS</span><a href="{PREFIX}/components/">Full scoreboard ↗</a></div>{''.join(rows)}
<p class="scope-note">No receipts resolved yet. No measured accuracy record. State-level gross revenue for NJ only. Not company-reported net revenue. Pennsylvania gaming data is excluded because written permission is required. Michigan gaming data is excluded because the regulator’s site blocks access.</p></section>
<section class="explainer" aria-labelledby="explainer-title"><div><span class="section-index">02 / THE IDEA</span><h2 id="explainer-title">Not a black box.<br>A paper trail.</h2><a href="{PREFIX}/case/humana-q4-2026/">The Humana case study ↗</a></div><div class="explainer-body">{intro}<ol class="method-steps"><li><span>01</span><div><h3>Observe</h3><p>Read the official public data.</p></div></li><li><span>02</span><div><h3>Seal</h3><p>Timestamp the estimate before the result.</p></div></li><li><span>03</span><div><h3>Compare</h3><p>Keep the score when the actual arrives.</p></div></li></ol></div></section>
<section class="search-band" aria-labelledby="search-title"><div><span class="section-index">03 / THE COMPANY FILE</span><h2 id="search-title">Your next question<br>starts with a name.</h2><p>Search the SEC company directory. Read reported figures.<br>Follow the numbers to their original filings.</p></div><form action="{PREFIX}/search/" role="search"><label for="home-query">Company name or ticker</label><div class="search-field"><input id="home-query" name="q" type="search" placeholder="e.g. Walmart or WMT" required><button aria-label="Search companies">↗</button></div><a href="{PREFIX}/search/">Explore company search ↗</a></form></section>
<nav class="resource-list" aria-label="Research resources"><a href="{PREFIX}/components/data/"><span>04 / THE INPUTS</span><strong>Go to the source.</strong><span aria-hidden="true">↗</span></a><a href="{PREFIX}/verify/"><span>05 / THE RECEIPTS</span><strong>Check our work.</strong><span aria-hidden="true">↗</span></a><a href="{PREFIX}/archive/"><span>06 / THE EPS PILOT</span><strong>What moved earnings?</strong><span aria-hidden="true">↗</span></a></nav>'''


def build():
    for route in ROUTES:
        source = ROOT / ("" if route == "archive" else route) / "index.html"
        html = source.read_text(encoding="utf-8")
        # Frozen research pages have no on-demand controls. Do not hydrate them
        # with live-site Next routes. The search app is reattached below.
        html = re.sub(r'<script\b[^>]*>.*?</script>', '', html, flags=re.S | re.I)
        html = re.sub(r'<link\b[^>]*as="script"[^>]*>', '', html)
        html = re.sub(r'<a class="skip".*?</a>', '', html)
        html = re.sub(r'<header\b[^>]*>.*?</header>', lambda _: header(route), html, count=1, flags=re.S)
        html = re.sub(r'<footer\b[^>]*>.*?</footer>', lambda _: footer(route), html, count=1, flags=re.S)
        html = re.sub(r'<main\b([^>]*)>', lambda m: '<main' + (m[1] if 'id="content"' in m[1] else m[1] + ' id="content"') + '>', html, count=1)
        html = re.sub(r'<body[^>]*>', '<body class="register-design ' + ('home' if not route else 'search-page' if route == 'search' else 'document-page') + '">', html, count=1)
        if not route:
            html = re.sub(r'<style\b[^>]*>.*?</style>', '', html, flags=re.S | re.I)
            html = re.sub(r'<link\b[^>]*rel="stylesheet"[^>]*>', '', html, flags=re.I)
            html = re.sub(r'(<main\b[^>]*>).*?(</main>)', lambda m: m[1] + home() + m[2], html, count=1, flags=re.S)
            html = re.sub(r'<title>.*?</title>', '<title>KPI signals — The Signal Register · Preview C</title>', html)
        elif route in ('archive', 'track-record', 'methodology', 'out-of-coverage'):
            # In the original EPS documents, home meant the company directory.
            # Keep that meaning in body links without changing the new site nav.
            html = re.sub(r'(<main\b[^>]*>)(.*?)(</main>)',
                          lambda m: m[1] + re.sub(r'href="/(#[^"]*)?"',
                              lambda link: f'href="{PREFIX}/archive/{link[1] or "#covered-companies"}"',
                              m[2]) + m[3], html, count=1, flags=re.S)
            note = '<aside class="archive-notice"><b>EARLIER EPS RESEARCH PILOT</b><p>The coverage and copy below describe the earlier pilot, not the current Component Tracker. <a href="/components/">See current sealed calls →</a></p></aside>'
            html = re.sub(r'(<main\b[^>]*>)', lambda m: m[1] + note, html, count=1)
        if route == 'search':
            html = html.replace('href="search.css"', 'href="/search/search.css"')
            html = html.replace('</head>', '<script src="/preview/c/search.js" defer></script></head>')
        html = re.sub(r'(href=")(/[^"<>]*)(")', local_link, html)
        html = html.replace('href="/preview/c/">Current site', 'href="/">Current site')
        html = html.replace('</head>', '<meta name="robots" content="noindex, nofollow"><link rel="stylesheet" href="/preview/c/register.css"></head>')
        html = '\n'.join(line.rstrip() for line in html.splitlines()) + '\n'
        output = HERE / route / 'index.html'
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(html, encoding='utf-8')
    script = (ROOT / 'search/search.js').read_text(encoding='utf-8')
    script = script.replace('fetch(path, options)', 'fetch(path.startsWith("/") ? path : "/search/" + path, options)')
    script = script.replace('el.href = href;', 'el.href = href.startsWith("/components/") ? "/preview/c" + href : href;')
    script += '\nquery.value = new URLSearchParams(location.search).get("q") || "";\n'
    (HERE / 'search.js').write_text(script, encoding='utf-8')
    print(f'Built {len(ROUTES)} pages under preview/c/ only.')


if __name__ == '__main__':
    build()
