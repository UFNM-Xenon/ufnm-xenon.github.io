# ufnm-xenon.github.io
Quartermark: search-first company research, refreshed after the nightly source refresh.

The default view is only company search. Results load from the existing published
SEC JSON endpoints after a query; the latest reported period appears first, with
history available on request. Detailed research, source downloads and receipt URLs
remain accessible, but are not embedded in the landing page or a dropdown.
The shared search UI lives in `preview/e/site/search.js`; production builds bundle
it with current operating-data coverage instead of publishing the raw SEC export UI.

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
