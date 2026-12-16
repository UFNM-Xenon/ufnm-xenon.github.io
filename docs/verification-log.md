# Component archive verification

## CMS February/March 2025

The App-host originals for January–April 2025 match the four published vintage SHA-256 digests. Each CSV has the same verbatim header, SHA-256 `d97e30d284bdaaa37ef5924fc9e41ab48801fd1413ff9dd2f4cfaeb385399a5a` (line terminator excluded), and the same 11 distinct Plan Type values.

| Month | URL basename | CSV rows | Eligible MA rows | National PACE rows | Humana change | CVS change |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 2025-01 | monthly-enrollment-contract-january-2025.zip | 976 | 700 | 187 | — | — |
| 2025-02 | monthly-report-contract-february-2025.zip | 976 | 700 | 187 | +86,484 | +83,688 |
| 2025-03 | monthly-report-contract-march-2025.zip | 978 | 700 | 189 | −26,396 | +11,377 |
| 2025-04 | monthly-enrollment-contract-april-2025.zip | 978 | 700 | 189 | −2,622 | +10,497 |

The March count difference is two National PACE rows, outside the MA inclusion rule. The raw files reproduce the recorded company moves. There is no evidence that the alternate filenames changed file scope; this does not establish why enrollment moved.

## NJ DraftKings

All 54 originals match the App-host transfer manifest; the 22 originals for January 2025–October 2026 also match the published vintage digests. The parser extracted 996 rows and reconciled all 44 brand tables (internet gaming and online sportsbook) exactly to the PDF's printed statewide totals. See [source digests](../data/reports/nj_original_digests.csv), [reconciliation](../data/reports/nj_brand_reconciliation.csv), and [extracted brand rows](../data/reports/nj_brand_rows.csv). A blank ticker marks a row outside the tracked brand mapping; it is still counted in the total.

The [reviewed licensee aliases](../data/nj_licensee_aliases.csv) normalize known layout-extraction fragments in the derived rows. In the March and July 2026 PDFs, the Caesars Sportsbook Monmouth rows picked up stray `Ca` or `Cae` tokens; the July Prime row also picked up `n C` before its CIENJ (Harrah's) label. The aliases apply only to the specified brand and table. They do not combine the separate Caesars Sportsbook CIENJ (Tropicana) rows or change any monetary values.

The 32 older PDFs report monthly revenue by **licensee**, not brand; their statewide totals cannot be used to validate missing historical DraftKings rows. The handle tables examined report industry activity, not handle by brand. The older handle table is based on wagers taken, whereas the October 2026 report's completed-events table is not an interchangeable measure. No consistent 24-month hold series was established. v1 reproduces and the normalized Aug–Oct iGaming ratio is 1.053132466254179, but no v2 was issued. It needs comparable DraftKings and GNOG brand-month gross revenue covering August 2022–October 2026 (including the model warm-up) and matching monthly online handle and gross revenue for the sportsbook fallback. The delivered press-release PDFs do not contain those historical brand rows; a cleared source for them has not been identified.

[May 2022](https://www.nj.gov/oag/ge/docs/Financials/PressRelease2022/May2022.pdf) records GNOG's May 4 license surrender and May 5 switch to Golden Nugget reporting. This matches the [issuer's May 5 acquisition close](https://www.sec.gov/Archives/edgar/data/1883685/000188368522000015/dkng-50622x8xkexx991.htm). The Golden Nugget licensee's current-month iGaming row was blank in [April 2022](https://www.nj.gov/oag/ge/docs/Financials/PressRelease2022/April2022.pdf), $29,693,191 in May, and $35,705,464 in [June](https://www.nj.gov/oag/ge/docs/Financials/PressRelease2022/June2022.pdf). The [May 2023 release](https://www.nj.gov/oag/ge/docs/Financials/PressRelease2023/May2023.pdf) explicitly combines GNOG with Golden Nugget for the 2022 comparison and prints $34,603,763 for the same prior month. This is a reporting-base change, not an operator YoY observation. The originals validate the cutover date, but do not establish a clean brand-level YoY at the boundary.

## Elevance and Centene filings

At the December 2025–January 2026 step, Elevance's CMS MA count fell 308,364. The 42 retained contracts contributed −381,324, four entrants +82,406 and three exits −9,446. Three retained contracts with the same reported parent explain most of the net decline: H3447 (−110,448), H3655 (−120,754) and H9525 (−45,706). This identifies where the observed decline occurred, not why the brief's backtest showed no gain. The CMS history alone does not establish whether Elevance reports dual-eligible members in Medicaid or establish acquisition dates. The four recent quarter-end checks do not show a persistent aggregate divergence.

| Quarter | CMS members | Reported MA members | CMS / reported − 1 | SEC exhibit SHA-256 |
| --- | ---: | ---: | ---: | --- |
| [2025 Q4](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000006/a4q2025elvearningsrelease.htm) | 2,235,148 | 2,230,000 | +0.231% | `2678cfd720e53ff705b7c68c2f0f339175d7dcea0a3e674c3fae66f4ced6f27a` |
| [2026 Q1](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000039/a1q2026elvearningsrelease.htm) | 1,907,800 | 1,899,000 | +0.463% | `dca7e60e18d8e3675c4c8c6321ac5f323a5155a3fff951e91d5fff2c6b5df69a` |
| [2026 Q2](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000058/a2q2026elvearningsrelease.htm) | 1,899,376 | 1,897,000 | +0.125% | `954321ec4030682a71b171a2ff824c0d0d1bfb217cfed4b26f0a88f384465e9f` |
| [2026 Q3](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000068/a3q2026elvearningsrelease.htm) | 1,900,869 | 1,898,000 | +0.151% | `0dbac280c63f16d6af2fb21175e6b45cb1383e9c8c65b6102d42bc6c10216a53` |

[Centene's Q3 2026 exhibit](https://www.sec.gov/Archives/edgar/data/1071739/000107173926000194/a20261027ex991pressrelease.htm), SHA-256 `c36f3caebb9211f5e6f61b51515eff33fd9001a280cc106062d7629e54f28322`, lists PDP membership separately. The Medicare membership footnote includes MA, Medicare Supplement and Applicable Integrated Plans. Do not use that row as an MA-only actual. SEC exhibits captured 2026-12-16 UTC; exhibit acceptance times are not original publication evidence.

**Elevance follow-up — retrospective diagnostic only.** The reported MA count also fell between [2025 Q4](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000006/a4q2025elvearningsrelease.htm) and [2026 Q1](https://www.sec.gov/Archives/edgar/data/1156039/000115603926000039/a1q2026elvearningsrelease.htm), from 2,230,000 to 1,899,000 (−331,000); the matching quarter-end CMS count fell 327,348. This weighs against a CMS-only artifact as an explanation for the aggregate decline. It does not identify the issuer's treatment of specific contracts or dual-eligible members.

Using the [archived monthly CMS counts](../components/data.json) and [derived EDGAR actuals](../data/reports/cms_backtest_actuals.csv), the eleven common quarters from 2024 Q1 through 2026 Q3 give the retrospective errors below. For each quarter, compare the quarter-end CMS count, the prior issuer count, that prior count plus the quarter-on-quarter CMS change, and the issuer count a year earlier against the current issuer count. Each cell is the mean of the per-quarter absolute percentage errors. This is an after-the-fact check, not a point-in-time forecast score.

| Calendar quarter | n | CMS as-is | Random walk | RW + CMS delta | Seasonal naive |
| --- | ---: | ---: | ---: | ---: | ---: |
| All | 11 | 0.335% | 2.815% | 0.299% | 8.861% |
| Q1 | 3 | 0.315% | 9.100% | 0.554% | 10.362% |
| Q2 | 3 | 0.189% | 0.265% | 0.169% | 10.061% |
| Q3 | 3 | 0.214% | 0.427% | 0.026% | 9.311% |
| Q4 | 2 | 0.768% | 0.796% | 0.523% | 4.137% |

The archived series does not reproduce the brief's no-gain result. The original diagnostic's sample, method and vintage cutoffs are still missing, so the cause remains unresolved and no headline claim changes.

## CMS mapping and audit coverage

The January AEP fixture uses the original December 2025 and January 2026 ZIPs authenticated against the public vintage hashes. Offline `parse_cms` on those ZIPs reproduces all six published parent rollups and fixture changes. [AEP national totals](../data/reports/cms_aep_totals.json) sum numeric enrollment for the same eligible MA plan types across all contracts, not just tracked parents; suppressed or blank counts are excluded. The historical page does not claim a contemporaneous anchor or original publication time.

The [87 ZIP digests](../data/reports/cms_vintage_digests.csv) all match published vintages. Their period endpoints are May 2018 and December 2026, with gaps; the 141 off-path historic CMS URLs were not fetched. The March 2018 URL contains `Monthly_Report_By_Contract_2018_05.csv`, so that artifact is catalogued under May, not March. The [parent map](../data/cms_parent_map.csv) covers accepted exact CMS labels and explicit exclusions for observed, consecutive periods only. The [Elevance history](../data/reports/cms_elevance_contract_history.csv) preserves the original enrollment field, including suppression. The [January 2026 diff](../data/reports/cms_contract_diff_2026-01.csv) is one of 85 reports for adjacent authenticated releases. The diff flags new/removed MA rows, reported parent changes and enrollment moves above 20% only when both counts are observed. Where a structural change is reported, suppressed enrollment is blank, not zero. A diff does not assign a cause.

The December 2026 candidate scan flagged H3219 (Allina/Aetna, 57,131) and H8947 (WVU Health System, 13,032). Both now have dated exclusions in the map. The Pages verification suite checks the [latest MA census](../data/reports/cms_latest_contract_census.csv) against the published vintage period and digest and fails for matching unmapped contracts with at least 1,000 members. A changed parent string requires review even for an explicitly excluded contract.

For an archive refresh, use kpi-signal's offline `backend.component_cms_audit.census(raw_zip_bytes, period)` to export one row per MA contract to the latest census CSV, with its period, original ZIP SHA-256, contract number, reported parent and members. Update the map for that month after reviewing changes. CI checks these derived records without fetching the ZIP. Backtest tables remain subject to the filing requirements below.

## Backtest and publication timing

The earlier headline scores came without a row-level input or run artifact. The sealed Humana receipt explicitly uses CMS as-is; that does not identify the method used for the earlier headline. The December 2026 EDGAR transfers yield independently sourced MA membership figures for all 15 quarters from 2023 Q1 to 2026 Q3 for UnitedHealth, CVS, Elevance and Humana. The Humana figures come from its detailed Ex-99.2 exhibits, including the Q3 2026 exhibit from the prior private cache. The two CVS leadership filings did not qualify as earnings sources.

The tracker’s quarterly table compares CMS as-is, random walk and random walk plus CMS delta on the same eligible company-quarters. The [derived filing figures](../data/reports/cms_backtest_actuals.csv) record the SEC accession and acceptance time separately. Acceptance establishes that the exhibit was public by then, not that it was first public then. Blank `published_utc` means issuer first-public time is not established. The prior CMS capture and prior issuer actual must be available by the current CMS capture cutoff, which must precede the current issuer actual's first public time. Even using SEC acceptance as a bound, **all 60 matched quarter-end CMS observations were captured after acceptance**. Consequently no company-quarter qualifies and the public comparison remains unscored.

The Humana rows support the same retrospective diagnostic as Elevance. Across the 11 common quarters from 2024 Q1 through 2026 Q3, Humana's mean absolute percentage errors are 0.132% CMS as-is, 2.877% random walk, 0.176% random walk plus CMS delta, and 9.598% seasonal naive. These are not point-in-time scores and do not change headline claims.

The offline Q3 2026 resolver dry run proposed 7,185,200 members for Humana, 7,605,000 for UnitedHealth and 4,229,000 for CVS from the cited exhibits. Each proposal remains human-unconfirmed and unscored; no receipt or resolution was published. Keep the underlying SEC files private.

The 228 CMS vintage records all come from the December 2026 snapshot backfill; they are not a live capture log. Upcoming months need a genuine contemporaneous UTC first capture (retain the period and exact CMS ZIP URL), not another bulk archive run. Without the live capture log and same-quarter first-public issuer timestamps, neither day `L` nor minimum lead `N` can be calculated.

## Taiwan

The available November release capture supplies a same-release prior-year comparison, not a prior-month field. The Taiwan section remains out of navigation pending independent company-release checks and approval of the dataset delivery route. No new Taiwan source requests were made from this environment. Historic provenance is not relabeled as a different source.

For the November 2026 cross-check, obtain actual original listed and OTC releases from [data.gov.tw dataset 18420](https://data.gov.tw/dataset/18420) and [56510](https://data.gov.tw/dataset/56510) via a cleared data.gov.tw delivery route. Existing legacy records cannot be used as official dataset captures. The brief names the required comparison artifacts but not their URLs: TSMC's November 2026 monthly revenue release and Hon Hai's November 2026 monthly sales release (also Quanta and Wiwynn for their flagged values). Data Sourcing and Compliance must establish the direct release URLs and permission before use; no company-site collector or MOPS fallback is approved.

## Tracker provenance

The offline site test cross-checks every displayed monthly observation's period, URL, UTC capture and digest with the vintage manifest, then checks the corresponding rendered table and chart links. It also audits the source links on both receipt pages. Offline hashing corroborated 87 CMS archives and all 22 published NJ originals. App-host transfer captures are not CMS publication timestamps and do not replace the original published vintage timestamps.

## Timestamp checks

Both legacy payloads match the existing seal ledger without serialization or changes to the committed files. FreeTSA and DigiCert responses verified against the original payload bytes. OpenTimestamps proofs contain pending calendar attestations. They do not establish a Bitcoin timestamp yet.
