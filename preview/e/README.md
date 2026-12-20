# Preview E — Quartermark

An isolated, noindex design study at `/preview/e/`, following Dylan’s
18 December design specification: white surfaces, a single blue accent,
compact scoreboard, readable type and source-linked figures. Copy is plain
and brief; caveats remain visible. No live routes or receipt bytes change.

The entry route leads with a large, centered company-search form. It submits to
the existing broad SEC lookup in this preview, not the ten-company operating-data
watchlist. Example searches include Apple and Microsoft as well as Humana.
Monthly source changes and public, timestamped calls remain in a secondary
disclosure; the search-first layout does not expand operating-signal coverage.
Changes reconcile adjacent published observations; CMS and New Jersey source
months are shown separately, not presented as issuer results or causal drivers.
A secondary operating-data path remains: choose a company → inspect data → read
a timestamped call → check evidence. Each station shows its current step and a
labelled next action; companies without a call say so. Humana's call explicitly
uses the December CMS number unchanged, testing definitions rather than future
enrollment growth. The footer distinguishes data snapshot and receipt timing.

The scoreboard is at `/preview/e/scoreboard/`; `/preview/e/components/` remains
a working scoreboard alias. Company search for reported SEC financials is a
the primary entry point, not presented as broader forecast coverage.

`/preview/e/evidence/` compares same-quarter CMS counts with original-filing
issuer values. The App-host audit in `data/` contains extracted values and
EDGAR provenance only, never raw exhibits. The builder fails closed if values,
source fingerprints, baselines or monthly driver totals do not reconcile with
the published inputs. ALHC retains Health Plan Membership scope; Centene's
broader Medicare metric is not an MA actual; UnitedHealth's large gap remains
unreconciled. SEC acceptance and exhibit datelines are distinct from unverified
earliest release times.

CMS company charts add issuer quarter-end markers without interpolation.
`/preview/e/history/<ticker>/` shows every archived source month, retaining
the same table/source/download controls. Large archive charts use the month
selector rather than hundreds of repeated hover targets to stay inside the
existing 300 KB page budget. Source metadata stays in the table instead of
being repeated in chart marks and options.
The source archives use fixed parent aliases, not a dated ownership crosswalk.

November-to-December contract contributions reconcile for all six CMS insurers.
Top changes plus other contracts sum to the aggregate change. Suppressed or
absent counts never become claims of zero true enrollment, and appearances
do not imply launches, closures or migration. No state breakdown is inferred.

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
  DraftKings has a labelled reconstruction from its sealed inputs: combine
  casino and sportsbook first, use one October year-on-year multiplier, and
  sum unrounded months before rounding the quarter. Those months are not new calls.
- Neither call has resolved; there is no accuracy record or calibration plot.
  No synthetic third forecast row is added to satisfy the mockup’s fold count.
- No point-in-time forecast comparison is established. A retrospective harsh-lag
  exercise shows 9 CVS and 4 Humana quarters on a common three-method sample,
  using end-of-next-month simulated availability. Backfilled CMS vintages and
  unverified earliest release clocks preclude real-time availability claims.
  No superiority, forward accuracy, calibrated range or resolved receipt is inferred.
  A separate two-method CMS/random-walk view contains 12 CVS and 6 Humana quarters;
  it does not change the common three-method sample or impute seasonal inputs.
- There is no current AEP event banner; the published January fixture is
  explicitly historical. No new event or publication latency is claimed.
- CSV exports are not published in this snapshot. Existing observation JSON
  and the source-linked issuer/sensitivity/contribution audit JSON are available.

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

The January 2027 status route is a static pending notice, not the private
watcher/exporter and not a release feed. It publishes no January observation,
Q1 estimate or range. The builder rejects 2027 CMS observations until this
status and the source-release evidence receive a reviewed update.

**New-call release gate:** receipt/2 detail pages are not supported yet; the
builder explicitly refuses them. Before any new-format call is issued, add
reviewed rendering of `target.period_end` and `estimate.point/unit/interval`,
plus a full detail-page render test. Interval-aware table/status fixtures do
not clear this gate. The two original legacy calls remain unchanged.

Tests cover exact sealed figures and hashes, caveats, links, deterministic
generation, unchanged source/receipt inputs, font/page budgets and token-only
colours. Browser accessibility, mobile overflow, controls and performance are
checked separately against the preview, not the live site.
