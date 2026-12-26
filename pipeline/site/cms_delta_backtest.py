"""Compare "last reported + CMS change" with repeating the last reported figure.

Retrospective only. CMS files here are backfills, so availability is an assumed
number of days after quarter end, not an observed publication time. SEC acceptance
is a proxy for the issuer's release. Nothing here is a forecast record.

    python pipeline/site/cms_delta_backtest.py [--lag-days 15] [--json]
"""
import argparse
from calendar import monthrange
from datetime import datetime, timedelta, timezone
from fractions import Fraction
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
METHODS = ("last_reported", "cms_level", "last_plus_cms_change")


def previous(quarter):
    year, number = int(quarter[:4]), int(quarter[-1])
    return f"{year - 1}Q4" if number == 1 else f"{year}Q{number - 1}"


def available(quarter, lag_days):
    year, month = int(quarter[:4]), int(quarter[-1]) * 3
    end = datetime(year, month, monthrange(year, month)[1], 23, 59, 59, tzinfo=timezone.utc)
    return end + timedelta(days=lag_days)


def accepted(row):
    return datetime.fromisoformat(row["sec_accepted_at_utc"].replace("Z", "+00:00"))


def compare(rows, lag_days):
    """Return scored quarters. Every method uses only what precedes the assumed date."""
    table = {(row["ticker"], row["quarter"]): row for row in rows}
    scored = []
    for (ticker, quarter), row in sorted(table.items()):
        prior = table.get((ticker, previous(quarter)))
        if not prior or not all(r["actual_members"] and r["cms_members"] and r["sec_accepted_at_utc"] for r in (row, prior)):
            continue
        origin = available(quarter, lag_days)
        if not accepted(prior) < origin < accepted(row):
            continue
        actual = row["actual_members"]
        estimates = (prior["actual_members"], row["cms_members"],
                     prior["actual_members"] + row["cms_members"] - prior["cms_members"])
        scored.append({"ticker": ticker, "quarter": quarter, "actual": actual,
                       "errors": dict(zip(METHODS, (Fraction(abs(e - actual), actual) for e in estimates)))})
    return scored


def summarise(scored):
    result = {}
    for name, first in (("Q1", True), ("Q2-Q4", False)):
        group = [r for r in scored if r["quarter"].endswith("Q1") == first]
        if group:
            result[name] = {"n": len(group), "wins_vs_last_reported": sum(
                r["errors"]["last_plus_cms_change"] < r["errors"]["last_reported"] for r in group),
                "mape_pct": {m: round(float(100 * sum(r["errors"][m] for r in group) / len(group)), 2) for m in METHODS}}
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--lag-days", type=int, default=15)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    summary = summarise(compare(json.loads((ROOT/"data/cms-sensitivity.json").read_text())["rows"], args.lag_days))
    if args.json:
        print(json.dumps({"lag_days": args.lag_days, "retrospective": True, "summary": summary}, indent=2))
        return
    print(f"Assumed CMS lag: {args.lag_days} days after quarter end. Retrospective, not a forecast record.")
    for name, row in summary.items():
        errors = "  ".join(f"{m}={row['mape_pct'][m]:.2f}%" for m in METHODS)
        print(f"{name:6} n={row['n']:<3} {errors}  wins vs last reported: {row['wins_vs_last_reported']}/{row['n']}")


if __name__ == "__main__":
    main()
