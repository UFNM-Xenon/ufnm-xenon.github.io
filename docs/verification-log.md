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

The App host needs these four original CMS ZIPs, not reserialized aggregates. Check their bytes against the vintage digests before comparing headers and row counts:

- [January 2025](https://www.cms.gov/files/zip/monthly-enrollment-contract-january-2025.zip) and [April 2025](https://www.cms.gov/files/zip/monthly-enrollment-contract-april-2025.zip): comparison months.
- [February 2025](https://www.cms.gov/files/zip/monthly-report-contract-february-2025.zip) and [March 2025](https://www.cms.gov/files/zip/monthly-report-contract-march-2025.zip): alternate filename pattern.

## NJ DraftKings

The 22 NJ captures from 2025-01 to 2026-10 contain brand-level internet gaming and online sportsbook revenue rows. They do not contain either statewide or operator handle, or the PDF's printed statewide totals. The public normalized iGaming series reproduces the trailing Aug–Oct YoY ratio (1.053132466254179) and the sealed v1 inputs reproduce its estimate. History is shorter than the proposed 36-month error and 24-month hold windows. A new receipt would require missing inputs; none was issued. [DraftKings' filing](https://www.sec.gov/Archives/edgar/data/1883685/000188368522000015/dkng-50622x8xkexx991.htm) confirms GNOG closed May 5, 2022. The archived revenue series starts after the acquisition, so the boundary test uses synthetic data.

For historical reconciliation, retain each original PDF from the 22 entries with `source == "nj"` in [the vintage manifest](../components/vintages.json): [January 2025](https://www.nj.gov/oag/ge/docs/Financials/PressRelease2025/January2025.pdf) through [October 2026](https://www.nj.gov/oag/ge/docs/Financials/PressRelease2026/October2026.pdf), inclusive. The manifest gives the recorded URL, digest and period for every file. Obtain the NJ releases for August 2022–December 2024 to supply the missing warm-up and evaluation months for a 36-observation monthly iGaming error history ending October 2026. Those files and the 2025–2026 PDFs would also establish whether complete operator handle or only statewide handle is available. Obtain [April 2022](https://www.nj.gov/oag/ge/docs/Financials/PressRelease2022/April2022.pdf), [May 2022](https://www.nj.gov/oag/ge/docs/Financials/PressRelease2022/May2022.pdf) and [June 2022](https://www.nj.gov/oag/ge/docs/Financials/PressRelease2022/June2022.pdf) for the GNOG cutover and the same three months of 2023 for a reported year-over-year comparison. For periods absent from the manifest, the App collector's URL pattern is `https://www.nj.gov/oag/ge/docs/Financials/PressRelease{YYYY}/{EnglishMonth}{YYYY}.pdf`; historical file availability has not been verified.

## Elevance and Centene filings

These published CMS aggregates are from `components/data.json` and match the source-linked company chart. The four recent quarter-end checks do not reproduce a large persistent divergence, but cannot adjudicate contract-by-contract movement, acquisition dates in the parent mapping, or what explains the original no-gain diagnostic.

| Quarter | CMS members | Reported MA members | CMS / reported − 1 | SEC exhibit SHA-256 |
| --- | ---: | ---: | ---: | --- |
| [2025 Q4](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000006/a4q2025elvearningsrelease.htm) | 2,235,148 | 2,230,000 | +0.231% | `2678cfd720e53ff705b7c68c2f0f339175d7dcea0a3e674c3fae66f4ced6f27a` |
| [2026 Q1](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000039/a1q2026elvearningsrelease.htm) | 1,907,800 | 1,899,000 | +0.463% | `dca7e60e18d8e3675c4c8c6321ac5f323a5155a3fff951e91d5fff2c6b5df69a` |
| [2026 Q2](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000058/a2q2026elvearningsrelease.htm) | 1,899,376 | 1,897,000 | +0.125% | `954321ec4030682a71b171a2ff824c0d0d1bfb217cfed4b26f0a88f384465e9f` |
| [2026 Q3](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000068/a3q2026elvearningsrelease.htm) | 1,900,869 | 1,898,000 | +0.151% | `0dbac280c63f16d6af2fb21175e6b45cb1383e9c8c65b6102d42bc6c10216a53` |

[Centene's Q3 2026 exhibit](https://www.sec.gov/Archives/edgar/data/1071739/000107173926000194/a20261027ex991pressrelease.htm), SHA-256 `c36f3caebb9211f5e6f61b51515eff33fd9001a280cc106062d7629e54f28322`, lists PDP membership separately. The Medicare membership footnote includes MA, Medicare Supplement and Applicable Integrated Plans. Do not use that row as an MA-only actual. SEC exhibits captured 2026-12-16 UTC; exhibit acceptance times are not original publication evidence.

For a contract-level Elevance diagnosis and versioned parent map, retain the original CMS ZIP for each period represented in [the vintage manifest](../components/vintages.json) (2008-01 to 2026-12; select `source == "cms"` and read each `vintages[].url`). Start with [December 2025](https://www.cms.gov/files/zip/monthly-enrollment-contract-december-2025.zip) and [January 2026](https://www.cms.gov/files/zip/monthly-enrollment-contract-january-2026.zip) to isolate the observed step. Review actual parent strings, plan types, ownership-effective dates and issuer footnotes. The aggregate archive has neither the contract identities needed to seed the map nor the contract rows needed to run the unmapped check on real data.

## Backtest and publication timing

The earlier headline scores came without a row-level input or run artifact. The sealed Humana receipt explicitly uses CMS as-is; that does not identify the method used for the earlier headline. The supported methods can be compared only on common quarters with traceable reported actuals and usable timestamps. The existing offline SEC cache covers Q3 2026 for Humana, UnitedHealth and CVS and Q4 2025–Q3 2026 for Elevance; this is not enough for per-quarter scoring with both a same-quarter-last-year and prior-quarter baseline. Four continuous quarters for Elevance are one quarter short even of a single seasonal comparison.

For backfill, use the SEC submissions records for [Humana](https://data.sec.gov/submissions/CIK0000049071.json), [UnitedHealth](https://data.sec.gov/submissions/CIK0000731766.json), [CVS](https://data.sec.gov/submissions/CIK0000064803.json), and [Elevance](https://data.sec.gov/submissions/CIK0001156039.json) to enumerate post-period 2.02 filings and accession-specific exhibits for each quarter under test, including the four warm-up quarters preceding the first scored quarter. For the four cached Elevance quarters, the immediately preceding needed exhibit is for the quarter ended 2025-09-30. Exact accession URLs for the missing exhibits and the original diagnostic's quarter selection are not established. Archive issuer first-public timestamps as well as filing acceptances; they are not interchangeable.

The 228 CMS vintage records all come from the December 2026 snapshot backfill; they are not a live capture log. Upcoming months need a genuine contemporaneous UTC first capture (retain the period and exact CMS ZIP URL), not another bulk archive run. Without the live capture log and same-quarter first-public issuer timestamps, neither day `L` nor minimum lead `N` can be calculated.

## Taiwan

The available November release capture supplies a same-release prior-year comparison, not a prior-month field. The Taiwan section remains out of navigation pending independent company-release checks and approval of the dataset delivery route. No new Taiwan source requests were made from this environment. Historic provenance is not relabeled as a different source.

For the November 2026 cross-check, obtain actual original listed and OTC releases from [data.gov.tw dataset 18420](https://data.gov.tw/dataset/18420) and [56510](https://data.gov.tw/dataset/56510) via a cleared data.gov.tw delivery route. Existing legacy records cannot be used as official dataset captures. The brief names the required comparison artifacts but not their URLs: TSMC's November 2026 monthly revenue release and Hon Hai's November 2026 monthly sales release (also Quanta and Wiwynn for their flagged values). Data Sourcing and Compliance must establish the direct release URLs and permission before use; no company-site collector or MOPS fallback is approved.

## Tracker provenance

The offline site test cross-checks every displayed monthly observation's period, URL, UTC capture and digest with the vintage manifest, then checks the corresponding rendered table and chart links. It also audits the source links on both receipt pages. This checks published references against the archive metadata; it is not a fresh download or hash verification of the unavailable CMS ZIP/NJ PDF originals.

## Timestamp checks

Both legacy payloads match the existing seal ledger without serialization or changes to the committed files. FreeTSA and DigiCert responses verified against the original payload bytes. OpenTimestamps proofs contain pending calendar attestations. They do not establish a Bitcoin timestamp yet.
