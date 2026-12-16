"""Normalize known PDF extraction artifacts in the NJ reconciliation."""
import csv


def licensee_aliases(root):
    with (root / "data/nj_licensee_aliases.csv").open(newline="", encoding="utf-8") as f:
        return {(row["metric"], row["brand"], row["raw_licensee"]): row["licensee"] for row in csv.DictReader(f)}


def normalize_licensee(aliases, metric, brand, licensee):
    return aliases.get((metric, brand, licensee), licensee)
