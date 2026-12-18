"""Create the isolated /preview/b/ audition from existing public HTML.

No data or receipt files are copied or changed. Shared JS/CSS/API/downloads
remain at their published paths. Run from any directory with Python 3.10+.
"""
from html import escape
from pathlib import Path
import json
import re
from urllib.parse import urljoin

DEST = Path(__file__).resolve().parent
ROOT = DEST.parents[1]
PREFIX = "/preview/b"
EARLY = ('<meta name="robots" content="noindex,nofollow">'
         '<script src="/preview/b/runtime.js"></script>')
LATE = ('<link rel="stylesheet" href="/preview/b/terminal.css">'
        '<script defer src="/preview/b/terminal.js"></script>')
RESOURCE = re.compile(r'(<(?:link|script|img|source)\b[^>]*?\b(?:href|src)=")([^"<>]+)(")', re.I)


def current_home():
    scoreboard = json.loads((ROOT / "api/v1/scoreboard.json").read_text())
    calls = [r for r in scoreboard["receipts"] if r.get("headline") and r["status"] == "Pending"]
    resolved = [r for r in scoreboard["receipts"] if r["status"] == "Resolved"]
    cards = []
    for call in sorted(calls, key=lambda r: r["company"], reverse=True):
        hum = call["company"] == "Humana"
        value = call["estimate"]["value"]
        amount = f"{value:,.0f}" if hum else f"${value / 1e6:,.1f}M"
        target = "Quarter-end Medicare Advantage membership" if hum else "NJ online gaming + sportsbook gross revenue"
        unit = "members · estimate" if hum else "NJ state-level · estimate"
        expected = "February 2027" if hum else "January 2027"
        kind = "NOWCAST / ALL MONTHS OBSERVED" if hum else "FORECAST / SOME MONTHS PROJECTED"
        limitation = "Company-reported membership is not available yet." if hum else scoreboard["nj_limit"]
        receipt_path = "/components/receipts/" + call["id"] + "/"
        cards.append(f'''<article class="current-call">
          <div class="current-call-top"><span>{kind}</span><span class="current-pending">PENDING</span></div>
          <div class="current-call-company"><span class="current-company-symbol">{"H" if hum else "DK"}</span><div><h3>{escape(call["company"])}</h3><p>{target}</p></div><a href="{receipt_path}" aria-label="Inspect {escape(call["company"])} receipt">↗</a></div>
          <div class="current-call-value">{amount}<small>{unit}</small></div>
          <div class="current-call-timeline"><span><i></i> Data captured</span><b></b><span><i></i> Estimate sealed</span><b></b><span class="timeline-pending"><i></i> Actual pending</span></div>
          <p class="current-call-limit">{escape(limitation)}</p>
          <div class="current-call-bottom"><span>EXPECTED REPORT<small>{expected}</small></span><a href="{receipt_path}">Inspect sealed receipt →</a></div>
          </article>''')
    return f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>KPI signals · Design preview B</title><meta name="description" content="Public component research, sealed estimates and inspectable receipts."></head><body>
      <a class="skip" href="#content">Skip to content</a><main id="content" class="current-home">
      <div class="desk-meta"><span>THE PUBLIC RESEARCH WORKSPACE</span><span>OFFICIAL DATA <b>/</b> OPEN RECEIPTS</span></div>
      <section class="current-hero"><div><div class="kicker"><span></span> FOLLOW THE INPUTS. INSPECT THE EVIDENCE.</div><h1>Early data.<br><em>Open evidence.</em></h1><p>Follow company figures before they’re reported, then see how the estimates hold up. Every public call has a sealed, timestamped receipt you can inspect.</p><div class="current-hero-actions"><a class="current-primary" href="/components/">Open component tracker <span>↗</span></a><a href="/search/">Find a company →</a></div></div>
      <aside class="coverage-ledger" aria-label="Current component tracker record"><div class="ledger-heading"><span>THE PUBLIC RECORD</span><span>COMPONENT TRACKER</span></div><div class="ledger-row"><strong>{len(calls):02d}</strong><span>Sealed calls<br><small>Awaiting company / source reports</small></span></div><div class="ledger-row"><strong>{len(resolved):02d}</strong><span>Resolved receipts<br><small>No measured accuracy yet</small></span></div><p class="ledger-note">Sealed 16 Dec 2026 · Current published record.<br>Forecasts and nowcasts are shown separately.</p><a class="ledger-link" href="/verify/">Verify the timestamp proofs <span>↗</span></a></aside></section>
      <section class="current-calls"><div class="current-section-heading"><div><span class="terminal-label">THE ESTIMATES ON RECORD</span><h2>Two calls. Nothing hidden.</h2></div><a href="/components/">Full scoreboard ↗</a></div><p class="current-section-note">These are estimates, not reported actuals. No receipts have resolved yet.</p><div class="current-calls-grid">{"".join(cards)}</div></section>
      <section class="current-process"><div><span>01 / OBSERVE</span><h3>Start at the source.</h3><p>Official enrollment and regulator data. Trace each observation.</p></div><div><span>02 / SEAL</span><h3>Put it on the record.</h3><p>Timestamp the estimate before the outcome is published.</p></div><div><span>03 / COMPARE</span><h3>Keep the result.</h3><p>After the report, compare the estimate with the actual figure.</p></div></section>
      <section class="current-explore"><div><span class="terminal-label">GO DEEPER</span><h2>A research desk, not a black box.</h2></div><div class="current-explore-grid"><a href="/search/"><span>SEC FILING DIRECTORY</span><h3>Find a company <b>↗</b></h3><p>Explore filing-backed KPI history.</p></a><a href="/components/data/"><span>THE UNDERLYING DATA</span><h3>Inspect the observations <b>↗</b></h3><p>Source-linked enrollment and revenue.</p></a><a href="/research/"><span>SEPARATE EPS RESEARCH PILOT</span><h3>What moved earnings? <b>↗</b></h3><p>Reported EPS bridges and historical diagnostics.</p></a></div></section>
      <p class="current-source-limit">{escape(scoreboard['nj_limit'])} Pennsylvania gaming data is excluded because written permission is required. Michigan gaming data is excluded because the regulator’s site blocks access.</p>
      </main><footer class="current-footer"><span>KPI signals <small>/ Public research</small></span><small>{escape(scoreboard['disclaimer'])}</small><a href="/components/methodology/">Methodology &amp; limitations ↗</a></footer></body></html>'''


def render(raw, original):
    def resource(match):
        return match[1] + escape(urljoin(original, match[2]), quote=True) + match[3]
    text = RESOURCE.sub(resource, raw)
    # Insert before existing scripts: runtime keeps relative reads and dynamic
    # navigation pointed at the unchanged public resources / isolated preview.
    return text.replace("<head>", "<head>" + EARLY, 1).replace("</head>", LATE + "</head>", 1)


def build():
    count = 0
    for source in sorted(ROOT.rglob("*.html")):
        relative = source.relative_to(ROOT)
        if relative.parts[0] in {"preview", ".git"}:
            continue
        output = DEST / relative
        original = "/" + relative.as_posix()
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(render(source.read_text(), original))
        count += 1
    # The original landing and record describe the separate, older EPS pilot.
    # Keep that research intact, but lead with the current sealed tracker calls.
    legacy = DEST / "research/index.html"
    legacy.parent.mkdir(parents=True, exist_ok=True)
    legacy.write_text(render((ROOT / "index.html").read_text(), "/index.html"))
    (DEST / "index.html").write_text(render(current_home(), "/index.html"))
    print(f"Rendered {count} preview pages; all original files unchanged.")


if __name__ == "__main__":
    build()
