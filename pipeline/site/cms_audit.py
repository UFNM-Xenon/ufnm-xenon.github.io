"""Check the latest CMS contract census without fetching raw releases in CI."""
import csv
from datetime import datetime
import json
import re


CANDIDATE_PARENT = re.compile(
    r"humana|unitedhealth|optum|cvs|aetna|elevance|anthem|wellpoint|amerigroup|simply|caremore|mmm|healthsun"
    r"|centene|wellcare|healthnet|ambetter|alignment"
)
TICKERS = {"HUM", "UNH", "CVS", "ELV", "CNC", "ALHC"}


def diff_census(rows, ma_types):
    records = {}
    for contract, organization_type, parent, enrollment in rows:
        if re.sub(r"[^a-z0-9]", "", organization_type.lower()) not in ma_types:
            continue
        if contract in records:
            raise ValueError(f"Duplicate CMS contract: {contract}")
        records[contract] = (parent, None if enrollment in {"", "*"} else int(enrollment.replace(",", "")))
    return records


def monthly_diff(previous, current):
    for contract in sorted(previous.keys() | current.keys()):
        old, new = previous.get(contract), current.get(contract)
        changed = old is None or new is None or old[0] != new[0]
        if not changed and old[1] is not None and new[1] is not None:
            changed = 5 * abs(new[1] - old[1]) > old[1]
        if changed:
            yield (contract, *(old or ("", "")), *(new or ("", "")))


def check_contracts(period, rows, mapping):
    active = {}
    for row in mapping:
        if not row["valid_from"] <= period <= (row["valid_to"] or "9999-12"):
            continue
        contract = row["contract_number"]
        if (contract in active or row["ticker"] not in TICKERS | {"EXCLUDE"}
                or not all(row[k].strip() for k in ("reason", "source_url", "parent_org_string_seen"))):
            raise ValueError(f"Invalid or overlapping CMS mapping for {contract}")
        active[contract] = row

    seen, unmapped = set(), []
    for row in rows:
        contract, parent, members = row["contract_number"], row["parent"], int(row["members"])
        if not re.fullmatch(r"[A-Z0-9]\d{4}", contract) or contract in seen or members < 0:
            raise ValueError(f"Invalid or duplicate CMS census contract: {contract}")
        seen.add(contract)
        if contract in active:
            if active[contract]["parent_org_string_seen"] != parent:
                raise ValueError(f"CMS mapping needs review for {contract}: new parent {parent}")
        elif members >= 1000 and CANDIDATE_PARENT.search(re.sub(r"[^a-z0-9]", "", parent.lower())):
            unmapped.append(f"{contract} ({parent}, {members:,})")
    if unmapped:
        raise ValueError("Unmapped CMS contracts: " + ", ".join(sorted(unmapped)))


def check_latest(root):
    releases = json.loads((root / "components/vintages.json").read_bytes())["releases"]
    release = max((r for r in releases if r["source"] == "cms"), key=lambda r: r["period"])
    vintage = max(release["vintages"], key=lambda v: datetime.fromisoformat(v["first_seen_at"].replace("Z", "+00:00")))
    period, digest = release["period"], vintage["artifact_sha256"]
    with (root / "data/reports/cms_latest_contract_census.csv").open(newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    if not rows or {(r["period"], r["sha256"]) for r in rows} != {(period, digest)}:
        raise ValueError(f"CMS census does not match latest published vintage: {period} ({digest})")
    with (root / "data/cms_parent_map.csv").open(newline="", encoding="utf-8") as f:
        check_contracts(period, rows, csv.DictReader(f))
