"""Content, receipt integrity, and routing checks for the isolated preview."""
from html import unescape
from html.parser import HTMLParser
import importlib.util
from pathlib import Path
import re
import unittest
from urllib.parse import unquote, urlsplit

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
spec = importlib.util.spec_from_file_location("preview_d_build", HERE / "build.py")
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


class Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, value):
        self.parts.append(value)


def words(markup):
    parser = Text()
    parser.feed(re.sub(r"<script\b[^>]*>.*?</script>", "", markup, flags=re.S | re.I))
    return " ".join(" ".join(parser.parts).split())


class PreviewIntegrity(unittest.TestCase):
    def test_all_source_body_text_survives(self):
        for route in build.ROUTES:
            if not route:
                continue
            with self.subTest(route=route):
                source = (ROOT / ("" if route == "archive" else route) / "index.html").read_text()
                main = re.search(r"<main\b[^>]*>(.*?)</main>", source, re.S)[1]
                output = (HERE / route / "index.html").read_text()
                self.assertIn(words(main), words(output))
                self.assertIn('content="noindex, nofollow"', output)

    def test_local_assets_and_page_links_exist(self):
        for page in HERE.rglob("index.html"):
            with self.subTest(page=page.relative_to(HERE)):
                for url in re.findall(r'(?:href|src)="([^\"]+)"', page.read_text()):
                    parsed = urlsplit(unescape(url))
                    if parsed.scheme or parsed.netloc or not parsed.path:
                        continue
                    path = unquote(parsed.path)
                    target = ROOT / path.lstrip("/") if path.startswith("/") else page.parent / path
                    self.assertTrue(target.exists(), f"Missing {url} in {page}")

    def test_same_origin_digest_links_stay_in_preview(self):
        digest = (HERE / "components/digest/index.html").read_text()
        self.assertNotIn('href="https://ufnm-xenon.github.io/components/receipts/', digest)
        for name in ("2026-12-humana-ma", "2026-12-draftkings-nj"):
            self.assertIn(f'href="/preview/d/components/receipts/{name}/"', digest)
        self.assertEqual(
            build.route_links('<a href="https://ufnm-xenon.github.io/components/?x=1#calls">Calls</a>'),
            '<a href="/preview/d/components/?x=1#calls">Calls</a>')
        for url in ("https://example.com/components/", "https://ufnm-xenon.github.io/receipts/seal.json"):
            link = f'<a href="{url}">Original</a>'
            self.assertEqual(build.route_links(link), link)

    def test_exact_receipt_downloads_remain_at_original_paths(self):
        for name, fingerprint in [
            ("2026-12-humana-ma", "94752b47b32f632854639abb804e23358d012848d37698796e4127677043670c"),
            ("2026-12-draftkings-nj", "8b487d09ea2cbcc95d7ade44c92015891572944eec623ae7a90fe72e1f185f23"),
        ]:
            page = (HERE / "components/receipts" / name / "index.html").read_text()
            self.assertIn(f'href="/receipts/{name}.json"', page)
            self.assertIn(fingerprint, page)
            self.assertIn("only a verified independent proof establishes an external timestamp", words(page))
        self.assertFalse((HERE / "receipts").exists())

    def test_home_preserves_material_caveats(self):
        home = words((HERE / "index.html").read_text())
        for text in ["Humana", "7,194,147", "DraftKings", "$293.1M",
                     "No receipts resolved yet.", "Not company-reported net revenue.",
                     "Pennsylvania gaming data is excluded", "Michigan gaming data is excluded",
                     "Experimental research.", "Not investment advice.",
                     "CMS and issuer populations may differ"]:
            self.assertIn(text, home)

    def test_rebuild_is_deterministic_and_leaves_source_untouched(self):
        # Hash every input and published payload, not just receipt display HTML.
        import hashlib
        def fingerprint(path):
            return hashlib.sha256(path.read_bytes()).hexdigest()
        inputs = [ROOT / ("" if route in ("", "archive") else route) / "index.html" for route in build.ROUTES]
        inputs += list((ROOT / "receipts").rglob("*"))
        inputs = [path for path in inputs if path.is_file()]
        source_before = {path: fingerprint(path) for path in inputs}
        before = {path: fingerprint(path) for path in HERE.rglob("*") if path.is_file() and path.suffix in (".html", ".js")}
        build.build()
        self.assertEqual(source_before, {path: fingerprint(path) for path in inputs})
        self.assertEqual(before, {path: fingerprint(path) for path in before})


if __name__ == "__main__":
    unittest.main()
