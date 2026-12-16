"""Compare archived CMS and filing values using only observable inputs."""
import csv
from datetime import datetime
from decimal import Decimal


def timestamp(value):
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.utcoffset() is None:
        raise ValueError("Backtest timestamps require a timezone")
    return dt


def previous_quarter(period):
    year, month = map(int, period.split("-"))
    if month not in (3, 6, 9, 12):
        raise ValueError(f"Not a calendar quarter end: {period}")
    return f"{year - (month == 3):04d}-{month - 3 or 12:02d}"


def compare(component, reported):
    for period, actual in sorted(reported.items()):
        prior_period = previous_quarter(period)
        prior = reported.get(prior_period)
        current_component, prior_component = component.get(period), component.get(prior_period)
        if not (prior and current_component and prior_component and actual["published_utc"]
                and prior["published_utc"] and int(actual["members"]) > 0):
            continue
        cutoff = timestamp(current_component["first_seen_at"])
        if not (max(timestamp(prior["published_utc"]), timestamp(prior_component["first_seen_at"]))
                <= cutoff < timestamp(actual["published_utc"])):
            continue
        current, previous = current_component["value"], prior_component["value"]
        walk = int(prior["members"])
        observed = Decimal(actual["members"])
        errors = tuple(abs(Decimal(estimate) - observed) / observed for estimate in
                       (current, walk, walk + current - previous))
        yield period, errors, actual, prior, current_component, prior_component


def archived_comparisons(root, series):
    with (root / "data/reports/cms_backtest_actuals.csv").open(newline="") as f:
        reported = {}
        for row in csv.DictReader(f):
            periods = reported.setdefault(row["ticker"], {})
            period = row["quarter_end"]
            if period in periods:
                raise ValueError(f"Duplicate backtest actual: {row['ticker']} {period}")
            periods[period] = row
    return {ticker: list(compare({p["period"]: p for p in series.get(f"cms:{ticker}", [])}, periods))
            for ticker, periods in reported.items()}
