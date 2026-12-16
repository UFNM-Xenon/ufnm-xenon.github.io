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

The 22 NJ captures from 2025-01 to 2026-10 contain brand-level internet gaming and online sportsbook revenue rows. They do not contain either statewide or operator handle, or the PDF's printed statewide totals. The public normalized iGaming series reproduces the trailing Aug–Oct YoY ratio (1.053132466254179) and the sealed v1 inputs reproduce its estimate. History is shorter than the proposed 36-month error and 24-month hold windows. A new receipt would require missing inputs; none was issued. [DraftKings' filing](https://www.sec.gov/Archives/edgar/data/1883685/000188368522000015/dkng-50622x8xkexx991.htm) confirms GNOG closed May 5, 2022. The archived revenue series starts after the acquisition, so the boundary test uses synthetic data.

## Elevance and Centene filings

These published CMS aggregates are from `components/data.json` and match the source-linked company chart. The four recent quarter-end checks do not reproduce a large persistent divergence, but cannot adjudicate contract-by-contract movement, acquisition dates in the parent mapping, or what explains the original no-gain diagnostic.

| Quarter | CMS members | Reported MA members | CMS / reported − 1 | SEC exhibit SHA-256 |
| --- | ---: | ---: | ---: | --- |
| [2025 Q4](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000006/a4q2025elvearningsrelease.htm) | 2,235,148 | 2,230,000 | +0.231% | `2678cfd720e53ff705b7c68c2f0f339175d7dcea0a3e674c3fae66f4ced6f27a` |
| [2026 Q1](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000039/a1q2026elvearningsrelease.htm) | 1,907,800 | 1,899,000 | +0.463% | `dca7e60e18d8e3675c4c8c6321ac5f323a5155a3fff951e91d5fff2c6b5df69a` |
| [2026 Q2](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000058/a2q2026elvearningsrelease.htm) | 1,899,376 | 1,897,000 | +0.125% | `954321ec4030682a71b171a2ff824c0d0d1bfb217cfed4b26f0a88f384465e9f` |
| [2026 Q3](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000068/a3q2026elvearningsrelease.htm) | 1,900,869 | 1,898,000 | +0.151% | `0dbac280c63f16d6af2fb21175e6b45cb1383e9c8c65b6102d42bc6c10216a53` |

[Centene's Q3 2026 exhibit](https://www.sec.gov/Archives/edgar/data/1071739/000107173926000194/a20261027ex991pressrelease.htm), SHA-256 `c36f3caebb9211f5e6f61b51515eff33fd9001a280cc106062d7629e54f28322`, lists PDP membership separately. The Medicare membership footnote includes MA, Medicare Supplement and Applicable Integrated Plans. Do not use that row as an MA-only actual. SEC exhibits captured 2026-12-16 UTC; exhibit acceptance times are not original publication evidence.

## Taiwan

The available November release capture supplies a same-release prior-year comparison, not a prior-month field. The Taiwan section remains out of navigation pending independent company-release checks and approval of the dataset delivery route. No new Taiwan source requests were made from this environment. Historic provenance is not relabeled as a different source.

## Timestamp checks

Both legacy payloads match the existing seal ledger without serialization or changes to the committed files. FreeTSA and DigiCert responses verified against the original payload bytes. OpenTimestamps proofs contain pending calendar attestations. They do not establish a Bitcoin timestamp yet.
