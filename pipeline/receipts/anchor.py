#!/usr/bin/env python3
"""Request new RFC 3161 proofs; never replace existing receipt files."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from tempfile import TemporaryDirectory
from pathlib import Path
import urllib.request

from verify import ROOT, TSA, earliest_stamp, openssl, read_receipt, verified_time

ENDPOINTS = {"freetsa": "https://freetsa.org/tsr", "digicert": "http://timestamp.digicert.com"}


def request_timestamp(root, scratch, receipt_id, tsa):
    query = scratch / "receipts" / f"{receipt_id}.{tsa}.tsq"
    reply = query.with_suffix(".tsr")
    openssl("-query", "-data", scratch / "receipts" / f"{receipt_id}.json",
            "-sha256", "-cert", "-out", query)
    request = urllib.request.Request(ENDPOINTS[tsa], data=query.read_bytes(),
                                     headers={"Content-Type": "application/timestamp-query"})
    with urllib.request.urlopen(request, timeout=25) as response:
        reply.write_bytes(response.read())
    stamp = verified_time(scratch, receipt_id, tsa)
    for path in (query, reply):
        with (root / "receipts" / path.name).open("xb") as output:
            output.write(path.read_bytes())
    return stamp


def anchor(root, receipt_id):
    _, checksum = read_receipt(root, receipt_id)
    records = []
    with TemporaryDirectory() as temporary:
        scratch = Path(temporary)
        (scratch / "receipts").mkdir()
        (scratch / "tsa").symlink_to(root / "tsa", target_is_directory=True)
        (scratch / "receipts" / f"{receipt_id}.json").write_bytes(
            (root / "receipts" / f"{receipt_id}.json").read_bytes())
        with ThreadPoolExecutor() as pool:
            jobs = {tsa: pool.submit(request_timestamp, root, scratch, receipt_id, tsa)
                    for tsa in TSA if not (root / "receipts" / f"{receipt_id}.{tsa}.tsr").exists()}
            for tsa in TSA:
                try:
                    stamp = jobs[tsa].result() if tsa in jobs else verified_time(root, receipt_id, tsa)
                except (OSError, ValueError) as error:
                    print(f"{receipt_id}: {tsa} failed: {error}")
                    continue
                records.append({"tsa": tsa, "gen_time_utc": stamp,
                                "tsq": f"receipts/{receipt_id}.{tsa}.tsq",
                                "tsr": f"receipts/{receipt_id}.{tsa}.tsr"})
                print(f"{receipt_id}: {tsa} verified {stamp}")
    if not records:
        return
    # Incomplete pairs can be retried before the metadata is published.
    if len(records) != len(TSA):
        return
    data = {"receipt_id": receipt_id, "sha256": checksum, "rfc3161": records,
            "official_timestamp_utc": earliest_stamp(row["gen_time_utc"] for row in records),
            "official_timestamp_basis": "earliest verified RFC 3161 genTime"}
    folder = root / "receipts" / "anchors"
    folder.mkdir(exist_ok=True)
    with (folder / f"{receipt_id}.json").open("x") as output:
        json.dump(data, output, indent=2)
        output.write("\n")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("receipt_id", nargs="+")
    for identifier in cli.parse_args().receipt_id:
        anchor(ROOT, identifier)
