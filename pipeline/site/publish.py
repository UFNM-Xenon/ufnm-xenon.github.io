"""Publish the selected Quartermark design without moving public data URLs.

Called after the archive/receipt build. Render the approved design against the
current datasets rather than copying the preview's dated generated snapshot.
The preview remains isolated, noindex, and unchanged by production builds.
"""
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import re
import shutil

ROOT = Path(__file__).resolve().parents[2]
MARKER = '<meta name="generator" content="Quartermark">'


def renderer():
    spec = importlib.util.spec_from_file_location('quartermark', ROOT/'preview/e/build.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def native(route):
    return (route in {'', 'companies', 'components', 'scoreboard', 'track-record',
                     'evidence', 'events/january-2027', 'components/data', 'verify'}
            or route.startswith(('history/', 'components/company/', 'components/receipts/')))


def capture_sources(root, design):
    """Retain original imported prose, not a second copy of the design shell.

    The archive builder refreshes its legacy documents before this call; static
    EPS pages retain their original source once the canonical URLs are replaced.
    This also keeps the original SEC adapter input separate from its output.
    """
    directory = root/'pipeline/site/legacy'
    directory.mkdir(parents=True, exist_ok=True)
    for route in design.ROUTES:
        if native(route) and route != 'verify' and not route.startswith('components/receipts/'):
            continue
        source_route = design.LEGACY_SOURCE_ROUTES.get(route, route)
        source = root/source_route/'index.html'
        destination = directory/source_route/'index.html'
        html = source.read_text()
        if MARKER in html:
            if not destination.exists():
                raise ValueError(f'Missing original document: {source_route}')
            continue
        # These are renderer inputs, not an alternative public site to index.
        if '<meta name="robots"' not in html:
            html = html.replace('</head>', '<meta name="robots" content="noindex, nofollow"></head>', 1)
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(html)
    search = root/'search/search.js'
    original = directory/'search.js'
    if 'const operatingCoverage = ' not in search.read_text():
        shutil.copyfile(search, original)
    elif not original.exists():
        raise ValueError('Missing original SEC search adapter')


def canonical(text):
    # Public data, feeds, proof bytes and original receipt links are untouched.
    return (text.replace('/preview/e/site/static/', '/site/static/')
            .replace('/preview/e/search.js', '/search/search.js')
            .replace('/preview/e', '').replace(' · Preview E', ''))


def page(html, root):
    html = canonical(html)
    html = html.replace('<meta name="robots" content="noindex, nofollow">', MARKER)
    html = html.replace(' · Quartermark · Preview E</title>', ' · Quartermark</title>')
    html, count = re.subn(r'<div class="preview"><div class="wrap">.*?</div></div>', '', html, count=1, flags=re.S)
    if count != 1:
        raise ValueError('Preview banner changed; update the production adapter')

    def version(match):
        path = match[1]
        digest = sha256((root/path.lstrip('/')).read_bytes()).hexdigest()[:12]
        return path+'?v='+digest

    return re.sub(r'(/site/static/[^?"\s]+|/search/search\.js)\?v=[a-f0-9]{12}', version, html)


def publish(root=ROOT, *, sector_sources=""):
    root = Path(root)
    if root.resolve() != ROOT.resolve():
        raise ValueError('Publish from the repository root; legacy fixture builds stay isolated')
    design = renderer()
    capture_sources(root, design)
    # Validate and render everything before changing any canonical page.
    search = canonical(design.build_search(write=False))
    pages = list(design.render_pages(sector_sources=sector_sources))
    for source in (design.HERE/'site/static').rglob('*'):
        if source.is_file():
            destination = root/'site/static'/source.relative_to(design.HERE/'site/static')
            destination.parent.mkdir(parents=True, exist_ok=True)
            if source.suffix in {'.js', '.css'}:
                destination.write_text(canonical(source.read_text()))
            else:
                shutil.copyfile(source, destination)
    (root/'search/search.js').write_text(search)
    for source in (design.HERE/'data').iterdir():
        if source.is_file():
            shutil.copyfile(source, root/'data'/source.name)
    for route, html in pages:
        output = root/route/'index.html'
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(page(html, root))
    owned = [f'{route}/index.html'.lstrip('/') for route, _ in pages]
    owned += ['search/search.js', 'pipeline/site/published-paths.json']
    for directory in ('site/static', 'pipeline/site/legacy'):
        owned += [p.relative_to(root).as_posix() for p in (root/directory).rglob('*') if p.is_file()]
    owned += ['data/'+p.name for p in (design.HERE/'data').iterdir() if p.is_file()]
    (root/'pipeline/site/published-paths.json').write_text(json.dumps(sorted(set(owned)), indent=2)+'\n')
    print(f'Published {len(pages)} Quartermark routes; receipt payloads, API and feeds retained.')
