import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest

from jsonschema import Draft7Validator, FormatChecker
from jsonschema.exceptions import ValidationError

from pipeline.receipts.canonical import canonical_bytes, digest
from pipeline.receipts.verify import ROOT, earliest_stamp, read_receipt, verified_time


class ReceiptTests(unittest.TestCase):
    def test_append_only_rejects_payload_edits_but_accepts_upgrades_elsewhere(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)

            def git(*args):
                return subprocess.check_output(["git", "-c", "user.name=Fixture",
                                                "-c", "user.email=fixture@example.test", *args], cwd=root)

            git("init", "-q")
            (root / "receipts").mkdir()
            payload = root / "receipts/synthetic-test.json"
            payload.write_text("{}")
            git("add", "receipts")
            git("commit", "-qm", "original")
            base = git("rev-parse", "HEAD").decode().strip()
            (root / "proofs").mkdir()
            (root / "proofs/synthetic-test.json.ots").write_bytes(b"synthetic proof")
            git("add", "proofs")
            git("commit", "-qm", "upgrade")
            command = ["bash", ROOT / "pipeline/receipts/check-append-only.sh", base, "HEAD"]
            self.assertEqual(subprocess.run(command, cwd=root, capture_output=True).returncode, 0)
            payload.write_text('{"changed":true}')
            git("commit", "-qam", "rewrite")
            result = subprocess.run(command, cwd=root, capture_output=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn(b"Only additions to receipts/ are allowed", result.stderr)

    def test_canonical_order_and_unicode(self):
        for i in range(100):
            fields = [("a", {"b": "é", "a": "0.80"}), ("z", [None, True])]
            if i % 2:
                fields.reverse()
            self.assertEqual(canonical_bytes(dict(fields)), '{"a":{"a":"0.80","b":"é"},"z":[null,true]}'.encode())

    def test_reject_numbers(self):
        for number in (1, 0.8, float("nan")):
            with self.subTest(number=number), self.assertRaises(ValueError):
                canonical_bytes({"method": [{"value": number}]})

    def test_receipt_schema(self):
        schema = json.loads((ROOT / "pipeline/receipts/receipt.schema.json").read_bytes())
        Draft7Validator.check_schema(schema)
        validator = Draft7Validator(schema, format_checker=FormatChecker())
        for path in (ROOT / "receipts").glob("*.json"):
            payload, _ = read_receipt(ROOT, path.stem)
            if payload.get("schema_version") == "receipt/2":
                validator.validate(payload)

    def test_receipt_schema_checks_timestamp_and_uri_formats(self):
        schema = json.loads((ROOT / "pipeline/receipts/receipt.schema.json").read_bytes())
        validator = Draft7Validator(schema, format_checker=FormatChecker())
        for field, descriptor, good, bad in [
            ("issued_utc", schema["properties"]["issued_utc"], "2026-12-16T03:27:21Z", "2026-13-16T03:27:21Z"),
            ("url", schema["properties"]["inputs"]["items"]["properties"]["url"], "https://example.test/file",
             "https://example.test/bad path"),
        ]:
            with self.subTest(field=field):
                validator.evolve(schema=descriptor).validate(good)
                with self.assertRaisesRegex(ValidationError, "is not a"):
                    validator.evolve(schema=descriptor).validate(bad)

    def test_fractional_timestamps_sort_chronologically(self):
        self.assertEqual(earliest_stamp(["2026-12-16T03:27:21.594000Z", "2026-12-16T03:27:21Z"]),
                         "2026-12-16T03:27:21Z")

    def test_only_original_bytes_of_the_two_legacy_receipts_are_exempt(self):
        legacy_id = "2026-12-humana-ma"
        read_receipt(ROOT, legacy_id)
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "receipts").mkdir()
            original = (ROOT / f"receipts/{legacy_id}.json").read_bytes()
            seal = (ROOT / f"receipts/{legacy_id}.sha256").read_bytes()
            for receipt_id, raw in [("new-receipt", original), (legacy_id, original + b" ")]:
                with self.subTest(receipt_id=receipt_id):
                    (root / f"receipts/{receipt_id}.json").write_bytes(raw)
                    (root / f"receipts/{receipt_id}.sha256").write_bytes(
                        seal if raw == original else digest(raw).encode("ascii"))
                    with self.assertRaisesRegex(ValueError, "must use receipt/2"):
                        read_receipt(root, receipt_id)

    def test_a_valid_response_cannot_authenticate_a_different_payload(self):
        receipt_id = "2026-12-humana-ma"
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "receipts").mkdir()
            (root / "tsa").symlink_to(ROOT / "tsa", target_is_directory=True)
            for suffix in (".freetsa.tsq", ".freetsa.tsr"):
                path = f"receipts/{receipt_id}{suffix}"
                (root / path).write_bytes((ROOT / path).read_bytes())
            (root / f"receipts/{receipt_id}.json").write_bytes(b'{"synthetic_test":true}')
            with self.assertRaisesRegex(ValueError, "imprint mismatch"):
                verified_time(root, receipt_id, "freetsa")
