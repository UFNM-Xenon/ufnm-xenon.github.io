#!/usr/bin/env python3
"""Draft insurer calls: last reported members plus the CMS change since then.

This only writes unsealed drafts to a separate folder. It never writes receipts,
requests a timestamp or publishes. A draft is not a forecast record.

    python pipeline/receipts/draft_cms_change.py 2026Q4 --output /private/drafts

To issue an approved draft, before the insurer reports: copy its .json and .sha256
into receipts/, run anchor.py with its ID, then build and verify.
"""
import argparse
import csv
from datetime import datetime, timezone
from fractions import Fraction
import json
from math import ceil
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from pipeline.receipts.canonical import canonical_bytes, digest  # noqa: E402
from pipeline.site.cms_delta_backtest import available, compare, previous  # noqa: E402

CIKS = {"ALHC": "0001832466", "CVS": "0000064803", "ELV": "0001156039", "HUM": "0000049071", "UNH": "0000731766"}
SLUGS = {"ALHC": "alignment", "CVS": "cvs", "ELV": "elevance", "HUM": "humana", "UNH": "unitedhealth"}
# The first Humana call stays the scored headline; a new one is a later version.
EARLIER = {("HUM", "2026Q4"): ("2026-12-humana-ma", "2")}
LAG_DAYS = 15
LEVEL = Fraction(4, 5)


def month(quarter):
    return f"{quarter[:4]}-{int(quarter[-1]) * 3:02d}"


def months_after(start, end):
    year, number = map(int, start.split("-"))
    while (current := f"{year}-{number:02d}") < end:
        year, number = (year + 1, 1) if number == 12 else (year, number + 1)
        yield f"{year}-{number:02d}"


def owner(parent_map, contract, period):
    return next((row["ticker"] for row in parent_map if row["contract_number"] == contract
                 and row["valid_from"] <= period <= row["valid_to"]), None)


def relabelled(ticker, start, end, parent_map, reports):
    """Members that CMS moved in or out by renaming a contract's parent.

    A contract present under another parent the month before is not enrollment
    growth. New and ended contracts are real changes and stay in.
    """
    moves = []
    for period in months_after(start, end):
        before = f"{int(period[:4]) - (period[5:] == '01'):04d}-{(int(period[5:]) - 2) % 12 + 1:02d}"
        for row in reports(period):
            if not row["previous_parent"] or not row["current_parent"] or row["previous_parent"] == row["current_parent"]:
                continue
            old, new = owner(parent_map, row["contract_number"], before), owner(parent_map, row["contract_number"], period)
            if (old == ticker) == (new == ticker):
                continue
            joined = new == ticker
            count = row["current_members"] if joined else row["previous_members"]
            if not count:
                raise ValueError(f"{row['contract_number']} changed parent without a published count; review by hand")
            moves.append({"contract": row["contract_number"], "period": period, "from": row["previous_parent"],
                          "to": row["current_parent"], "members": int(count) if joined else -int(count)})
    return moves


def half_width(rows, quarter):
    """Finite-sample 80% bound on past errors for the same fiscal quarter only."""
    past = [row for row in compare(rows, LAG_DAYS) if row["quarter"][-1] == quarter[-1] and row["quarter"] < quarter]
    errors = sorted(row["errors"]["last_plus_cms_change"] for row in past)
    rank = ceil(LEVEL * (len(errors) + 1))
    if rank > len(errors):
        raise ValueError("Too few past quarters for an 80% range")
    return errors[rank - 1], [row["ticker"] for row in past]


def vintage(vintages, period):
    release = next(r for r in vintages["releases"] if r["source"] == "cms" and r["period"] == period)
    return release["vintages"][-1]


def draft(ticker, quarter, issued, code_commit, data):
    prior = previous(quarter)
    actual = next(r for r in data["actuals"] if r["ticker"] == ticker and r["quarter"] == prior)
    if not actual["value"]:
        raise ValueError(f"No reported {prior} membership for {ticker}")
    start, end = month(prior), month(quarter)
    old, new = vintage(data["vintages"], start), vintage(data["vintages"], end)
    count = lambda source: next(row["value"] for row in source["rows"] if row["series"] == ticker)
    moves = relabelled(ticker, start, end, data["parent_map"], data["reports"])
    adjustment = sum(move["members"] for move in moves)
    point = actual["value"] + count(new) - count(old) - adjustment
    width, sampled = half_width(data["sensitivity"], quarter)
    sample, own = len(sampled), sampled.count(ticker)
    low, high = round(point * (1 - width)), round(point * (1 + width))
    filing = actual["actual_filing"]
    earlier, version = EARLIER.get((ticker, quarter), (None, "1"))
    last_year = next((r for r in data["actuals"] if r["ticker"] == ticker
                      and r["quarter"] == f"{int(quarter[:4]) - 1}{quarter[4:]}"), {})
    reported = (last_year.get("actual_filing") or {}).get("sec_accepted_at_utc")
    if not reported:
        raise ValueError(f"No past reporting date for {ticker}")
    # Keep the archive's exact capture time so each input can be matched to it.
    exact = lambda stamp: datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    inputs = [
        {"source_id": "issuer_reported_members", "url": filing["exhibit_url"], "file_sha256": filing["exhibit_sha256"],
         "period": start, "value": str(actual["value"]), "first_seen_utc": exact(filing["sec_accepted_at_utc"]),
         "availability_basis": "sec_acceptance"},
        *({"source_id": "cms_monthly_enrollment_contract", "url": source["url"], "file_sha256": source["artifact_sha256"],
           "period": period, "value": str(count(source)), "first_seen_utc": exact(source["first_seen_at"]),
           "availability_basis": "archive_capture"} for source, period in ((old, start), (new, end))),
    ]
    caveats = ["CMS counts and company-reported membership can use different definitions.",
               f"Company definition: {actual['definition']}",
               f"The range comes from {sample} retrospective quarters across {len(set(sampled))} insurers, "
               f"{own} of them from this company. It has not been tested on live calls.",
               "CMS suppresses contract counts of 10 or fewer."]
    for move in moves:
        source = vintage(data["vintages"], move["period"])
        inputs.append({"source_id": f"cms_relabelled_contract:{move['contract']}", "url": source["url"],
                       "file_sha256": source["artifact_sha256"], "period": move["period"], "value": str(move["members"]),
                       "first_seen_utc": exact(source["first_seen_at"]), "availability_basis": "archive_capture"})
        caveats.append(f"CMS changed the parent of contract {move['contract']} from {move['from']} to {move['to']} in "
                       f"{move['period']}. Its {abs(move['members']):,} members are not counted as growth. "
                       "The company may treat them differently.")
    payload = {
        "schema_version": "receipt/2", "receipt_id": f"{end}-{SLUGS[ticker]}-ma" + (f"-v{version}" if earlier else ""),
        "version": version, "supersedes": earlier, "series_ids": [f"cms:{ticker}"],
        "company": {"name": data["names"][ticker], "ticker": ticker, "cik": CIKS[ticker]}, "kind": "nowcast_complete",
        "target": {
            "metric_id": "ma_members_reported",
            "definition": f"{'Reported Health Plan' if ticker == 'ALHC' else 'Reported Medicare Advantage'} members, {end}",
            "period_end": available(quarter, 0).date().isoformat(), "resolution_source": "edgar_8k_earnings_exhibit",
            "expected_resolution_date": f"{int(reported[:4]) + 1}{reported[4:7]}",
            "expected_resolution_basis": f"Same month as the prior-year filing ({reported[:10]}); date not announced.",
            "fallback_resolution_source": "10-K or 10-Q",
        },
        "estimate": {"unit": "members", "point": str(point), "interval": {"level": "0.80", "low": str(low), "high": str(high)},
                     "interval_method": "pooled_same_quarter_abs_error_v1",
                     "interval_method_params": {"half_width_pct": f"{float(100 * width):.4f}", "n_history": str(sample),
                                                "n_this_company": str(own), "assumed_cms_lag_days": str(LAG_DAYS), "evidence": "retrospective"}},
        "method": {"id": "last_reported_plus_cms_change", "version": "1.0.0", "code_commit": code_commit,
                   "description": f"Members the company reported for {start}, plus the change in its CMS contract total from "
                                  f"{start} to {end}, excluding contracts CMS moved between parents."},
        "inputs": inputs, "information_cutoff_utc": max((row["first_seen_utc"] for row in inputs), key=lambda stamp: datetime.fromisoformat(stamp.replace("Z", "+00:00"))), "issued_utc": issued,
        "scoring_rule": {"headline_metric": "abs_pct_error", "also_report": ["signed_error", "interval_hit"],
                         "headline_version_rule": "earliest_version_per_target",
                         "notes": "Score against the figure first reported. Record later restatements without rescoring."},
        "caveats": caveats, "disclaimer": "Experimental research. Not investment advice.",
    }
    canonical_bytes(payload)
    return payload


def load(root=ROOT):
    read = lambda path: json.loads((root / path).read_text())
    def reports(period):
        path = root / f"data/reports/cms_contract_diff_{period}.csv"
        if not path.exists():
            raise ValueError(f"No contract comparison for {period}")
        with path.open(newline="") as source:
            return list(csv.DictReader(source))
    with (root / "data/cms_parent_map.csv").open(newline="") as source:
        parent_map = list(csv.DictReader(source))
    labels = read("pipeline/site/labels.json")
    return {"actuals": read("data/issuer-actuals.json")["rows"], "sensitivity": read("data/cms-sensitivity.json")["rows"],
            "vintages": read("components/vintages.json"), "parent_map": parent_map, "reports": reports,
            "names": {ticker: labels[f"cms:{ticker}"] for ticker in CIKS}}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("quarter", help="for example 2026Q4")
    parser.add_argument("--output", type=Path, required=True, help="a folder outside this repository")
    args = parser.parse_args()
    output = args.output.resolve()
    if output == ROOT or ROOT in output.parents:
        parser.error("Drafts must stay outside the public repository")
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    issued = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    data = load()
    output.mkdir(parents=True, exist_ok=True)
    for ticker in CIKS:
        payload = draft(ticker, args.quarter, issued, commit, data)
        raw = canonical_bytes(payload)
        (output / f"{payload['receipt_id']}.json").write_bytes(raw)
        (output / f"{payload['receipt_id']}.sha256").write_text(digest(raw))
        estimate = payload["estimate"]
        print(f"DRAFT {payload['receipt_id']:28} {int(estimate['point']):>10,}  80% {int(estimate['interval']['low']):,} to {int(estimate['interval']['high']):,}")


if __name__ == "__main__":
    main()
