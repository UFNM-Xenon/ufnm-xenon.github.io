"""Build the isolated research-edition preview from the public snapshot.

No collectors, data changes, receipt copies, or writes outside preview/a/.
Run from any directory: python preview/a/build.py
"""
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PREFIX = "/preview/a"
ROUTES = ["", "search", "track-record", "methodology", "out-of-coverage"]
ROUTES += sorted(p.parent.relative_to(ROOT).as_posix() for folder in ("components", "case", "events", "taiwan", "verify", "tsa")
                 for p in (ROOT / folder).rglob("index.html"))
PREVIEW_ROUTES = {"/" + route + "/" if route else "/" for route in ROUTES}


def local_link(match):
    lead, url, end = match.groups()
    path = url.split("#", 1)[0].split("?", 1)[0]
    normalized = path.rstrip("/") + "/" if path != "/" else path
    return lead + (PREFIX + url if normalized in PREVIEW_ROUTES else url) + end


def header(route):
    links = [("/", "The research desk"), ("/components/", "Component tracker"),
             ("/search/", "Company search"), ("/track-record/", "Track record"),
             ("/methodology/", "Methodology")]
    nav = "".join(f'<a href="{PREFIX}{url}"' + (' aria-current="page"' if route == url.strip("/") else '')
                  + f'>{label}</a>' for url, label in links)
    secondary = (f'<nav class="desk-subnav" aria-label="Component tracker navigation">'
                 f'<span>THE COMPONENT DESK</span><a href="{PREFIX}/components/methodology/">Tracker methodology</a>'
                 f'<a href="{PREFIX}/components/data/">Data</a><a href="{PREFIX}/verify/">Verify a receipt ↗</a></nav>') \
        if route not in ("", "search", "track-record", "methodology", "out-of-coverage") else ""
    return f'''<aside class="preview-banner" aria-label="Design preview"><span><b>DESIGN PREVIEW A</b> — The research edition</span><a href="/">View current site ↗</a></aside>
<a class="edition-skip" href="#content">Skip to content</a>
<header class="edition-header"><div class="masthead"><span class="masthead-side">PUBLIC SIGNALS.<br>OPEN EVIDENCE.</span>
<a class="edition-brand" href="{PREFIX}/">KPI signals<span class="brand-period">.</span></a>
<span class="masthead-side masthead-right">INDEPENDENT RESEARCH<br><span>US &amp; EUROPE / PILOT</span></span></div>
<nav class="edition-nav" aria-label="Main navigation">{nav}</nav>{secondary}</header>'''


DESKS = '''<section class="research-desks" aria-label="Explore the research">
<a href="/preview/a/components/"><span class="desk-label">01 / THE COMPONENT DESK <span>↗</span></span><h2>Before the<br>company reports.</h2><p>Source-linked estimates, sealed receipts, and the results as they arrive.</p><span class="desk-action">Open the tracker →</span></a>
<a href="/preview/a/search/"><span class="desk-label">02 / THE COMPANY FILE <span>↗</span></span><h2>Start with<br>the filings.</h2><p>Find a company. Read its reported figures. Go straight to the source.</p><span class="desk-action">Search SEC companies →</span></a>
<a href="/preview/a/verify/"><span class="desk-label">03 / THE EVIDENCE TRAIL <span>↗</span></span><h2>Don’t take<br>our word for it.</h2><p>Inspect the exact receipt bytes and their independent timestamps.</p><span class="desk-action">Verify a receipt →</span></a></section>'''


def build():
    for route in ROUTES:
        source = ROOT / route / "index.html"
        html = source.read_text(encoding="utf-8")
        # Keep server-rendered research content, not Next hydration bound to live routes.
        # These preview routes have no on-demand research controls. Company files
        # remain linked to the unmodified current site.
        html = re.sub(r"<script\b[^>]*>.*?</script>", "", html, flags=re.S | re.I)
        html = re.sub(r'<link\b[^>]*as="script"[^>]*>', "", html)
        html = re.sub(r"<header\b[^>]*>.*?</header>", lambda _: header(route), html, count=1, flags=re.S)
        html = re.sub(r'<a class="skip".*?</a>', "", html)
        html = re.sub(r'<main\b([^>]*)>', lambda m: '<main' + (m[1] if 'id="content"' in m[1] else m[1] + ' id="content"') + '>', html, count=1)
        html = html.replace('<body>', '<body class="research-edition ' + ('home-edition' if not route else 'search-edition' if route == 'search' else 'tracker-edition' if route not in ('track-record', 'methodology', 'out-of-coverage') else 'pilot-edition') + '">')
        if route == "search":
            html = html.replace('href="search.css"', 'href="/search/search.css"')
            html = html.replace('</head>', '<script src="/preview/a/search.js" defer></script></head>')
        if not route:
            html = html.replace('<section class="block"', DESKS + '<section class="block"', 1)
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
    (HERE / "search.js").write_text(script, encoding="utf-8")
    print(f"Built {len(ROUTES)} isolated preview pages; public data and receipt files unchanged.")


if __name__ == "__main__":
    build()
