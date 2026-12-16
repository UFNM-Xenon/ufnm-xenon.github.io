# Component archive verification

## CMS February/March 2025

The published `components/vintages.json` contains normalized aggregates, not original ZIP bytes or headers.

| Month | URL basename | Tracked aggregates | Humana contracts | CVS contracts | Humana change | CVS change |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 2025-01 | monthly-enrollment-contract-january-2025.zip | 6 | 34 | 41 | — | — |
| 2025-02 | monthly-report-contract-february-2025.zip | 6 | 34 | 41 | +86,484 | +83,688 |
| 2025-03 | monthly-report-contract-march-2025.zip | 6 | 34 | 41 | −26,396 | +11,377 |
| 2025-04 | monthly-enrollment-contract-april-2025.zip | 6 | 34 | 41 | −2,622 | +10,497 |

The URL pattern change and the reported Humana/CVS February moves are reproduced. Equal counts do not establish equal contracts or plan types. Header fingerprint, source row count and plan-type comparison remain open; the result does not establish that the moves were enrollment churn.

## NJ DraftKings

The 22 NJ captures from 2025-01 to 2026-10 contain brand-level internet gaming and online sportsbook revenue rows. They do not contain either statewide or operator handle, or the PDF's printed statewide totals. The public normalized iGaming series reproduces the trailing Aug–Oct YoY ratio (1.053132466254179), but history is shorter than the proposed 36-month error and 24-month hold windows. A new receipt would require missing inputs; none was issued. The archived revenue series starts after the GNOG acquisition and cannot test the acquisition-period bridge.

## Taiwan

The available November release capture supplies a same-release prior-year comparison, not a prior-month field. The Taiwan section remains out of navigation pending independent company-release checks and approval of the dataset delivery route. No new Taiwan source requests were made from this environment. Historic provenance is not relabeled as a different source.

## Timestamp checks

Both legacy payloads match the existing seal ledger without serialization or changes to the committed files. FreeTSA and DigiCert responses verified against the original payload bytes. OpenTimestamps proofs contain pending calendar attestations. They do not establish a Bitcoin timestamp yet.
