# Component Tracker changelog

## Unreleased

- Add a page for receipt/2 insurer calls that shows the arithmetic from sealed inputs, and a tool that writes unsealed drafts outside this repository. No receipt is issued.
- Do not count a contract as enrollment growth when CMS only changed its parent name.
- Say when a price window ends after the SEC snapshot instead of reporting that no filing was found, and flag one-day doublings or halvings as possible splits.
- Add year-on-year change to company results, and name fourth quarters that SEC data does not tag separately. Q4 is not derived: full year minus nine months fails where the full year was restated.
- Remove full-year figures that filers tagged as a quarter.
- Label bank and airline feeds as regulator reference data and keep their figures on one line on phones.
- Link timestamped calls and evidence from the search page.
- Add a retrospective comparison of "last reported + CMS change" with repeating the last reported figure. No receipt is issued or changed.
- Preserve original forecast receipts and publish independent timestamp verification and migration notes alongside them.
- Publish upgraded OpenTimestamps proofs only after Bitcoin verification.
- Introduce the component scoreboard, company histories, provenance links, receipt details and a verification guide. Keep Taiwan off the scoreboard pending validation.
- Read receipt statuses from append-only annotation revisions.
- Show exact source-linked company history values below each chart.
- Use and lint one standard experimental-research disclaimer and human-readable status labels across the tracker and verification pages.
- Audit tracker observations and receipt-input provenance against the archived capture records; document the inputs still needed to validate the forecast and backtest.
- Compare original CMS file scope and enrollment changes, and reconcile original NJ brand tables with published state totals.
- Enforce documented CMS parent mapping or exclusion for large candidate contracts in the latest archived release.
