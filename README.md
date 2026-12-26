# ufnm-xenon.github.io
Quartermark: search-first company research, refreshed after the nightly source refresh.

The default view is only company search. Results load from the existing published
SEC JSON endpoints after a query; the latest reported period appears first, with
history available on request. Detailed research, source downloads and receipt URLs
remain accessible, but are not embedded in the landing page or a dropdown.
The shared search UI lives in `preview/e/site/search.js`; production builds bundle
it with current operating-data coverage instead of publishing the raw SEC export UI.

Company results include an on-demand **Price drivers** view. It loads cleared
IEX HIST daily changes, SEC filing events and stored BEA releases only when opened.
The search homepage still fetches none of them. Largest absolute changes rank
only the available consecutive IEX sessions, not the whole US market; prices are
unadjusted last sale-eligible IEX trades, not official or consolidated closes.
Splits and corporate actions can dominate a change. Required IEX attribution and
market-scope notices stay beside the results. Event matches are temporal context,
never causal attributions, and no third-party news feed is connected. More SEC/BEA
context is behind an expander. Windows that end after the SEC snapshot say they
were not fully checked; they never claim that no filing exists. Missing data remains unavailable, not an empty
calendar, and companies without supported financial KPIs can still use the view.

The Price drivers tab opens with a longer workflow. A reader loads their own daily price
file; `search.js` parses it in the browser and never sends or stores it, so no price
history is republished. Moves run from one 16:00 New York close to the next and are
matched to about two years of SEC filings and `data/macro-calendar.json`. Update that
calendar from the official pages it lists. Windows outside the SEC snapshot are left out.
With an index or peer file loaded, moves rank by the stock's move minus the index
move (no beta adjustment); the reader can switch to the stock's own move.

`search/events/{00..ff}.json`, `search/events/macro.json` and
`search/prices/{00..ff}.json` are source-data
exports owned by the app repository, not by `published-paths.json`. The weekly
SEC runner stages event shards with search data and preserves the macro snapshot;
the separate read-only DB export updates macro, and the IEX runner owns only price
shards. SEC and component refreshes preserve price snapshots. The canonical publisher must not
invent, regenerate or delete these inputs. Source snapshot/latest release dates
remain visible so an export cannot masquerade as fresh underlying source data.

The selected editorial design is published at the site root. Build with
`python pipeline/site/build.py`: it first updates receipt metadata, feeds and
archive views, then renders Quartermark against the current data. It does not
change receipt payloads or write into the isolated `/preview/e/` snapshot.

`pipeline/site/legacy/` retains imported document sources (including the earlier
EPS archive) and the unadapted SEC search script. Do not replace those inputs
with the generated canonical pages. Company lookup data keeps its existing
`/search/` URLs; receipts, `/verify/`, feeds and `/api/` keep their public paths.

The [Component Tracker](https://ufnm-xenon.github.io/components/) archives source-linked Medicare Advantage enrollment, New Jersey online gaming and Taiwan supplier revenue. Taiwan captures are forward-only; archive timestamps record our capture, not the original issuer release.

**Taiwan attribution:** Securities and Futures Bureau, Financial Supervisory Commission (FSC), Taiwan — [Monthly Operating Revenue of Listed Companies (dataset 18420)](https://data.gov.tw/dataset/18420) and [Monthly Operating Revenue of OTC Companies (dataset 56510)](https://data.gov.tw/dataset/56510). Reused under the [Taiwan Open Government Data License v1.0](https://data.gov.tw/en/license).
