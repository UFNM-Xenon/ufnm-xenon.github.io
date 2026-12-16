"""Publish Bitcoin attestations separately from original append-only proofs."""
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from opentimestamps.core.notary import BitcoinBlockHeaderAttestation
from opentimestamps.core.serialize import StreamDeserializationContext
from opentimestamps.core.timestamp import DetachedTimestampFile

from verify import ROOT, read_receipt


def attestations(path, checksum):
    with path.open("rb") as proof:
        stamp = DetachedTimestampFile.deserialize(StreamDeserializationContext(proof))
    if stamp.file_digest.hex() != checksum:
        raise ValueError(f"Proof does not match {path.name}")
    return sorted({note.height for _, note in stamp.timestamp.all_attestations()
                   if isinstance(note, BitcoinBlockHeaderAttestation)})


def verifies(path, checksum):
    if not attestations(path, checksum):
        return False
    return subprocess.run(["ots", "verify", "-d", checksum, path], timeout=120).returncode == 0


def main():
    for original in sorted((ROOT / "receipts").glob("*.json.ots")):
        receipt_id = original.name.removesuffix(".json.ots")
        _, checksum = read_receipt(ROOT, receipt_id)
        dest = ROOT / "proofs" / original.name
        if dest.exists() and verifies(dest, checksum):
            continue
        with TemporaryDirectory() as temporary:
            path = Path(temporary) / original.name
            shutil.copyfile(original, path)
            upgrade = subprocess.run(["ots", "upgrade", path], capture_output=True, text=True, timeout=120)
            if upgrade.returncode == 1 and "Failed! Timestamp not complete" in upgrade.stderr.splitlines():
                print(f"OpenTimestamps proof still pending for {receipt_id}")
                continue
            upgrade.check_returncode()
            if verifies(path, checksum):
                dest.parent.mkdir(exist_ok=True)
                dest.write_bytes(path.read_bytes())
                print(f"Published Bitcoin attestation for {receipt_id}")


if __name__ == "__main__":
    main()
