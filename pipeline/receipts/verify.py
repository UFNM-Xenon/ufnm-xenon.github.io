#!/usr/bin/env python3
"""Verify receipt bytes and timestamp signatures using Python and OpenSSL."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import sys

try:
    from .canonical import canonical_bytes, digest
except ImportError:
    from canonical import canonical_bytes, digest

ROOT = Path(__file__).resolve().parents[2]
LEGACY_DIGESTS = {
    "2026-12-draftkings-nj": "8b487d09ea2cbcc95d7ade44c92015891572944eec623ae7a90fe72e1f185f23",
    "2026-12-humana-ma": "94752b47b32f632854639abb804e23358d012848d37698796e4127677043670c",
}
TSA = {
    "freetsa": ("FreeTSA", "freetsa-cacert.pem", "freetsa-tsa.crt"),
    "digicert": ("DigiCert", "digicert-root.pem", None),
}


def openssl(*args):
    result = subprocess.run(
        [os.environ.get("OPENSSL", "openssl"), "ts", *map(str, args)],
        capture_output=True, text=True, env=dict(os.environ, LC_ALL="C"),
    )
    if result.returncode:
        raise ValueError(result.stderr.strip() or result.stdout.strip())
    return result.stdout


def verified_time(root, receipt_id, tsa):
    _, root_cert, signer = TSA[tsa]
    base = root / "receipts" / receipt_id
    payload = str(base) + ".json"
    request = str(base) + f".{tsa}.tsq"
    response = str(base) + f".{tsa}.tsr"
    text = openssl("-reply", "-in", response, "-text")
    match = re.search(r"^Time stamp:\s*(.+) GMT$", text, re.MULTILINE)
    if not match:
        raise ValueError("Missing RFC 3161 genTime")
    raw_date = match[1]
    fmt = "%b %d %H:%M:%S" + (".%f" if "." in raw_date else "") + " %Y"
    stamp = datetime.strptime(raw_date, fmt).replace(tzinfo=timezone.utc)
    args = ["-verify", "-in", response, "-CAfile", root / "tsa" / root_cert,
            "-attime", int(stamp.timestamp())]
    if signer:
        args += ["-untrusted", root / "tsa" / signer]
    openssl(*args, "-queryfile", request)
    openssl(*args, "-data", payload)
    return stamp.isoformat().replace("+00:00", "Z")


def read_receipt(root, receipt_id):
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", receipt_id):
        raise ValueError("Invalid receipt ID")
    base = root / "receipts" / receipt_id
    raw = Path(str(base) + ".json").read_bytes()
    payload = json.loads(raw)
    actual = digest(raw)
    if not isinstance(payload, dict):
        raise ValueError("Receipt must be a JSON object")
    if actual != LEGACY_DIGESTS.get(receipt_id):
        if payload.get("schema_version") != "receipt/2":
            raise ValueError("New receipts must use receipt/2")
        if canonical_bytes(payload) != raw or payload.get("receipt_id") != receipt_id:
            raise ValueError("Receipt is not canonical or has the wrong ID")
    if Path(str(base) + ".sha256").read_bytes() != actual.encode("ascii"):
        raise ValueError("Receipt SHA-256 mismatch")
    return payload, actual


def earliest_stamp(stamps):
    return min(stamps, key=lambda stamp: datetime.fromisoformat(stamp.replace("Z", "+00:00")),
               default=None)


def verify(root, receipt_id, require_anchors=False):
    payload, checksum = read_receipt(root, receipt_id)
    print(f"Receipt {receipt_id}")
    print(f"✓ SHA-256 of exact payload matches receipts/{receipt_id}.sha256")
    metadata = root / "receipts" / "anchors" / f"{receipt_id}.json"
    anchor = json.loads(metadata.read_bytes()) if metadata.exists() else {}
    if anchor and (anchor.get("receipt_id") != receipt_id or anchor.get("sha256") != checksum):
        raise ValueError("Anchor metadata does not match the receipt")
    recorded = {record["tsa"]: record["gen_time_utc"] for record in anchor.get("rfc3161", [])}
    checked = {}
    for tsa, (name, _, _) in TSA.items():
        response = root / "receipts" / f"{receipt_id}.{tsa}.tsr"
        if response.exists():
            checked[tsa] = verified_time(root, receipt_id, tsa)
            print(f"✓ RFC 3161 ({name}) timestamp valid: {checked[tsa]}")
        else:
            print(f"— RFC 3161 ({name}): proof not published")
    earliest = earliest_stamp(checked.values())
    if checked != recorded or anchor.get("official_timestamp_utc") != earliest:
        raise ValueError("Anchor metadata disagrees with verified timestamps")
    if require_anchors and set(checked) != set(TSA):
        raise ValueError("Both RFC 3161 proofs are required")
    proof = f"{receipt_id}.json.ots"
    upgraded = root / "proofs" / proof
    initial = root / "receipts" / proof
    if upgraded.exists() or initial.exists():
        path = upgraded if upgraded.exists() else initial
        state = "Bitcoin attestation published" if upgraded.exists() else "initial (pending) calendar proof"
        print(f"OpenTimestamps: {state}; {path.relative_to(root)}. Verify separately with the client or opentimestamps.org.")
    else:
        print("OpenTimestamps: proof not published")
    annotation = root / "receipts" / "annotations" / f"{receipt_id}.json"
    expected = payload.get("target", {})
    if not isinstance(expected, dict):
        expected = json.loads(annotation.read_bytes()) if annotation.exists() else {}
    if expected.get("expected_resolution_date"):
        print(f"Target resolves: {expected['expected_resolution_date']} ({expected['expected_resolution_basis']})")
    if earliest:
        print(f"Conclusion: this forecast existed no later than {earliest}.")
    else:
        print("No independent timestamp published; the hash alone does not establish timing.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt_id", nargs="?")
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--require-anchors", action="store_true")
    args = parser.parse_args()
    if args.all == bool(args.receipt_id):
        parser.error("specify one receipt ID or --all")
    ids = sorted(p.stem for p in (ROOT / "receipts").glob("*.json")) if args.all else [args.receipt_id]
    try:
        for receipt_id in ids:
            verify(ROOT, receipt_id, args.require_anchors)
    except (ValueError, OSError) as error:
        sys.exit(f"Verification failed: {error}")


if __name__ == "__main__":
    main()
