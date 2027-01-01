# Component Tracker changelog

## Unreleased

- Say when a price window was not fully checked instead of reporting that no filing was found, and flag one-day doublings or halvings as possible splits.
- Add year-on-year change to company results, and name fourth quarters that SEC data does not tag separately.
- Remove full-year figures that filers tagged as a quarter.
- Add the research tool at `/research/` and link it from the home page and every company result.
- Lead every company result with price drivers and a unified alternative-data dashboard; match Exhibit 99.1, Form 4 and 13F filing dates to IEX price moves.
- Preserve original forecast receipts and publish independent timestamp verification and migration notes alongside them.
- Publish upgraded OpenTimestamps proofs only after Bitcoin verification.
- Introduce the component scoreboard, company histories, provenance links, receipt details and a verification guide. Keep Taiwan off the scoreboard pending validation.
- Read receipt statuses from append-only annotation revisions.
- Show exact source-linked company history values below each chart.
- Use and lint one standard experimental-research disclaimer and human-readable status labels across the tracker and verification pages.
- Audit tracker observations and receipt-input provenance against the archived capture records; document the inputs still needed to validate the forecast and backtest.
- Compare original CMS file scope and enrollment changes, and reconcile original NJ brand tables with published state totals.
- Enforce documented CMS parent mapping or exclusion for large candidate contracts in the latest archived release.
