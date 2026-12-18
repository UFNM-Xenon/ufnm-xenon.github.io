"""Build the isolated research-edition preview from the public snapshot.

No collectors, data changes, receipt copies, or writes outside preview/a/.
Run from any directory: python preview/a/build.py
"""
from pathlib import Path
from datetime import datetime
from decimal import Decimal
from html import escape
import json
import re
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT))
from pipeline.site.build import display_date, receipts, receipt_status, superseded_id
PREFIX = "/preview/a"
ROUTES = ["", "archive", "search", "track-record", "methodology", "out-of-coverage"]
ROUTES += sorted(p.parent.relative_to(ROOT).as_posix() for folder in ("components", "case", "events", "taiwan", "verify", "tsa")
                 for p in (ROOT / folder).rglob("index.html"))
PREVIEW_ROUTES = {"/" + route + "/" if route else "/" for route in ROUTES}


def local_link(match):
    lead, url, end = match.groups()
    path = url.split("#", 1)[0].split("?", 1)[0]
    normalized = path.rstrip("/") + "/" if path != "/" else path
    return lead + (PREFIX + url if normalized in PREVIEW_ROUTES else url) + end


def header(route):
    links = [("/", "The research desk"), ("/components/", "Sealed calls & results"),
             ("/search/", "Company search"), ("/components/methodology/", "Methodology")]
    nav = "".join(f'<a href="{PREFIX}{url}"' + (' aria-current="page"' if route == url.strip("/") else '')
                  + f'>{label}</a>' for url, label in links)
    secondary = (f'<nav class="desk-subnav" aria-label="Component tracker navigation">'
                 f'<span>THE COMPONENT DESK</span><a href="{PREFIX}/components/methodology/">Tracker methodology</a>'
                 f'<a href="{PREFIX}/components/data/">Data</a><a href="{PREFIX}/verify/">Verify a receipt ↗</a></nav>') \
        if route not in ("", "archive", "search", "track-record", "methodology", "out-of-coverage") else ""
    return f'''<aside class="preview-banner" aria-label="Design preview"><span><b>DESIGN PREVIEW A</b> — The research edition</span><a href="/">View current site ↗</a></aside>
<a class="edition-skip" href="#content">Skip to content</a>
<header class="edition-header"><div class="masthead"><span class="masthead-side">PUBLIC SIGNALS.<br>OPEN EVIDENCE.</span>
<a class="edition-brand" href="{PREFIX}/">KPI signals<span class="brand-period">.</span></a>
<span class="masthead-side masthead-right">INDEPENDENT RESEARCH<br><span>US &amp; EUROPE / PILOT</span></span></div>
<nav class="edition-nav" aria-label="Main navigation">{nav}</nav>{secondary}</header>'''


DESKS = '''<section class="research-desks" aria-label="Explore the research">
<a href="/preview/a/components/"><span class="desk-label">01 / THE COMPONENT DESK <span>↗</span></span><h2>Before the <br>company reports.</h2><p>Source-linked estimates, sealed receipts, and the results as they arrive.</p><span class="desk-action">Open the tracker →</span></a>
<a href="/preview/a/search/"><span class="desk-label">02 / THE COMPANY FILE <span>↗</span></span><h2>Start with <br>the filings.</h2><p>Find a company. Read its reported figures. Go straight to the source.</p><span class="desk-action">Search SEC companies →</span></a>
<a href="/preview/a/verify/"><span class="desk-label">03 / THE EVIDENCE TRAIL <span>↗</span></span><h2>Don’t take <br>our word for it.</h2><p>Inspect the exact receipt bytes and their independent timestamps.</p><span class="desk-action">Verify a receipt →</span></a></section>'''


def current_home():
    scoreboard = json.loads((ROOT / "api/v1/scoreboard.json").read_text(encoding="utf-8"))
    # Use the tracker's current-call eligibility, not its earliest-version
    # headline rule (which exists only to keep scoring append-only).
    items = list(receipts(ROOT))
    by_id = {item["id"]: item for item in items}
    replaced = {superseded_id(item["supersedes"], by_id) for item in items if item["supersedes"] and not item["void"]}
    current = {item["id"] for item in items if item["id"] not in replaced and receipt_status(item) == "Pending"}
    calls = [row for row in scoreboard["receipts"] if row["id"] in current and row.get("estimate")]
    resolved = sum(row["headline"] and row["status"] == "Resolved" for row in scoreboard["receipts"])
    resolution_note = f"{resolved} headline receipt{'s' if resolved != 1 else ''} resolved. See the scoreboard for results." if resolved else "No receipts resolved yet."
    resolution_label = "Results on the scoreboard" if resolved else "No accuracy record yet"
    cards = []
    for row in sorted(calls, key=lambda row: row["company"], reverse=True):
        payload = json.loads((ROOT / "receipts" / (row["id"] + ".json")).read_text(encoding="utf-8"))
        value = Decimal(str(row["estimate"]["value"]))
        shown = f'${value / 1_000_000:,.1f}M' if row["estimate"]["unit"].lower() == "usd" else f'{value:,}'
        unit = {"2026-12-draftkings-nj": "NJ gross revenue", "2026-12-humana-ma": "Medicare Advantage members"}.get(row["id"], row["estimate"]["unit"])
        expected = row.get("expected_resolution_date")
        month = display_date(expected) if expected else "Date not announced"
        target = payload["target"] if isinstance(payload["target"], str) else payload["target"]["definition"]
        period_value = payload.get("target_period") if isinstance(payload["target"], str) else payload["target"].get("period_end")
        period = display_date(period_value) if period_value else "not specified"
        timing_basis = escape(by_id[row["id"]]["basis"] or "See the receipt for report timing and its limitations.")
        timestamp = row.get("timestamped_utc")
        stamp = datetime.fromisoformat(timestamp.replace("Z", "+00:00")).strftime("%d %b %Y · %H:%M UTC") if timestamp else "Awaiting independent timestamp"
        cards.append(f'''<article class="sealed-call"><div class="call-kind"><span>{escape(row['kind'])}</span><span>Pending</span></div>
<h3><a href="{PREFIX}/components/receipts/{escape(row['id'])}/">{escape(row['company'])} <span>↗</span></a></h3>
<p class="call-number">{shown}<span>{escape(unit)}</span></p><p class="call-target">{escape(target)}. Period ending {period}.</p>
<p class="call-release">Expected report: {month}<br><small>{timing_basis}</small></p>
<a class="call-receipt" href="{PREFIX}/components/receipts/{escape(row['id'])}/">Inspect the sealed receipt →</a><p class="seal-date">TIMESTAMPED {stamp}</p></article>''')
    intro = re.search(r'<main><h1>.*?</h1>(<p>.*?</p>)', (ROOT / 'components/index.html').read_text(encoding='utf-8'), re.S)[1]
    return f'''<div class="desk-meta"><span>THE RESEARCH DESK</span><span>PUBLIC DATA <b>/</b> OPEN RECEIPTS</span></div>
<section class="hero"><div class="hero-copy"><div class="kicker"><span></span>Public signals. On the record.</div>
<h1>Before the<br><em>numbers land.</em></h1><p>Public data becomes a company estimate. We seal it before the result, then score it against what the company reports.</p>
<p><a href="{PREFIX}/components/">Read the Component Tracker ↗</a></p></div>
<aside class="coverage-ledger" aria-label="Current component tracker status"><div class="ledger-heading"><span>ON THE RECORD</span><span>COMPONENT TRACKER</span></div>
<div class="ledger-row"><strong>{len(calls):02}</strong><span>Sealed calls<br>awaiting reported results</span></div>
<div class="ledger-row"><strong>{resolved:02}</strong><span>Resolved receipts<br><small>{resolution_label}</small></span></div>
<p class="ledger-note">Estimates, not reported results.<br>Every receipt has a public evidence trail.</p><a href="{PREFIX}/verify/" class="ledger-link">How to verify a receipt <span>↗</span></a></aside></section>
<section class="how-it-works"><span class="desk-label">THE IDEA, IN PLAIN ENGLISH</span><div>{intro}</div></section>
<section class="live-calls" aria-labelledby="live-calls-title"><div class="calls-heading"><div><span class="desk-label">01 / THE OPEN CALLS</span><h2 id="live-calls-title">Written down. Before the result.</h2></div><a href="{PREFIX}/components/">Full scoreboard ↗</a></div><div class="sealed-calls">{''.join(cards)}</div>
<p class="scope-note">{resolution_note} State-level gross revenue for NJ only. Not company-reported net revenue. Pennsylvania gaming data is excluded because written permission is required. Michigan gaming data is excluded because the regulator’s site blocks access.</p></section>
<section class="company-search-promo"><div><span class="desk-label">02 / THE COMPANY FILE</span><h2>Not just a shortlist.<br>Find your company.</h2><p>Search the published SEC-listed company directory by name or ticker. Read reported figures and open the original filings.</p></div><form action="{PREFIX}/search/" role="search"><label for="home-query">Company name or ticker</label><div><input id="home-query" name="q" type="search" placeholder="e.g. Walmart or WMT" required><button>Search →</button></div><a href="{PREFIX}/search/">Browse company search ↗</a></form></section>
{DESKS}<div class="archive-link"><span>THE EARLIER RESEARCH</span><p>The original EPS pilot, covered-listing directory, historical diagnostics and limitations remain available.</p><a href="{PREFIX}/archive/">Open the archived research desk ↗</a></div>'''


def build():
    for route in ROUTES:
        source = ROOT / ("" if route == "archive" else route) / "index.html"
        html = source.read_text(encoding="utf-8")
        # Keep server-rendered research content, not Next hydration bound to live routes.
        # These preview routes have no on-demand research controls. Company files
        # remain linked to the unmodified current site.
        html = re.sub(r"<script\b[^>]*>.*?</script>", "", html, flags=re.S | re.I)
        html = re.sub(r'<link\b[^>]*as="script"[^>]*>', "", html)
        html = re.sub(r"<header\b[^>]*>.*?</header>", lambda _: header(route), html, count=1, flags=re.S)
        html = re.sub(r'<a class="skip".*?</a>', "", html)
        html = re.sub(r'<main\b([^>]*)>', lambda m: '<main' + (m[1] if 'id="content"' in m[1] else m[1] + ' id="content"') + '>', html, count=1)
        html = html.replace('<body>', '<body class="research-edition ' + ('home-edition' if not route else 'search-edition' if route == 'search' else 'tracker-edition' if route not in ('archive', 'track-record', 'methodology', 'out-of-coverage') else 'pilot-edition') + '">')
        if route == "search":
            html = html.replace('href="search.css"', 'href="/search/search.css"')
            html = html.replace('</head>', '<script src="/preview/a/search.js" defer></script></head>')
        if not route:
            html = re.sub(r'(<main\b[^>]*>).*?(</main>)', lambda m: m[1] + current_home() + m[2], html, count=1, flags=re.S)
        elif route in ('archive', 'track-record', 'methodology', 'out-of-coverage'):
            notice = '<aside class="archive-notice"><strong>ARCHIVED EPS RESEARCH PILOT</strong><p>The copy and coverage below describe the earlier pilot, not the current Component Tracker. <a href="/preview/a/components/">See the current sealed calls and results →</a></p></aside>'
            html = re.sub(r'(<main\b[^>]*>)', lambda m: m[1] + notice, html, count=1)
        # Retain all public body text and source/receipt links. Only routes included
        # in this design study are redirected to their preview equivalent.
        html = re.sub(r'(href=")(/[^"<>]*)(")', local_link, html)
        html = html.replace('href="/preview/a/">View current site', 'href="/">View current site')
        html = html.replace('</head>', '<meta name="robots" content="noindex, nofollow"><link rel="stylesheet" href="/preview/a/edition.css"></head>')
        output = HERE / route / "index.html"
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(html, encoding="utf-8")
    script = (ROOT / "search/search.js").read_text(encoding="utf-8")
    script = script.replace('fetch(path, options)', 'fetch(path.startsWith("/") ? path : "/search/" + path, options)')
    script += '\nquery.value = new URLSearchParams(location.search).get("q") || "";\n'
    (HERE / "search.js").write_text(script, encoding="utf-8")
    print(f"Built {len(ROUTES)} isolated preview pages; public data and receipt files unchanged.")


if __name__ == "__main__":
    build()
