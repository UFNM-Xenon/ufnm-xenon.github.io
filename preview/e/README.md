# Preview E — Quartermark

An isolated, noindex design study at `/preview/e/`, following Dylan’s
18 December design specification: white surfaces, a single blue accent,
compact scoreboard, readable type and source-linked figures. Copy is plain
and brief; caveats remain visible. No live routes or receipt bytes change.

The entry route leads with monthly source changes and public, timestamped calls.
Changes reconcile adjacent published observations; CMS and New Jersey source
months are shown separately, not presented as issuer results or causal drivers.
A secondary company-first path remains: choose a company → inspect data → read
a timestamped call → check evidence. Each station shows its current step and a
labelled next action; companies without a call say so. Humana's call explicitly
uses the December CMS number unchanged, testing definitions rather than future
enrollment growth. The footer distinguishes data snapshot and receipt timing.

The scoreboard is at `/preview/e/scoreboard/`; `/preview/e/components/` remains
a working scoreboard alias. Company search for reported SEC financials is a
separate entry point, not presented as broader forecast coverage.

## Build

From the repository root, with Python 3:

```sh
python preview/e/build.py
python -m unittest discover -s preview/e -p 'test_*.py' -v
```

The standard-library builder reads the existing published scoreboard, normalized
source data, receipt metadata and generated research pages. It uses preview D’s
read-only route utility; it does not invoke its builder. Generated writes are
confined to this directory. No source collectors or new estimates run here.

Serve the repository root. All exact JSON payloads, timestamp proofs, company
search shards and data downloads retain their canonical public paths. The
company directory and primary navigation stay inside E. The earlier EPS pilot
remains marked as an archive. Rebuild after a source snapshot or preview CSS/JS
changes. Generated HTML versions those assets by content so returning browsers
request the matching files; the generated search bundle is written before its
version is included in HTML.

## Deliberate evidence limits

- The two legacy receipts did not issue intervals or a monthly forecast path.
  E says **Not issued** instead of inventing range bars or a forecast fan.
- Neither call has resolved; there is no accuracy record or calibration plot.
  No synthetic third forecast row is added to satisfy the mockup’s fold count.
- Comparable point-in-time actuals are absent. Company pages show the source
  series and the eligibility limitation, not fabricated backtest dots.
- There is no current AEP event banner; the published January fixture is
  explicitly historical. No new event or publication latency is claimed.
- CSV exports are not published in this snapshot. Existing JSON downloads
  are linked with their real sizes; this preview creates no new data products.

Typography follows the light, geometric heading / plain sans text direction of
[Meticulous](https://www.meticulous.ai/): its published CSS uses PP Neue Machina
Plain Light for display and Noto Sans for text. This preview uses **Space Grotesk
Light** as an open-licensed geometric alternative, not a copy of the commercial
Neue Machina files, and **Noto Sans** for body text, controls and tabular figures.
The former Inter / Source Serif / JetBrains Mono stack is removed; code and
fingerprints use the system monospace font. **Quartermark** is Dylan’s chosen
name; the rename applies only to this preview, not live pages or receipt bytes.

Both variable fonts are self-hosted Latin WOFF2 subsets, each under 60 KB, with
their SIL Open Font Licenses included. The binaries are the Google Fonts CSS
API’s Latin subsets (Space Grotesk v22 and Noto Sans v42); the licences come
from the corresponding Google Fonts repository directories. No font CDN is
used at page load.

Tests cover exact sealed figures and hashes, caveats, links, deterministic
generation, unchanged source/receipt inputs, font/page budgets and token-only
colours. Browser accessibility, mobile overflow, controls and performance are
checked separately against the preview, not the live site.
