from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import shutil
import subprocess
import sys
import unittest
from urllib.parse import urlsplit, unquote

from pipeline.site.publish import ROOT, MARKER, renderer


class Page(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.ids = []
        self.urls = []
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if 'id' in attrs:
            self.ids.append(attrs['id'])
        self.urls.extend(attrs[key] for key in ('href', 'src', 'action') if key in attrs)


class PublishTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.design = renderer()

    def test_search_first_landing_uses_canonical_company_lookup(self):
        html = (ROOT/'index.html').read_text()
        self.assertIn('class="home-search"', html)
        self.assertIn('action="/search/"', html)
        self.assertIn('name="q"', html)
        self.assertIn('id="company" aria-labelledby="company-title" hidden', html)
        self.assertIn('href="/research/"', html)
        self.assertIn("'/research/?' + new URLSearchParams", (ROOT/'search/search.js').read_text())
        self.assertTrue((ROOT/'research/index.html').is_file())
        self.assertNotIn('<details', html)
        self.assertNotIn('class="home-watchlist"', html)
        self.assertNotIn('Research path', html)
        self.assertNotIn('Where to go next', html)
        self.assertNotIn('Medicare enrollment.', html)
        self.assertIn('Operating signal: not available.', (ROOT/'search/search.js').read_text())
        self.assertNotIn('/preview/e', (ROOT/'search/search.js').read_text())
        # Both entry URLs use the same empty, on-demand product surface.
        self.assertEqual(html, (ROOT/'search/index.html').read_text())
        self.assertIn('src="/search/search.js?v=', html)

    @unittest.skipUnless(shutil.which('node'), 'Node is required for search selection checks')
    def test_search_selection_against_published_company_data(self):
        result = subprocess.run(['node', '--test', 'tests/search.test.cjs'], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(0, result.returncode, result.stdout + result.stderr)

    def test_promoted_routes_assets_and_fragments_resolve_without_preview(self):
        for route in self.design.ROUTES:
            path = ROOT/route/'index.html'
            html = path.read_text()
            with self.subTest(route=route):
                self.assertIn(MARKER, html)
                self.assertNotIn('noindex', html)
                self.assertNotIn('Preview E', html)
                self.assertNotIn('/preview/e', html)
                parsed = Page(html)
                self.assertEqual(len(parsed.ids), len(set(parsed.ids)), route)
                for url in parsed.urls:
                    parts = urlsplit(url)
                    if parts.scheme or parts.netloc or not parts.path.startswith('/'):
                        continue
                    target = ROOT/unquote(parts.path).lstrip('/')
                    if parts.path.endswith('/'):
                        target /= 'index.html'
                    self.assertTrue(target.is_file(), (route, url))
                    if parts.fragment and target.suffix == '.html':
                        self.assertIn(unquote(parts.fragment), Page(target.read_text()).ids, (route, url))

    def test_original_public_interfaces_and_eps_archive_remain_available(self):
        for path in ('verify/index.html', 'search/index.html', 'components/feed.xml',
                     'api/v1/scoreboard.json', 'components/data.json', 'search/index.json',
                     'archive/index.html', 'archive/track-record/index.html'):
            self.assertTrue((ROOT/path).is_file(), path)
        for row in json.loads((ROOT/'api/v1/scoreboard.json').read_text())['receipts']:
            payload = ROOT/'receipts'/(row['id']+'.json')
            self.assertEqual(sha256(payload.read_bytes()).hexdigest(), row['sha256'])
            self.assertIn('/receipts/'+row['id']+'.json',
                          (ROOT/'components/receipts'/row['id']/'index.html').read_text())
        archive = (ROOT/'archive/track-record/index.html').read_text()
        self.assertIn('Earlier EPS record', archive)
        self.assertIn('Earlier EPS research pilot', archive)

    def test_production_rebuild_is_stable_and_does_not_change_preview_or_data(self):
        paths = [ROOT/route/'index.html' for route in self.design.ROUTES]
        paths += [ROOT/'search/search.js']
        for folder in ('receipts', 'api', 'preview/e', 'pipeline/site/legacy', 'site/static'):
            paths += [p for p in (ROOT/folder).rglob('*') if p.is_file() and '__pycache__' not in p.parts]
        paths += list((ROOT/'components').glob('*.json')) + [ROOT/'components/feed.xml']
        paths += list((ROOT/'search').rglob('*.json'))
        before = {p:sha256(p.read_bytes()).hexdigest() for p in paths}
        subprocess.run([sys.executable, str(ROOT/'pipeline/site/build.py')], cwd=ROOT, check=True, capture_output=True)
        self.assertEqual(before, {p:sha256(p.read_bytes()).hexdigest() for p in paths})

    def test_refresh_manifest_is_safe_and_lists_every_owned_output(self):
        paths = json.loads((ROOT/'pipeline/site/published-paths.json').read_text())
        self.assertEqual(paths, sorted(set(paths)))
        for path in paths:
            self.assertNotIn('..', Path(path).parts)
            self.assertFalse(path.startswith(('/', 'receipts/', 'api/', 'preview/')), path)
            self.assertTrue((ROOT/path).is_file(), path)
        for route in self.design.ROUTES:
            self.assertIn(f'{route}/index.html'.lstrip('/'), paths)


if __name__ == '__main__':
    unittest.main()
