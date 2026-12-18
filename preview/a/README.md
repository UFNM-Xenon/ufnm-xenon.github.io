# Preview A — The research edition

An isolated, noindex design study at `/preview/a/`. The existing public site,
archives, and append-only receipts are not modified. Nothing here is a forecast
or an accuracy claim.

## Build

From the repository root, run `python preview/a/build.py`. It reads the published
snapshot only, writes exclusively below this folder, and does not call sources.
Serve the **repository root**, not this folder, because original stylesheets and
public search data remain at their existing paths.

The landing page, company search, track record, methodology, and component tracker
are available in this edition. Company research files, filing sources, data
downloads, and exact receipt artifacts open the unmodified current site. The
search uses the current site's published SEC index and data shards; it runs no
collector. Static pilot pages do not hydrate the live Next app, preventing its
router from taking over preview links.

Typography: Libre Caslon Display by Impallari Type, distributed under the SIL
Open Font License; see `OFL.txt`. All preview fonts are served locally.
