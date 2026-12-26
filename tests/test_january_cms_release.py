from copy import deepcopy
from hashlib import sha256
from importlib.util import module_from_spec, spec_from_file_location
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
spec = spec_from_file_location("january_release_build", ROOT / "preview/e/build.py")
build = module_from_spec(spec)
spec.loader.exec_module(build)


class JanuaryCMSReleaseTests(unittest.TestCase):
    def test_verified_release_and_mismatch_gate(self):
        url = "https://www.cms.gov/files/zip/monthly-report-contract-january-2027.zip"
        rows = [{"series": "HUM", "value": 1_234_567, "contracts": 10}]
        encoded = json.dumps(rows, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"
        review = {"url": url, "first_seen_at": "2027-01-08T12:00:00Z", "artifact_sha256": "a" * 64,
                  "rows_sha256": sha256(encoded.encode()).hexdigest()}
        point = {"period": "2027-01", "url": url, "first_seen_at": review["first_seen_at"],
                 "artifact_sha256": review["artifact_sha256"], "value": rows[0]["value"], "contracts": 10}

        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "components").mkdir()
            here = root / "preview/e"
            here.mkdir(parents=True)
            approval = here / "january-2027-reviewed.json"
            archive = root / "components/vintages.json"
            archive.write_text('{"releases":[]}')
            with patch.object(build, "ROOT", root), patch.object(build, "HERE", here):
                self.assertIn("No January observation is published here", build.january_status())
                january = {"source": "cms", "period": "2027-01", "vintages": [review | {"rows": rows}]}
                archive.write_text(json.dumps({"releases": [january]}))
                with self.assertRaisesRegex(ValueError, "reviewed update"):
                    build.january_status()
                with patch.dict(build.SERIES, {"cms:HUM": [*build.SERIES["cms:HUM"], point]}):
                    with self.assertRaisesRegex(ValueError, "reviewed update"):
                        build.january_status()
                    approval.write_text(json.dumps(review))
                    page = build.january_status()
                    for text in ("CMS readout · reviewed", url, review["first_seen_at"], "1,234,567",
                                 review["artifact_sha256"], "not CMS publication time", "Not available"):
                        self.assertIn(text, page)
                    self.assertNotIn("No January observation", page)
                    for key, value in (("value", 123), ("contracts", 11), ("url", url + ".other"),
                                       ("first_seen_at", "2027-01-09T12:00:00Z"), ("artifact_sha256", "b" * 64)):
                        with self.subTest(series_field=key), patch.dict(point, {key: value}):
                            with self.assertRaisesRegex(ValueError, "reviewed update"):
                                build.january_status()
                    bad_archive = deepcopy(january)
                    bad_archive["vintages"][0]["rows"][0]["value"] = 99
                    archive.write_text(json.dumps({"releases": [bad_archive]}))
                    with self.assertRaisesRegex(ValueError, "reviewed update"):
                        build.january_status()
