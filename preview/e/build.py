"""Build an isolated editorial design study from published evidence.

Only writes beneath preview/e. Does not collect data, issue estimates, resolve
receipts, or copy/modify any append-only payload. Standard-library only.
"""
from datetime import datetime
from calendar import monthrange
from decimal import Decimal, InvalidOperation
from fractions import Fraction
from html import escape, unescape
from html.parser import HTMLParser
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PREFIX = '/preview/e'
STATIC = PREFIX + '/site/static'
spec = importlib.util.spec_from_file_location('preview_d_routes', ROOT / 'preview/d/build.py')
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
base.PREFIX = PREFIX
ROUTES = base.ROUTES + ['companies', 'scoreboard', 'evidence', 'events/january-2027', 'archive/track-record']
LEGACY_SOURCE_ROUTES={'archive':'','archive/track-record':'track-record'}
base.PREVIEW_PATHS.update(['/companies/', '/scoreboard/', '/evidence/', '/events/january-2027/'])
DATA = json.loads((ROOT / 'components/data.json').read_text())
BOARD = json.loads((ROOT / 'api/v1/scoreboard.json').read_text())
ROWS = BOARD['receipts']
PAYLOADS = {row['id']: json.loads((ROOT/'receipts'/(row['id']+'.json')).read_text()) for row in ROWS}
SERIES = DATA['series']
# The current archive gives the joint venture its own key. Retain the design's
# internal legacy alias without changing any public dataset or calling it MGM
# consolidated revenue (the public page remains /company/betmgm/).
if 'BETMGM' in DATA['companies']['nj']:
    DATA['companies']['nj']['MGM'] = DATA['companies']['nj'].pop('BETMGM')
    for family in ('igaming', 'sports'):
        SERIES[family+':MGM'] = SERIES.pop(family+':BETMGM')
SEARCH_INDEX = json.loads((ROOT / 'search/index.json').read_text())


def local_module(name):
    spec = importlib.util.spec_from_file_location('preview_e_'+name,HERE/(name+'.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


audit_module = local_module('evidence')
evidence_views = local_module('evidence_views')
AUDIT = audit_module.Evidence(SERIES)
ROUTES += ['history/'+ticker.lower() for ticker in DATA['companies']['cms']]
ROUTES = list(dict.fromkeys(ROUTES))


def date(value):
    if not value:
        return 'Not announced'
    if len(value) == 7:
        return datetime.strptime(value, '%Y-%m').strftime('%b %Y')
    return datetime.fromisoformat(value.replace('Z', '+00:00')).strftime('%d %b %Y')


def shown(value, unit='members'):
    return f'${Decimal(str(value))/1000000:,.1f}M' if unit == 'USD' else f'{Decimal(str(value)):,.0f}'


def signed_change(value, unit='members'):
    value = Decimal(str(value))
    return ('+' if value >= 0 else '−') + ('$' if unit == 'USD' else '') + f'{abs(value):,.0f}'


def company_name(ticker, name):
    return 'BetMGM joint venture' if ticker == 'MGM' else name


def link(path, label, **attrs):
    extra = ''.join(f' {k.replace("_", "-")}="{escape(str(v), quote=True)}"' for k, v in attrs.items())
    return f'<a href="{escape(path, quote=True)}"{extra}>{label}</a>'


def prov(value, source, label='Source observation', compact=False):
    title={} if compact else {'title': f"{label} · captured {source.get('first_seen_at', 'not recorded')} · SHA-256 {source.get('artifact_sha256', 'not recorded')}"}
    return link(source['url'], escape(str(value)), class_='num prov',
                data_source=label, data_seen=source.get('first_seen_at', ''),
                data_sha=source.get('artifact_sha256', ''),
                **title).replace('class-=', 'class=')


def derived(value, explanation, source='/api/v1/scoreboard.json'):
    return f'<span class="num derived" tabindex="0" data-derived="{escape(explanation, quote=True)}" data-source-url="{escape(source, quote=True)}">{value}</span>'


def chip(row):
    return f'<span class="status">{escape(row["status"])}</span>'


def asset_url(path):
    """Request the matching asset after a rebuild, even with warm browser caches."""
    version = sha256((ROOT / path.lstrip('/')).read_bytes()).hexdigest()[:12]
    return f'{path}?v={version}'


def new_format(payload):
    return payload.get('schema_version') == 'receipt/2'


def receipt_slug(receipt_id):
    """The company page for a call. Legacy payloads do not record a ticker."""
    legacy = {'2026-12-humana-ma': 'hum', '2026-12-draftkings-nj': 'dkng'}
    payload = PAYLOADS.get(receipt_id, {})
    return payload['company']['ticker'].lower() if new_format(payload) else legacy.get(receipt_id)


def company_receipt(slug, rows=None):
    """A company's headline call, or None. Later versions are linked from its page."""
    rows = ROWS if rows is None else rows
    return next((row['id'] for row in rows if row['headline'] and receipt_slug(row['id']) == slug), None)


def shell(route, title, content, prose=False):
    if route in ('', 'search'):
        return search_shell(content)
    nav = [('', 'Search'), ('companies','Operating data'), ('scoreboard','Timestamped calls'), ('evidence','Evidence'), ('components/methodology','Methodology'), ('verify','Verify')]
    active = '' if route == 'search' else 'scoreboard' if route == 'components' else 'companies' if route.startswith(('components/company/','history/')) else 'scoreboard' if route.startswith('components/receipts/') else route
    links = ''.join(link(PREFIX+'/'+path+'/' if path else PREFIX+'/', name, **({'aria_current':'page'} if path == active else {})) for path, name in nav)
    return f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>{escape(title)} · Quartermark · Preview E</title><link rel="icon" href="/favicon.ico"><link rel="preload" href="{STATIC}/fonts/space-grotesk.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="{STATIC}/fonts/noto-sans.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="{asset_url(STATIC + '/tokens.css')}"><link rel="stylesheet" href="{asset_url(STATIC + '/style.css')}"><script src="{asset_url(STATIC + '/ui.js')}" defer></script>{f'<script src="{asset_url(PREFIX + "/search.js")}" defer></script>' if route == 'search' else ''}</head><body>
<a class="skip" href="#content">Skip to content</a><header><div class="preview"><div class="wrap"><span>Preview E · Design study</span><a href="/">Current site ↗</a></div></div>
<div class="header"><div class="wrap"><a class="wordmark" href="{PREFIX}/">Quartermark</a><button class="menu" aria-expanded="false" aria-controls="navigation">Menu</button><nav id="navigation" aria-label="Main navigation">{links}</nav></div></div></header>
<main id="content"{' class="prose"' if prose else ' class="scoreboard"' if route in ['scoreboard', 'components'] else ''}>{'' if route.startswith('components/company/') else research_steps(route)}{content}{next_step(route)}</main>
<footer class="footer"><div class="footer-inner"><div><p>Experimental research. Not investment advice.</p><p>Data snapshot <time datetime="{DATA['snapshot_at']}" title="{DATA['snapshot_at']}">{date(DATA['snapshot_at'])} UTC</time> · <a href="{PREFIX}/scoreboard/">Receipts timestamped {receipt_dates()}</a></p></div><div><a href="https://github.com/UFNM-Xenon/ufnm-xenon.github.io">Repository ↗</a> · <a href="{PREFIX}/components/data/">Data downloads</a> · <a href="{PREFIX}/components/methodology/#sources-and-licences">Data licences</a><br><a href="{PREFIX}/archive/">Earlier EPS research</a> · <a href="{PREFIX}/taiwan/">Taiwan attribution</a></div></div></footer>
<dialog class="provenance-dialog" aria-labelledby="provenance-title"><div class="dialog-title"><h2 id="provenance-title">Source details</h2><button class="close-dialog" aria-label="Close source details">Close</button></div><div class="provenance-content"></div></dialog></body></html>'''


def search_shell(content):
    """The product opens as a search box, not a research document."""
    return f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Quartermark · Preview E</title><link rel="icon" href="/favicon.ico"><link rel="preload" href="{STATIC}/fonts/space-grotesk.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="{STATIC}/fonts/noto-sans.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="{asset_url(STATIC + '/tokens.css')}"><link rel="stylesheet" href="{asset_url(STATIC + '/style.css')}"><script src="{asset_url(PREFIX + '/search.js')}" defer></script></head><body class="search-page">
<a class="skip" href="#content">Skip to content</a><div class="preview"><div class="wrap"><span>Preview E · Design study</span><a href="/">Current site ↗</a></div></div>
<main id="content" class="search-main">{content}</main>
<footer class="search-footer"><p>Experimental research. Not investment advice.</p><a href="{PREFIX}/scoreboard/">Timestamped calls</a><a href="{PREFIX}/evidence/">Evidence</a><a href="{PREFIX}/components/data/">Sources</a></footer></body></html>'''


def action(path, label, secondary=False):
    # Keep text and annotated years in one flex item so spaces survive layout.
    return link(PREFIX + '/' + path, '<span>'+label+'</span>', class_='action secondary' if secondary else 'action').replace('class-=', 'class=')


def receipt_dates():
    dates = sorted({r['timestamped_utc'][:10] for r in ROWS if r.get('timestamped_utc')})
    return 'not recorded' if not dates else date(dates[0]) + ('–' + date(dates[-1]) if len(dates) > 1 else '') + ' UTC'


def issuer_comparison_label(slug):
    return 'See why issuer results aren’t comparable' if slug=='cnc' else 'Compare with issuer results'


def research_steps(route):
    step = (1 if route in ['companies', 'search'] else
            2 if route.startswith('components/company/') else
            3 if route in ['scoreboard', 'components'] or route.startswith('components/receipts/') else
            4 if route == 'verify' else None)
    if not step:
        return ''
    receipt_id = company_receipt(route.split('/')[-1])
    if route.startswith('components/receipts/'):
        receipt_id = route.split('/')[-1]
    company_slug = receipt_slug(receipt_id)
    company_path = (route + '/' if step == 2 else f'components/company/{company_slug}/'
                    if company_slug else 'companies/#tracked-companies')
    call_step=(f'components/receipts/{receipt_id}/' if receipt_id else 'scoreboard/', 'Read a timestamped call')
    if step==2 and receipt_id is None and route.split('/')[-1] in evidence_views.SLUGS.values():
        call_step=(company_path+'#issuer-comparison', issuer_comparison_label(route.split('/')[-1]))
    steps = [('companies/', 'Choose a tracked company'),
             (company_path, 'Inspect data'),
             call_step,
             ('verify/', 'Check evidence')]
    items = ''.join('<li>' + link(PREFIX + '/' + path,
                    f'<span class="step-number" aria-hidden="true">{i}</span>{label}',
                    **({'aria_current': 'step'} if i == step else {}),
                    **({'data_company_step': ''} if i == 2 else {})) + '</li>'
                    for i, (path, label) in enumerate(steps, 1))
    return f'<nav class="research-steps" aria-label="Research steps"><p class="micro">Research path · Step {step} of 4</p><ol>{items}</ol></nav>'


def next_step(route):
    if route == 'companies':
        title, text, path, label = 'Next: inspect operating data', 'Open a company above to view its monthly source observations. A timestamped estimate is available only where a call has been issued.', 'companies/#tracked-companies', 'View company list ↑'
    elif route.startswith('components/company/'):
        slug = route.split('/')[-1]
        if receipt_id := company_receipt(slug):
            name = escape(next(row['company'] for row in ROWS if row['id'] == receipt_id))
            title, text, path, label = 'Next: read the timestamped call', f'See the estimate for {name}, its inputs and what it does not cover.', f'components/receipts/{receipt_id}/', f'Read {name}’s estimate →'
        elif slug in evidence_views.SLUGS.values():
            title, text, path, label = 'Next: compare with issuer results', 'Check the company’s membership definition and the CMS comparison. No timestamped call has been issued for this company.', route+'/#issuer-comparison', issuer_comparison_label(slug)+' →'
            if slug=='cnc':
                title='Next: understand the issuer scope'
                text='A standalone Medicare Advantage count has not been verified for Centene. Its broader Medicare figure is not used as an MA actual. No timestamped call has been issued for this company.'
        else:
            title, text, path, label = 'No timestamped call for this company', 'Source data alone is not a forecast. Humana and DraftKings have timestamped calls you can inspect.', 'scoreboard/', 'Explore the timestamped calls →'
    elif route in ['scoreboard', 'components']:
        title, text, path, label = 'Open a call to understand it', 'Start with Humana’s target, input data and limitations. Its result is still pending.', 'components/receipts/2026-12-humana-ma/', 'Read Humana’s estimate →'
    elif route.startswith('components/receipts/'):
        title, text, path, label = 'Next: check the evidence', 'Learn how to check the original file against its fingerprint and timestamp proofs.', 'verify/', 'How to verify the evidence →'
    elif route == 'verify':
        title, text, path, label = 'Continue your research', 'Verification establishes when a file existed, not whether the estimate is right. Compare the calls or explore another company.', 'scoreboard/', 'Compare the timestamped calls →'
    elif route.startswith('history/'):
        slug=route.split('/')[-1]
        title,text,path,label='Return to the company readout','Compare the latest source month, issuer scope and contract contributions.','components/company/'+slug+'/','Back to the company →'
    elif route == 'search':
        title, text, path, label = 'Looking for the tracked operating data?', 'SEC search shows reported financials. Monthly enrollment and gaming data live in the company directory.', 'companies/', 'Browse tracked companies →'
    elif not route:
        return ''
    else:
        title, text, path, label = 'Explore the company data', 'Choose a company to see its operating data, sources and any timestamped call.', 'companies/', 'Choose a company →'
    return f'<section class="next-step" aria-label="Next step"><div><p class="micro">Where to go next</p><h2>{title}</h2><p>{text}</p></div><div class="actions">{action(path,label)}{action("companies/","Choose another company",True) if route == "verify" else ""}</div></section>'


def landing():
    return f'''<section class="search-first" aria-labelledby="landing-title"><h1 id="landing-title"><a href="{PREFIX}/">Quartermark</a></h1>
<form class="home-search" id="search-form" role="search" action="{PREFIX}/search/" method="get" aria-label="Company search"><label class="search-label" for="query">Company name or ticker</label><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><input id="query" name="q" type="search" placeholder="Company name or ticker" autocomplete="off" spellcheck="false" autocapitalize="none" aria-controls="results" required><button class="action" type="submit">Search</button></form>
<p id="search-status" class="small" role="status"></p><ul id="results" aria-label="Company matches" hidden></ul></section>
<p id="company-status" class="small" role="status"></p><article id="company" aria-labelledby="company-title" hidden></article>
<noscript>Enable JavaScript to search SEC-listed companies.</noscript>'''


def spotlight():
    items=[]
    for ticker,key,unit,label in [('HUM','cms:HUM','members','CMS members'),('UNH','cms:UNH','members','CMS members'),('DKNG','igaming:DKNG','USD','NJ casino')]:
        previous,latest=SERIES[key][-2:]
        delta=Decimal(str(latest['value']))-Decimal(str(previous['value']))
        explanation=f'{latest["period"]} ({latest["value"]}) minus {previous["period"]} ({previous["value"]}); {unit}. Source-observation change, not a forecast error.'
        value=derived(signed_change(delta,unit),explanation,'/components/data.json')
        items.append(f'<div><a href="{PREFIX}/components/company/{ticker.lower()}/">{ticker}</a><span class="micro">{date(latest["period"])}</span><b>{value}</b><span class="micro">{label}</span></div>')
    return '<div class="watchline" aria-label="Selected monthly source changes">'+''.join(items)+'</div>'


def january_status():
    """A static pending notice, not the private watcher or a release export."""
    cms_points = [point for key, points in SERIES.items() if key.startswith('cms:') for point in points]
    if any(point['period'] >= '2027-01' for point in cms_points):
        raise ValueError('January status requires a reviewed update before publishing 2027 CMS observations')
    latest_month = max(point['period'] for point in cms_points)
    return f'''<p class="eyebrow">Next CMS readout · pending</p><h1>January 2027<br>Medicare enrollment</h1><p class="lede">January is not yet published here. Once validated, this page will show what changed across the six tracked insurers, with the source behind each figure.</p>
<p class="small">The published CMS series end in {date(latest_month)}. This page reflects the {date(DATA['snapshot_at'])} snapshot; it is not a live release monitor.</p>
<p>Bookmark this page; no release alert is active.</p>
<section><h2>What the readout will contain</h2><ul><li>January totals and changes from December for ALHC, CNC, CVS, ELV, HUM and UNH.</li><li>Contract-count movements separated from parent-mapping effects and unavailable counts.</li><li>The original CMS file, its fingerprint and logged capture time.</li></ul><p>{action('events/aep-2026/','See the January 2026 worked example →',True)} {action('components/company/cvs/#contract-changes','November–December 2026: CVS mapping bridge →',True)}</p><p class="small">The January historical fixture illustrates the enrollment format, not contract attribution or live-release capture. The November–December CVS bridge shows contract-count movements versus mapping effects. Neither example claims an original publication time or is a January 2027 release alert.</p></section>
<section><h2>While you wait</h2><p>{action('companies/#tracked-cms','Inspect published insurer data →',True)} {action('evidence/','Compare CMS with insurer results →',True)}</p><p>No Q1 estimate or uncertainty range has been issued. A new January file alone would not establish eligible point-in-time error history or calibrated ranges.</p><p>A January release feed is not published. The existing receipt feed records timestamped calls; it is not a January release alert. No email release alert is available.</p></section>
<details><summary>How the next readout is checked</summary><p>The private collection process and release exporter are disconnected from this page. A private rehearsal uses labelled synthetic fixtures for all six insurers; no fixture values or feed items are published here.</p><ol><li>Retain the original CMS ZIP and its SHA-256 fingerprint.</li><li>Record its capture in UTC and validate the totals and mappings.</li><li>Review the release page and its evidence before publication.</li></ol><p class="small">A first-capture time does not prove the file’s earliest public release time. No January observation is published here.</p></details>'''


def monthly_readout():
    sections = []
    for group, title, entries in tracked_groups():
        cms = group == 'cms'
        pending=f'<p class="small"><a href="{PREFIX}/events/january-2027/">January 2027 readout: not yet published here →</a></p>' if cms else ''
        unit = 'members' if cms else 'USD'
        rows = ''
        for ticker, name, slug, points in sorted(entries, key=lambda entry: abs(Decimal(str(entry[3][-1]['value'])) - Decimal(str(entry[3][-2]['value']))), reverse=True):
            latest, previous = points[-1], points[-2]
            delta = Decimal(str(latest['value'])) - Decimal(str(previous['value']))
            explanation = f'{latest["period"]} ({latest["value"]}) minus {previous["period"]} ({previous["value"]}); {unit}. This is a change in source observations, not a forecast error.'
            why=mapping_note=''
            if cms:
                why='<small>'+link(PREFIX+'/components/company/'+slug+'/#contract-changes','Why it moved →',aria_label='Why '+ticker+' moved',class_='keep').replace('class-=','class=')+'</small>'
                mapping_note='<small class="driver-context">'+evidence_views.contract_digest(AUDIT,ticker)+'</small>'
            rows += f'<tr><th scope="row"><a href="{PREFIX}/components/company/{slug}/">{escape(name)}</a><small>{date(latest["period"])}</small>{why}</th><td class="numeric" data-label="Latest · {unit}">{prov(shown(latest["value"],unit),latest)}</td><td class="numeric" data-label="Month-on-month · {unit}">{derived(signed_change(delta,unit),explanation,"/components/data.json")}{mapping_note}</td></tr>'
        sections.append(f'<section><h3>{"Medicare Advantage enrollment" if cms else "New Jersey online casino gross revenue"}</h3>{pending}<p class="small">{"CMS contract aggregates, not issuer-reported membership. Changes may include enrollment and mapping effects." if cms else "USD, mapped brands. Sportsbook is separate on each company page. BetMGM is a joint venture, not MGM consolidated revenue."}</p><table class="readout-table"><thead><tr><th scope="col">Company / source month</th><th scope="col" class="numeric">Latest · {unit}</th><th scope="col" class="numeric">Month-on-month · {unit}</th></tr></thead><tbody>{rows}</tbody></table></section>')
    return '<section id="latest-changes"><div class="section-heading"><h2>What changed this month</h2>' + link(PREFIX+'/companies/','All company data →') + '</div><p class="small">Latest observations in this snapshot, compared with the previous month. CMS and NJ follow different publication schedules; source months are shown separately. Open an insurer’s contract readout for count movements, mapping effects and the full reconciliation.</p>' + ''.join(sections) + '</section>'


def sealed_interval(payload):
    """Read an original payload's interval, never a later annotation."""
    estimate=payload.get('estimate') or {}
    raw=estimate.get('interval')
    if raw is None:
        return None
    try:
        level,low,high=[Decimal(str(raw[key])) for key in ('level','low','high')]
        unit=estimate['unit']
    except (KeyError,TypeError,InvalidOperation) as error:
        raise ValueError('Malformed original interval') from error
    if not all(value.is_finite() for value in (level,low,high)) or level!=Decimal('0.80') or low>high:
        raise ValueError('The current receipt schema requires ordered, finite 80% intervals')
    return {'level':level,'low':low,'high':high,'unit':unit}


def point_result(row,payload):
    """Only score a resolved record with a published, same-unit actual."""
    actual=row.get('actual')
    estimate=payload.get('estimate') or {'point':payload.get('value'),'unit':payload.get('unit')}
    if row['status']!='Resolved' or not isinstance(actual,dict) or actual.get('unit')!=estimate['unit']:
        return None
    try:
        value=Decimal(str(actual.get('value')))
        point=Decimal(str(estimate['point']))
    except InvalidOperation:
        return None
    return (value,point-value) if value.is_finite() and point.is_finite() else None


def evaluation_counts(rows,payloads):
    """Availability counts, not accuracy or interval-coverage percentages.

    Optional resolution metadata uses actual.value/unit/released_at_utc. Missing
    result clocks cannot establish that an interval preceded the outcome.
    """
    counts={'point_errors':0,'preissued_intervals':0}
    for row in rows:
        payload=payloads[row['id']]
        if not row.get('headline',False) or point_result(row,payload) is None:
            continue
        counts['point_errors']+=1
        if payload.get('schema_version')!='receipt/2':
            continue  # The two original legacy payloads contain no interval.
        try:
            interval=sealed_interval(payload)
            if interval is None:
                continue
            issued,proof,released=[datetime.fromisoformat(value.replace('Z','+00:00')) for value in
                                   (payload['issued_utc'],row['timestamped_utc'],row['actual']['released_at_utc'])]
            eligible=(row['actual'].get('release_time_verified') is True
                      and all(clock.tzinfo is not None for clock in (issued,proof,released))
                      and max(issued,proof)<released)
        except (KeyError,TypeError,ValueError,AttributeError,InvalidOperation):
            eligible=False
        counts['preissued_intervals']+=bool(eligible)
    return counts


def evaluation_status():
    payloads={row['id']:json.loads((ROOT/'receipts'/(row['id']+'.json')).read_text()) for row in ROWS}
    counts=evaluation_counts(ROWS,payloads)
    points=derived(str(counts['point_errors']),'Headline resolved records with a published numeric actual in the sealed estimate’s unit.','/api/v1/scoreboard.json')
    intervals=derived(str(counts['preissued_intervals']),'Headline resolved records with an original receipt/2 80% interval and independent timestamp before the published actual release clock. The two legacy point calls never enter this group.','/api/v1/scoreboard.json')
    return f'<section class="empty" aria-label="Point errors and interval coverage"><h2>Point errors and interval coverage</h2><p>Resolved point errors: {points}. Resolved calls with pre-issued <span class="static">80%</span> intervals: {intervals}.</p><p>Only the latter group can enter interval-coverage reporting. Point-only calls cannot test interval coverage, however many resolve. No coverage percentage is reported here.</p></section>'


def receipt_table(rows, label, payloads=None):
    body = ''
    for row in rows:
        kind = row['kind'].split(' (')[0]
        receipt_path = f'{PREFIX}/components/receipts/{row["id"]}/'
        payload=(payloads[row['id']] if payloads is not None else
                 json.loads((ROOT/'receipts'/(row['id']+'.json')).read_text()))
        members = row['estimate']['unit'] == 'members'
        target = 'Quarter-end MA members' if members else 'Quarterly NJ gaming gross revenue'
        scope = ('Last reported figure plus the CMS change since then.' if new_format(payload) and payload.get('method',{}).get('id') == 'last_reported_plus_cms_change' else
                 'CMS aggregate; issuer definitions may differ.' if members else 'NJ only; not company-reported net revenue.')
        period = (payload.get('target') or {}).get('period_end', '2026-12') if new_format(payload) else payload.get('target_period', '2026-12')
        quarter = f'Q{(int(period[5:7])-1)//3+1} {period[:4]}'
        interval=sealed_interval(payload)
        range_cell='<span class="small">Not issued</span>'
        if interval is not None:
            prefix='$' if interval['unit']=='USD' else ''
            low=prefix+format(interval['low'],',f')
            high=prefix+format(interval['high'],',f')
            bounds=f'<span class="num-atomic">{low}–</span><wbr><span class="num-atomic">{high}</span>'
            range_cell=link('/receipts/'+row['id']+'.json',bounds,class_='num prov',
                            title='Original timestamped 80% interval').replace('class-=', 'class=')
        result=point_result(row,payload)
        exact_math=(f'{result[0]+result[1]:,f} − {result[0]:,f} = {result[1]:+,f} {row["estimate"]["unit"]}' if result else '')
        actual_cell=(derived(shown(result[0],row['estimate']['unit']),f'Exact recorded actual: {result[0]:,f} {row["estimate"]["unit"]}. Sealed point minus actual: {exact_math}.','/api/v1/scoreboard.json') if result else '—')
        error_cell=(derived('<span class="num-atomic">'+signed_change(result[1],row['estimate']['unit'])+'</span>',f'Exact sealed point minus recorded actual: {exact_math}. Point error is separate from interval coverage.','/api/v1/scoreboard.json') if result else '—')
        result_cell=chip(row)
        mobile_result=''
        if result:
            mobile_result=f'<div class="mobile-result"><span>Actual: {actual_cell}</span><span>Point error: {error_cell}</span></div>'
        amount = link('/receipts/'+row['id']+'.json', shown(row['estimate']['value'], row['estimate']['unit']), class_='num prov', title='Exact estimate in the timestamped payload').replace('class-=', 'class=')
        body += f'''<tr><td class="company-cell"><a class="company-link" href="{receipt_path}">{escape(row['company'])}</a><small><span class="static">{quarter}</span> · {kind}</small><a class="receipt-action" href="{receipt_path}">Read estimate →</a></td><td class="target-cell">{target}<small>{scope}</small></td><td class="numeric estimate-cell"><span class="mobile-label">Estimate</span>{amount}{mobile_result}</td><td><span class="mobile-label">80% range</span>{range_cell}</td><td class="numeric minor-column">{actual_cell}</td><td class="numeric minor-column">{error_cell}</td><td class="result-cell">{result_cell}</td><td class="date-cell"><a href="{receipt_path}#verification" title="{row.get('timestamped_utc', '')}">{date(row.get('timestamped_utc'))} · Verify →</a></td></tr>'''
    return f'''<table class="receipt-table" aria-label="{label}"><colgroup><col class="company-col"><col class="target-col"><col class="estimate-col"><col class="range-col"><col class="minor-column"><col class="minor-column"><col class="result-col"><col class="date-col"></colgroup><thead><tr><th scope="col">Company / receipt</th><th scope="col">Target</th><th scope="col" class="numeric">Estimate</th><th scope="col"><span class="static">80%</span> range</th><th scope="col" class="numeric minor-column">Actual</th><th scope="col" class="numeric minor-column">Error</th><th scope="col">Result</th><th scope="col">Timestamped</th></tr></thead><tbody>{body}</tbody></table>'''


def public_call_status(rows=None,payloads=None):
    """Published receipt records, separate from hypothetical sensitivity rows."""
    rows=ROWS if rows is None else rows
    if payloads is None:
        payloads={row['id']:json.loads((ROOT/'receipts'/(row['id']+'.json')).read_text()) for row in rows}
    ranges=sum(sealed_interval(payloads[row['id']]) is not None for row in rows)
    issued=derived(str(len(rows)),'Count of published receipt records, including all versions, in /api/v1/scoreboard.json.')
    resolved=derived(str(sum(row['status']=='Resolved' for row in rows)),
                     'Published receipt records with status Resolved in /api/v1/scoreboard.json.')
    range_status=('no ranges issued' if not ranges else
                  derived(str(ranges),'Count of original payloads with an issued 80% interval; later annotations are excluded.','/api/v1/scoreboard.json')+f' {"range" if ranges==1 else "ranges"} issued')
    return f'{issued} timestamped {"call" if len(rows)==1 else "calls"}, {resolved} resolved, {range_status}.'


def track_record():
    return f'''<p class="eyebrow">Public calls · current record</p><h1>Track record</h1><p class="lede">{public_call_status()}</p>
<p>DraftKings projects unobserved New Jersey quarter months. Humana uses the observed December CMS aggregate unchanged; issuer membership definitions may differ. Open a call for its target, inputs and timestamp evidence.</p>
{receipt_table(ROWS,'Public timestamped call record')}
<p class="small">Outcomes and errors are added after the target’s result is checked. Ranges are listed only when they were in the original timestamped payload.</p>{evaluation_status()}
<section><h2>Historical comparisons are separate</h2><p>The retrospective CMS sensitivity uses hypothetical historical estimates, not resolved timestamped calls. It does not establish a forward accuracy record or calibrated ranges.</p><p>{action('evidence/#lag-sensitivity','Review the retrospective comparison →',True)} {action('scoreboard/','Open the scoreboard →',True)}</p><p class="small">{link(PREFIX+'/archive/track-record/','Earlier EPS pilot record →')}</p></section>'''


def home():
    forecasts = [r for r in ROWS if r['headline'] and r['kind'].startswith(('Forecast', 'Directional'))]
    nowcasts = [r for r in ROWS if r['headline'] and r['kind'].startswith('Nowcast')]
    return f'''<p class="eyebrow">Public research · Component Tracker</p><h1>Timestamped calls</h1><p class="lede">Public estimates with independent timestamps. Outcomes and errors are added when each target reports; CMS membership and NJ gross revenue have different definitions from company KPIs.</p>
<p class="call-status">{public_call_status()} <span class="small">{link(PREFIX+'/track-record/','View the track record →')}</span></p><p class="small">{'Both' if len(ROWS) == 2 else 'All'} independently timestamped · RFC <span class="static">3161</span></p>
<section><div class="section-heading"><h2>Forecasts</h2><a href="{PREFIX}/components/methodology/#intervals-2">How scoring works →</a></div>{receipt_table(forecasts, 'Forecasts') if forecasts else '<p class="empty">No forecasts issued yet.</p>'}</section>
<section><div class="section-heading"><h2>Nowcasts</h2><span class="small">All months observed</span></div>{receipt_table(nowcasts, 'Nowcasts') if nowcasts else '<p class="empty">No nowcasts issued yet.</p>'}</section>
<p class="small">Only intervals in the original timestamped payload are shown. “Not issued” is not a zero-width range.</p>
<details><summary>Observations</summary><p class="small">No timestamped observation receipts have been issued. <a href="{PREFIX}/companies/">Browse the underlying company series</a>.</p></details>
{evaluation_status()}
<section class="editorial"><div><p class="eyebrow">How it works</p><h2>From public data<br>to a reported KPI</h2><a href="{PREFIX}/case/humana-q4-2026/" class="small">Read the Humana case →</a></div><div class="prose"><p>Medicare publishes monthly enrollment files. The Humana call uses its December CMS contract total unchanged as an estimate of issuer-reported membership. It tests the gap between definitions, not future enrollment growth.</p><p>The exact file is independently timestamped. Any change would be detectable: its fingerprint would no longer match the timestamped one. Once the target reports, its result can be compared with the original estimate.</p></div></section>
<aside class="caveat"><h2>What these calls can’t tell you</h2><p>CMS and issuer populations may differ. DraftKings covers state-level gross revenue for NJ only. Not company-reported net revenue.</p><p>Pennsylvania gaming data is excluded because written permission is required. Michigan gaming data is excluded because the regulator’s site blocks access. Backfilled capture times do not establish original release times.</p><a href="{PREFIX}/components/methodology/">Methods, sources and known limits →</a></aside>
<p class="small"><a href="{PREFIX}/search/">SEC reported financials lookup →</a> Separate from the operating-data calls.</p>'''


def spark(points):
    values = [float(p['value']) for p in points[-24:]]
    low, high = min(values), max(values)
    coords = ' '.join(f'{i*78/max(len(values)-1,1)+1:.1f},{23-(v-low)/max(high-low,1)*22:.1f}' for i,v in enumerate(values))
    return f'<svg class="sparkline" viewBox="0 0 80 24" aria-hidden="true"><polyline points="{coords}"/></svg>'


def tracked_groups():
    return [(group, title, [(ticker, company_name(ticker, name), {'MGM': 'betmgm'}.get(ticker, ticker.lower()),
                            SERIES[series_prefix + ticker])
                           for ticker, name in DATA['companies'][group].items()
                           if SERIES.get(series_prefix + ticker)])
            for group, title, series_prefix in [('cms', 'Medicare Advantage enrollment', 'cms:'),
                                                ('nj', 'New Jersey gaming revenue', 'igaming:')]]


def company_search_terms(ticker, name):
    # Match the published SEC issuer names as well as the directory's shorter labels.
    spaced_name = re.sub(r'([a-z])([A-Z])', r'\1 \2', name)
    legacy_aliases = [DATA['companies']['nj']['MGM']] if ticker == 'MGM' else []
    return ' '.join([name, ticker, spaced_name] + legacy_aliases + [row[1] for row in SEARCH_INDEX if row[0] == ticker])


def companies():
    groups = tracked_groups()
    total = sum(len(entries) for _, _, entries in groups)
    summary = ' · '.join(f'{len(entries)} {title} trackers' for _, title, entries in groups)
    jumps = ''.join(f'<a href="#tracked-{group}">{title} ({len(entries)}) ↓</a>' for group, title, entries in groups)
    body = f'''<h1>Choose a company</h1><p class="lede">Monthly operating data for {total} companies. Source observations are not company-reported results.</p><p class="small">CMS enrollment and NJ gaming have different publication schedules. NJ is the lagging series in this snapshot: {date(SERIES["igaming:DKNG"][-1]["period"])} versus CMS {date(SERIES["cms:HUM"][-1]["period"])}. Every row shows its actual source month; periods are not matched.</p>
<div data-company-directory><div class="directory-filter" hidden><label for="tracked-query">Find a tracked company</label><input id="tracked-query" type="search" placeholder="Company name or ticker" autocomplete="off" aria-controls="tracked-companies"><p id="directory-status" class="small" role="status">{total} companies shown.</p></div>
<p class="small coverage-summary">{summary}</p><nav class="coverage-links" aria-label="Tracked data groups">{jumps}</nav><div id="tracked-companies">'''
    for group, title, entries in groups:
        body += f'<section id="tracked-{group}" data-company-group><h2>{title}</h2><ul class="company-list">'
        for ticker, name, slug, points in entries:
            latest = points[-1]
            body += f'<li data-company-name="{escape(company_search_terms(ticker, name), quote=True)}"><a href="{PREFIX}/components/company/{slug}/"><span><b>{escape(name)}</b> <span class="small">{ticker if ticker != "MGM" else "Not MGM consolidated"}</span><small>{shown(latest["value"], "members" if group == "cms" else "USD")} · {date(latest["period"])}</small></span>{spark(points)}</a></li>'
        body += '</ul></section>'
    return body + f'''</div><p id="directory-empty" class="empty" hidden>No tracked company matches. Try another name or ticker, or <a href="{PREFIX}/search/">search SEC reported financials</a>.</p></div><p class="small">Not listed? <a href="{PREFIX}/search/">Search SEC companies for reported financials →</a> This is separate from our operating-data coverage.</p><p class="small"><a href="{PREFIX}/taiwan/">Taiwan supplier observations and licence attribution →</a></p>'''


def chart(points, title, unit='members', chart_id='series', bars=False):
    points = points[-24:]
    values = [float(p['value']) for p in points]
    low, high = (0, max(values)*1.12) if bars else (min(values)*.95, max(values)*1.05)
    span = max(high-low, 1)
    x = lambda i: 65+i*795/max(len(points)-1,1)
    y = lambda v: 290-(v-low)/span*255
    marks = ''
    table = ''
    for i,p in enumerate(points):
        text = f'{date(p["period"])} · {shown(p["value"], unit)} · captured {p["first_seen_at"]} · SHA-256 {p["artifact_sha256"]}'
        if bars:
            marks += f'<rect x="{x(i)-9:.2f}" y="{y(float(p["value"])):.2f}" width="18" height="{290-y(float(p["value"])):.2f}" class="{"accent-bar" if i>=len(points)-3 else "context-bar"}"/>'
        marks += f'<circle class="chart-point" cx="{x(i):.2f}" cy="{y(float(p["value"])):.2f}" r="4" data-readout="{escape(text, quote=True)}"><title>{escape(text)}</title></circle>'
        table += f'<tr><th scope="row">{date(p["period"])}</th><td data-label="{unit}">{prov(shown(p["value"], unit),p)}</td></tr>'
    grid = ''
    for i in range(4):
        v = low+(high-low)*i/3
        label = f'${v/1000000:,.0f}M' if unit == 'USD' else f'{v/1000000:.1f}M' if v>=1000000 else f'{v/1000:.0f}k'
        grid += f'<line class="grid" x1="65" x2="860" y1="{y(v):.1f}" y2="{y(v):.1f}"/><text x="55" y="{y(v)+5:.1f}" text-anchor="end">{label}</text>'
    axis = ''.join(f'<text x="{x(i):.1f}" y="325" text-anchor="middle">{date(points[i]["period"])}</text>' for i in sorted({0,len(points)//3,2*len(points)//3,len(points)-1}))
    line = '' if bars else '<polyline class="chart-line" points="'+' '.join(f'{x(i):.1f},{y(v):.1f}' for i,v in enumerate(values))+'"/>'
    # A separate compact viewBox keeps labels readable instead of shrinking
    # desktop lettering to a third of its size on phones.
    mobile_marks = ''
    mx = lambda i: 54+i*290/max(len(points)-1,1)
    my = lambda v: 220-(v-low)/span*185
    for i,p in enumerate(points):
        v=float(p['value'])
        if bars:
            mobile_marks += f'<rect x="{mx(i)-4:.2f}" y="{my(v):.2f}" width="8" height="{220-my(v):.2f}" class="{"accent-bar" if i>=len(points)-3 else "context-bar"}"/>'
        mobile_marks += f'<circle class="chart-point" cx="{mx(i):.2f}" cy="{my(v):.2f}" r="3" data-readout="{escape(date(p["period"])+" · "+shown(p["value"],unit)+" · captured "+p["first_seen_at"],quote=True)}"/>'
    mobile_grid=''
    for i in range(4):
        v=low+(high-low)*i/3
        label=f'${v/1000000:,.0f}M' if unit=='USD' else f'{v/1000000:.1f}M' if v>=1000000 else f'{v/1000:.0f}k'
        mobile_grid+=f'<line class="grid" x1="54" x2="344" y1="{my(v):.1f}" y2="{my(v):.1f}"/><text x="46" y="{my(v)+5:.1f}" text-anchor="end">{label}</text>'
    mobile_axis=''.join(f'<text x="{mx(i):.1f}" y="250" text-anchor="middle">{datetime.strptime(points[i]["period"],"%Y-%m").strftime("%b %y")}</text>' for i in sorted({0,len(points)//3,2*len(points)//3,len(points)-1}))
    mobile_line='' if bars else '<polyline class="chart-line" points="'+' '.join(f'{mx(i):.1f},{my(v):.1f}' for i,v in enumerate(values))+'"/>'
    mobile_svg=f'<svg class="mobile-chart" viewBox="0 0 375 280" role="img" aria-label="{escape(title,quote=True)}">{mobile_grid}{mobile_axis}{mobile_line}{mobile_marks}</svg>'
    subtitle = f'{"USD, monthly gross revenue" if unit == "USD" else "Members, monthly CMS contract aggregate"} · {date(points[0]["period"])}–{date(points[-1]["period"])}'+(' · Axis does not start at zero' if not bars else '')
    source_name = 'NJ Division of Gaming Enforcement' if unit == 'USD' else 'CMS Monthly Enrollment by Contract'
    # Tabs precede panels so Tab enters the selected view's links and controls.
    return f'''<section class="chart-module" aria-labelledby="{chart_id}-title"><h2 id="{chart_id}-title">{title}</h2><p class="small">{subtitle}</p>
<div class="chart-tabs" role="tablist" aria-label="{escape(title, quote=True)} views">{''.join(f'<button role="tab" id="{chart_id}-tab-{key}" aria-controls="{chart_id}-{key}" aria-selected="{str(key=="chart").lower()}">{name}</button>' for key,name in [('chart','Chart'),('table','Table'),('sources','Sources'),('download','Download')])}</div>
<div id="{chart_id}-chart" class="chart-panel" role="tabpanel"><svg class="desktop-chart" viewBox="0 0 920 350" role="img" aria-label="{escape(title, quote=True)}">{grid}{axis}{line}{marks}</svg>{mobile_svg}<p class="chart-readout" aria-live="polite">Select a month for its value and source capture time. {'January starts a new enrollment year.' if unit=='members' else 'Sportsbook revenue swings with game outcomes.' if chart_id=='sports' else 'Mapped brands, not casino-licensee totals.'}</p><label class="small" for="{chart_id}-month">Inspect month</label><select class="chart-selector" id="{chart_id}-month" aria-label="Inspect chart month">{''.join(f'<option value="{escape(date(p["period"])+" · "+shown(p["value"],unit)+" · captured "+p["first_seen_at"],quote=True)}">{date(p["period"])}</option>' for p in points)}</select></div>
<div id="{chart_id}-table" class="chart-panel chart-table" role="tabpanel" hidden><table><thead><tr><th scope="col">Period</th><th scope="col">{unit}</th></tr></thead><tbody>{table}</tbody></table></div>
<div id="{chart_id}-sources" class="chart-panel" role="tabpanel" hidden><p>Source: {link(points[-1]['url'],source_name)}. Mapping and aggregation: Quartermark.</p><p class="small">Each value in the table links to the original file, capture time and SHA-256 fingerprint. Capture time is not the original release time.</p><a href="{PREFIX}/components/methodology/#mapping">Mapping notes →</a></div>
<div id="{chart_id}-download" class="chart-panel" role="tabpanel" hidden><p>{link('/components/data.json','All normalized observations · JSON · '+filesize(ROOT/'components/data.json'),download='')} · {link('/components/vintages.json','Vintage archive · JSON · '+filesize(ROOT/'components/vintages.json'),download='')}</p></div>
<p class="small">Source: {link(points[-1]['url'],source_name)}. Mapping and aggregation: Quartermark.</p></section>'''


def cms_chart(points, title, unit='members', chart_id='series', bars=False, reported=(), limit=24):
    points = points[-limit:] if limit else points
    actuals = {row['period_end'][:7]:row for row in reported if row['value'] is not None}
    issuer_label = 'Alignment Health Plan Membership (HMO/PPO)' if any(row['ticker']=='ALHC' for row in actuals.values()) else 'Issuer quarter-end result'
    visible_actuals = [actuals[p['period']]['value'] for p in points if p['period'] in actuals]
    values = [float(p['value']) for p in points]
    low, high = (0, max(values)*1.12) if bars else (min(values+visible_actuals)*.95, max(values+visible_actuals)*1.05)
    span = max(high-low, 1)
    x = lambda i: 65+i*795/max(len(points)-1,1)
    y = lambda v: 290-(v-low)/span*255
    marks = ''
    table = ''
    for i,p in enumerate(points):
        text = f'{date(p["period"])} · CMS {shown(p["value"], unit)} members'
        actual = actuals.get(p['period'])
        if actual:
            marks += f'<rect class="chart-point issuer-point" x="{x(i)-4:.2f}" y="{y(actual["value"])-4:.2f}" width="8" height="8" data-period="{p["period"]}"><title>{date(p["period"])} · {issuer_label} {shown(actual["value"])} members</title></rect>'
        if bars:
            marks += f'<rect x="{x(i)-9:.2f}" y="{y(float(p["value"])):.2f}" width="18" height="{290-y(float(p["value"])):.2f}" class="{"accent-bar" if i>=len(points)-3 else "context-bar"}"/>'
        if limit or i==len(points)-1:
            marks += f'<circle class="chart-point" cx="{x(i):.2f}" cy="{y(float(p["value"])):.2f}" r="4" data-period="{p["period"]}"><title>{escape(text)}</title></circle>'
        issuer_cell = f'<td data-label="{issuer_label}">{evidence_views.issuer_number(actual) if actual else "—"}</td>' if visible_actuals else ''
        table += f'<tr data-period="{p["period"]}"><th scope="row">{date(p["period"])}</th><td data-label="{unit}">{prov(shown(p["value"], unit),p,compact=True)}</td>{issuer_cell}</tr>\n'
    grid = ''
    for i in range(4):
        v = low+(high-low)*i/3
        label = f'${v/1000000:,.0f}M' if unit == 'USD' else f'{v/1000000:.1f}M' if v>=1000000 else f'{v/1000:.0f}k'
        grid += f'<line class="grid" x1="65" x2="860" y1="{y(v):.1f}" y2="{y(v):.1f}"/><text x="55" y="{y(v)+5:.1f}" text-anchor="end">{label}</text>'
    axis = ''.join(f'<text x="{x(i):.1f}" y="325" text-anchor="middle">{date(points[i]["period"])}</text>' for i in sorted({0,len(points)//3,2*len(points)//3,len(points)-1}))
    line = '' if bars else '<polyline class="chart-line" points="'+' '.join(f'{x(i):.1f},{y(v):.1f}' for i,v in enumerate(values))+'"/>'
    # A separate compact viewBox keeps labels readable instead of shrinking
    # desktop lettering to a third of its size on phones.
    mobile_marks = ''
    mx = lambda i: 54+i*290/max(len(points)-1,1)
    my = lambda v: 220-(v-low)/span*185
    for i,p in enumerate(points):
        v=float(p['value'])
        actual=actuals.get(p['period'])
        if actual:
            mobile_marks += f'<rect class="chart-point issuer-point" x="{mx(i)-3:.2f}" y="{my(actual["value"])-3:.2f}" width="6" height="6" data-period="{p["period"]}"/>'
        if bars:
            mobile_marks += f'<rect x="{mx(i)-4:.2f}" y="{my(v):.2f}" width="8" height="{220-my(v):.2f}" class="{"accent-bar" if i>=len(points)-3 else "context-bar"}"/>'
        if limit or i==len(points)-1:
            mobile_marks += f'<circle class="chart-point" cx="{mx(i):.2f}" cy="{my(v):.2f}" r="3" data-period="{p["period"]}"/>'
    mobile_grid=''
    for i in range(4):
        v=low+(high-low)*i/3
        label=f'${v/1000000:,.0f}M' if unit=='USD' else f'{v/1000000:.1f}M' if v>=1000000 else f'{v/1000:.0f}k'
        mobile_grid+=f'<line class="grid" x1="54" x2="344" y1="{my(v):.1f}" y2="{my(v):.1f}"/><text x="46" y="{my(v)+5:.1f}" text-anchor="end">{label}</text>'
    mobile_axis=''.join(f'<text x="{mx(i):.1f}" y="250" text-anchor="middle">{datetime.strptime(points[i]["period"],"%Y-%m").strftime("%b %y")}</text>' for i in sorted({0,len(points)//3,2*len(points)//3,len(points)-1}))
    mobile_line='' if bars else '<polyline class="chart-line" points="'+' '.join(f'{mx(i):.1f},{my(v):.1f}' for i,v in enumerate(values))+'"/>'
    mobile_svg=f'<svg class="mobile-chart" viewBox="0 0 375 280" role="img" aria-label="{escape(title,quote=True)}">{mobile_grid}{mobile_axis}{mobile_line}{mobile_marks}</svg>'
    subtitle = f'{"USD, monthly gross revenue" if unit == "USD" else "Members, monthly CMS contract aggregate"} · {date(points[0]["period"])}–{date(points[-1]["period"])}'+(' · Axis does not start at zero' if not bars and low>0 else '')
    source_name = 'NJ Division of Gaming Enforcement' if unit == 'USD' else 'CMS Monthly Enrollment by Contract'
    legend = f'<p class="small chart-legend"><span class="cms-key">CMS monthly aggregate</span> · <span class="issuer-key">{issuer_label}</span>. Populations may differ; no issuer result is interpolated between quarters.</p>' if visible_actuals else ''
    issuer_periods=[p['period'] for p in points if p['period'] in actuals]
    issuer_coverage=(f'{len(issuer_periods)} quarter ends · {date(issuer_periods[0])}–{date(issuer_periods[-1])}'
                     if issuer_periods else 'No verified comparable quarter-end results')
    legend+=f'<p class="small series-coverage">CMS: {len(points)} monthly observations · {date(points[0]["period"])}–{date(points[-1]["period"])}.<br>Issuer results: {issuer_coverage}.</p>'
    issuer_header = f'<th scope="col">{issuer_label} · members</th>' if visible_actuals else ''
    table_caption = '<caption>Issuer values require an original-filing result for that quarter. — means unavailable for this month, not zero.</caption>' if visible_actuals else ''
    issuer_download = f' · {link(evidence_views.ACTUALS,"Original-filing issuer audit · JSON",download="")}' if visible_actuals else ''
    # Tabs precede panels so Tab enters the selected view's links and controls.
    return f'''<section class="chart-module" data-unit="{unit}" data-issuer-label="{issuer_label}" aria-labelledby="{chart_id}-title"><h2 id="{chart_id}-title">{title}</h2><p class="small">{subtitle}</p>{legend}
<div class="chart-tabs" role="tablist" aria-label="{escape(title, quote=True)} views">{''.join(f'<button role="tab" id="{chart_id}-tab-{key}" aria-controls="{chart_id}-{key}" aria-selected="{str(key=="chart").lower()}">{name}</button>' for key,name in [('chart','Chart'),('table','Table'),('sources','Sources'),('download','Download')])}</div>
<div id="{chart_id}-chart" class="chart-panel" role="tabpanel"><svg class="desktop-chart" viewBox="0 0 920 350" role="img" aria-label="{escape(title, quote=True)}">{grid}{axis}{line}{marks}</svg>{mobile_svg}<p class="chart-readout" aria-live="polite">Select a month for its value and source capture time. {'January starts a new enrollment year.' if unit=='members' else 'Sportsbook revenue swings with game outcomes.' if chart_id=='sports' else 'Mapped brands, not casino-licensee totals.'}</p><label class="small" for="{chart_id}-month">Inspect month</label><select class="chart-selector" id="{chart_id}-month" aria-label="Inspect chart month">{''.join(f'<option value="{p["period"]}">{date(p["period"])}</option>' for p in points)}</select></div>
<div id="{chart_id}-table" class="chart-panel chart-table" role="tabpanel" hidden><table>{table_caption}<thead><tr><th scope="col">Period</th><th scope="col">{unit}</th>{issuer_header}</tr></thead><tbody>{table}</tbody></table></div>
<div id="{chart_id}-sources" class="chart-panel" role="tabpanel" hidden><p>Source: {link(points[-1]['url'],source_name)}. Mapping and aggregation: Quartermark.</p><p class="small">Each value in the table links to the original file, capture time and SHA-256 fingerprint. Capture time is not the original release time.</p><a href="{PREFIX}/components/methodology/#mapping">Mapping notes →</a></div>
<div id="{chart_id}-download" class="chart-panel" role="tabpanel" hidden><p>{link('/components/data.json','All normalized observations · JSON · '+filesize(ROOT/'components/data.json'),download='')} · {link('/components/vintages.json','Vintage archive · JSON · '+filesize(ROOT/'components/vintages.json'),download='')}{issuer_download}</p></div>
<p class="small">Source: {link(points[-1]['url'],source_name)}. Mapping and aggregation: Quartermark.</p></section>'''


def filesize(path):
    size = path.stat().st_size
    return f'{size/1000:,.0f} KB' if size<1000000 else f'{size/1000000:.1f} MB'


def gaming_stats(ticker):
    cards=[]
    for key,label in [('igaming:','Online casino'),('sports:','Sportsbook')]:
        previous,latest=SERIES[key+ticker][-2:]
        change=Decimal(str(latest['value']))-Decimal(str(previous['value']))
        value=f'${Decimal(str(latest["value"])):,.0f}'
        explanation=f'{label}, {latest["period"]} ({latest["value"]}) minus {previous["period"]} ({previous["value"]}); USD. Monthly source observation, not a quarterly estimate or forecast error.'
        cards.append(f'<div class="stat"><dt>{label}<small>{date(latest["period"])} · USD</small></dt><dd>{prov(value,latest,label+" monthly NJ gross revenue")}</dd><small>{derived(signed_change(change,"USD"),explanation,"/components/data.json")} month-on-month</small></div>')
    caveat=' BetMGM is a joint venture, not MGM consolidated revenue.' if ticker=='MGM' else ''
    return '<dl class="stats nj-metrics" aria-label="Separate monthly New Jersey source observations">'+''.join(cards)+'</dl><p class="small">State-level gross revenue, not company-reported net revenue. These monthly observations do not resolve a quarterly call.'+caveat+'</p>'


def company(route):
    slug = route.split('/')[-1]
    ticker = 'MGM' if slug == 'betmgm' else slug.upper()
    cms = 'cms:'+ticker in SERIES
    name = company_name(ticker, DATA['companies']['cms' if cms else 'nj'][ticker])
    unit = 'members' if cms else 'USD'
    points = SERIES[('cms:' if cms else 'igaming:')+ticker]
    latest = points[-1]
    source_name = 'CMS monthly contract files' if cms else 'NJ DGE monthly reports'
    title = 'Medicare Advantage (MA) enrollment' if cms else 'New Jersey online gaming and sportsbook gross revenue'
    content = f'<p class="breadcrumb"><a href="{PREFIX}/companies/">Companies</a> / {escape(name)}</p><h1>{escape(name)} <span class="small">{ticker if ticker != "MGM" else "NJ mapped brands"}</span></h1><p class="lede">{title}</p>'
    receipt_id = company_receipt(slug)
    guidance = '<div class="actions page-actions">' + link('#series-title', 'Explore monthly data ↓', class_='action secondary').replace('class-=', 'class=') + (action('components/receipts/'+receipt_id+'/', 'Next: read the timestamped call →') if receipt_id else '') + '</div>'
    if cms:
        guidance += f'\n<p class="small company-jumps"><a href="#issuer-comparison">Issuer results ↓</a> · <a href="#contract-changes">Contract contributions ↓</a> · <a href="{PREFIX}/history/{slug}/">Full source history →</a></p>\n'
    guidance += f'''<dl class="meta"><div><dt>Source</dt><dd>{link(latest['url'],source_name)}</dd></div><div><dt>Unit</dt><dd>{'Members · CMS contract aggregate' if cms else 'USD · state-level gross revenue'}</dd></div><div><dt>Frequency</dt><dd>Monthly</dd></div><div><dt>Source archive</dt><dd>{date(points[0]['period'])}–{date(latest['period'])}. Chart below shows the latest {min(24,len(points))} months.</dd></div><div><dt>Last captured</dt><dd><time title="{latest['first_seen_at']}">{date(latest['first_seen_at'])}</time></dd></div><div><dt>Next release</dt><dd>Date not announced · monthly schedule</dd></div><div><dt>Mapping</dt><dd><a href="{PREFIX}/components/methodology/#mapping">Notes and definitions →</a></dd></div></dl>'''
    change = Decimal(str(latest['value']))-Decimal(str(points[-2]['value'])) if len(points)>1 else 0
    signed = signed_change(change, unit)
    issuer_stat = evidence_views.issuer_stat(AUDIT,ticker) if cms else '<dt>Company-reported net revenue</dt><dd class="stat-note">Not comparable</dd><small>State gross revenue is a different measure.</small>'
    if cms:
        next_cms=f'<small><a href="{PREFIX}/events/january-2027/"><span class="static">Next CMS readout: January 2027 · pending</span></a></small>'
        content += f'<dl class="stats"><div class="stat"><dt>Latest · {date(latest["period"])}</dt><dd>{prov(shown(latest["value"],unit),latest)}</dd><small>CMS contract aggregate</small>{next_cms}</div><div class="stat"><dt>Month-on-month · {unit}</dt><dd>{derived(signed,"Latest observation minus previous monthly observation: "+str(latest["value"])+" − "+str(points[-2]["value"]),"/components/data.json")}</dd><small>Change in source data; not a forecast score</small></div><div class="stat">{issuer_stat}</div></dl>'
    else:
        content += gaming_stats(ticker)
    content += research_steps(route) + guidance
    latest_value = shown(latest['value'],unit)
    reported = AUDIT.issuer_rows(ticker) if cms else []
    chart_title=f'{escape(name)}: {latest_value} {"members" if cms else "in online casino gross revenue"} in {date(latest["period"])}'
    content += cms_chart(points,chart_title,unit,reported=reported) if cms else chart(points,chart_title,unit,bars=True)
    if cms:
        content += f'\n<p class="small">Chart shows the latest {min(24,len(points))} months. <a href="{PREFIX}/history/{slug}/">View the full source archive · {date(points[0]["period"])}–{date(latest["period"])} →</a></p>\n'
        content += evidence_views.comparison(AUDIT,ticker,SERIES,company_name=name)
        content += evidence_views.contract_panel(AUDIT,ticker)
    if not cms:
        sports = SERIES['sports:'+ticker]
        content += chart(sports,f'{escape(name)}: {shown(sports[-1]["value"],"USD")} in monthly sportsbook gross revenue','USD','sports',True)
    company_rows = [r for r in ROWS if r['company'] == ('Humana' if ticker=='HUM' else 'DraftKings' if ticker=='DKNG' else name)]
    content += '<section><h2>Receipts</h2>'+(receipt_table(company_rows,'Company receipts') if company_rows else '<p class="empty">No receipt issued for this company. A source series alone is not a forecast.</p>')+'</section>'
    content += f'<aside class="caveat"><h2>What this data can’t tell you</h2><p>{"CMS and issuer membership definitions may differ. These are aggregates across mapped contracts, not company-reported membership. January starts a new enrollment year; changes can reflect plan and parent mapping as well as enrollment." if cms else "State-level gross revenue for NJ only. Not company-reported net revenue. Sportsbook results swing with game outcomes; brand mappings are not casino-licensee totals. BetMGM is a joint venture."}</p><p>Archive capture times do not prove when historical files first became public. Historical source data alone does not establish a pre-result forecast.</p></aside>'
    raw = source_main(route)
    notices = re.findall(r'<p class="notice">.*?</p>',raw,re.S)
    for notice in notices:
        # These two companies have reviewed, company-specific notes below.
        if ticker in ['ELV','CNC']:
            continue
        content += base.route_links(notice,route)
    if ticker=='ELV':
        content += '<aside class="caveat"><h2>Definition and contract limits</h2><p><a href="https://github.com/UFNM-Xenon/ufnm-xenon.github.io/blob/main/docs/verification-log.md#elevance-and-centene-filings">Three continuing contracts account for most of the December 2025 to January 2026 CMS drop</a>, without a change in their reported parent. This observation does not establish a forecasting result; the treatment of dual-eligible members in issuer filings remains unresolved.</p></aside>'
    elif ticker=='CNC':
        content += '<aside class="caveat"><h2>Centene’s reported scope</h2><p>The issuer’s Medicare membership row includes Medicare Supplement and Applicable Integrated Plans, not just Medicare Advantage. Prescription Drug Plan membership is listed separately. No comparable standalone MA actual has been verified, so the broader row is not used to calculate an MA gap or forecast error.</p></aside>'
    content += f'<section><h2>Historical check</h2><p>No eligible point-in-time comparison is established. A retrospective harsh-lag sensitivity is available for matched CVS and Humana quarters; it is not an accuracy record.</p><a href="{PREFIX}/evidence/#lag-sensitivity">Assumptions, matched quarters and baseline differences →</a></section>' if cms else f'<section><h2>Historical check</h2><p>No eligible point-in-time comparison is established for this company. Error metrics are not available, not zero.</p><a href="{PREFIX}/components/methodology/#quarterly-backtest">Eligibility rules →</a></section>'
    if ticker=='HUM':
        content += f'<p><a href="{PREFIX}/case/humana-q4-2026/">Humana: the timestamped estimate and its limits →</a></p>'
    return content


def source_main(route):
    text = source_html(route)
    return re.search(r'<main\b[^>]*>(.*?)</main>',text,re.S)[1]


def source_html(route):
    # Production uses this renderer too. Keep the original imported documents
    # separate so rebuilding cannot wrap an already-restyled page a second time.
    original = ROOT/'pipeline/site/legacy'/route/'index.html'
    return (original if original.exists() else ROOT/route/'index.html').read_text()


def history(route):
    ticker=route.split('/')[-1].upper()
    name=DATA['companies']['cms'][ticker]
    points=SERIES['cms:'+ticker]
    content=f'<p class="breadcrumb"><a href="{PREFIX}/components/company/{ticker.lower()}/">{escape(name)}</a> / Full history</p><h1>{escape(name)}<br>Full source history</h1><p class="lede">All {len(points)} archived monthly CMS observations, with original-filing issuer results where verified.</p><p class="small">Fixed parent-name aliases are not a historical ownership record. Zero or flat aggregates can reflect unmatched or suppressed contracts, not proven issuer membership. Archive captures are not point-in-time publication evidence.</p>'
    return content+cms_chart(points,'CMS archive and issuer quarter-end results','members','archive',reported=AUDIT.issuer_rows(ticker),limit=None)


def dkng_reconstruction(payload):
    """Reconstruct the legacy quarter from its sealed inputs, not a new call."""
    if (payload['company'],payload['target_period'],payload['unit'])!=('DraftKings','2026-12','USD'):
        raise ValueError('Unsupported receipt reconstruction')
    periods=('2026-10','2025-10','2025-11','2025-12')
    expected={(period,series) for period in periods for series in ('iGaming','Sportsbook')}
    inputs={(item['period'],item['series']):item for item in payload['inputs']}
    if set(inputs)!=expected or len(payload['inputs'])!=len(expected):
        raise ValueError('Reconstruction requires exactly the eight sealed monthly inputs')
    if any(type(item['value']) is not int for item in inputs.values()):
        raise ValueError('Reconstruction requires integer-dollar inputs')
    totals={period:sum(inputs[period,series]['value'] for series in ('iGaming','Sportsbook')) for period in periods}
    if totals['2025-10']==0:
        raise ValueError('Cannot reconstruct a zero October denominator')
    factor=Fraction(totals['2026-10'],totals['2025-10'])
    months=[{'period':'2026-10','basis':'2026-10','status':'Observed input','value':Fraction(totals['2026-10'])}]
    months += [{'period':'2026-'+month,'basis':'2025-'+month,'status':'Reconstructed projection',
                'value':totals['2025-'+month]*factor} for month in ('11','12')]
    quarter=round(sum(row['value'] for row in months))
    if quarter!=payload['value']:
        raise ValueError('Reconstruction does not reproduce the sealed quarter estimate')
    return {'inputs':inputs,'totals':totals,'factor':factor,'months':months,'quarter':quarter}


def dkng_reconstruction_view(payload):
    model=dkng_reconstruction(payload)
    source='/receipts/2026-12-draftkings-nj.json'
    def component(period,series):
        item=model['inputs'][period,series]
        return prov(f'${item["value"]:,}',item)
    factor=model['factor']
    factor_text=f'{Decimal(factor.numerator)/Decimal(factor.denominator):.10f}×'
    formula=f'({component("2026-10","iGaming")} + {component("2026-10","Sportsbook")}) ÷ ({component("2025-10","iGaming")} + {component("2025-10","Sportsbook")})'
    rows=[]
    for row in model['months']:
        value=row['value']
        amount=f'${Decimal(value.numerator)/Decimal(value.denominator):,.2f}'
        basis=derived(f'${model["totals"][row["basis"]]:,}',
                      'Casino plus sportsbook for '+row['basis']+' in the sealed payload.',source)
        explanation=('Observed combined October input.' if row['status']=='Observed input' else
                     row['basis']+' combined total multiplied by the exact combined October ratio; reconstructed here, not an issued monthly forecast.')
        rows.append(f'<tr><th scope="row">{date(row["period"])}<small>{row["status"]}</small></th><td>{date(row["basis"])}: {basis}</td><td class="numeric">{derived(amount,explanation,source)}</td></tr>')
    return f'''<section id="reconstruction"><h3>Reconstruction from sealed inputs</h3><p>The receipt issued a quarter total, not a monthly path. This reconstruction combines casino and sportsbook within each month, then applies one combined October year-on-year multiplier.</p>
<p>October multiplier = {formula} = {derived(factor_text,'Combined October 2026 divided by combined October 2025. The displayed factor is rounded; all projections use the exact fraction.',source)}.</p>
<table class="readout-table"><caption>USD. November and December are reconstructed projections, not additional timestamped calls. Displayed months are rounded to cents; the quarter is summed unrounded, then rounded once to the nearest dollar.</caption><thead><tr><th scope="col">Quarter month / status</th><th scope="col">Combined source-month basis</th><th scope="col">Combined amount · USD</th></tr></thead><tbody>{''.join(rows)}</tbody></table>
<p>Quarter = observed October + prior November × October multiplier + prior December × October multiplier = {derived(f'${model["quarter"]:,}','Sum the observed October total and both unrounded reconstructed months, then round the quarter to the nearest dollar. Matches the unchanged sealed point estimate.',source)}.</p></section>'''


def receipt_reconstruction(receipt_id,payload):
    if receipt_id=='2026-12-draftkings-nj':
        return dkng_reconstruction_view(payload)
    return '<p class="small">No reconstruction is provided here for this receipt. Inspect its exact original payload below.</p>'


def cms_change_view(payload):
    """Show the arithmetic from the sealed inputs, and refuse to publish if it disagrees."""
    inputs = payload['inputs']
    issuer, start, end = inputs[:3]
    moves = [p for p in inputs[3:] if p['source_id'].startswith('cms_relabelled_contract:')]
    if ([p['source_id'] for p in inputs[:3]] != ['issuer_reported_members'] + ['cms_monthly_enrollment_contract']*2
            or len(moves) != len(inputs)-3):
        raise ValueError('Unexpected inputs for the CMS change method')
    change = int(end['value'])-int(start['value'])
    adjustment = sum(int(p['value']) for p in moves)
    if int(issuer['value'])+change-adjustment != int(payload['estimate']['point']):
        raise ValueError('The sealed estimate does not follow from its sealed inputs')
    source = '/receipts/'+payload['receipt_id']+'.json'
    rows = [(f'Company-reported members · {date(issuer["period"])}', sealed_input(issuer)),
            (f'CMS change · {date(start["period"])} to {date(end["period"])}',
             derived(signed_change(change), f'{end["value"]} minus {start["value"]}; CMS contract totals.', source))]
    rows += [(f'Contract {escape(p["source_id"].split(":")[1])} relabelled by CMS, not growth',
              derived(signed_change(-int(p['value'])), 'Removed from the CMS change: this contract already existed under another parent.', source)) for p in moves]
    rows.append(('Estimate', derived(shown(payload['estimate']['point']), 'Sum of the rows above. Matches the sealed point estimate.', source)))
    body = ''.join(f'<tr><th scope="row">{label}</th><td class="numeric" data-label="Members">{value}</td></tr>' for label, value in rows)
    return f'<h3>How the estimate adds up</h3><table class="readout-table"><thead><tr><th scope="col">Step</th><th scope="col" class="numeric">Members</th></tr></thead><tbody>{body}</tbody></table>'


def sealed_input(source):
    return prov(shown(source['value']), {'url': source['url'], 'first_seen_at': source['first_seen_utc'], 'artifact_sha256': source['file_sha256']})


def receipt_v2(route, row, payload, anchors=None, evidence=None):
    """Detail page for receipt/2 calls. Everything shown comes from the sealed file."""
    if payload.get('method', {}).get('id') != 'last_reported_plus_cms_change':
        raise ValueError('No reviewed page for this receipt/2 method')
    receipt_id = payload['receipt_id']
    estimate, target, interval = payload['estimate'], payload['target'], sealed_interval(payload)
    if estimate['unit'] != 'members' or interval is None:
        raise ValueError('This receipt/2 method needs a member estimate with a range')
    anchors = json.loads((ROOT/'receipts/anchors'/f'{receipt_id}.json').read_text()) if anchors is None else anchors
    name, timestamp = escape(payload['company']['name']), anchors['official_timestamp_utc']
    json_path = '/receipts/'+receipt_id+'.json'
    title = f'{name}: reported members at quarter end'
    period = target['period_end']
    sealed = lambda label: link(json_path, label, class_='num prov', title='Exact value in the timestamped payload').replace('class-=', 'class=')
    result = point_result(row, payload)
    outcome = (f'Reported {shown(result[0])}. Estimate minus reported: {signed_change(result[1])}.' if result else
               f'No result published. Expected {date(target["expected_resolution_date"])}; date not announced.')
    params = estimate['interval_method_params']
    proofs = ''.join(f'<li>✓ <a href="/{p["tsr"]}">RFC 3161 · {"FreeTSA" if p["tsa"]=="freetsa" else "DigiCert"}</a> <time title="{p["gen_time_utc"]}">{p["gen_time_utc"].replace("T"," ").replace("Z"," UTC")}</time></li>' for p in anchors['rfc3161'])
    inputs = ''.join(f'<tr><th scope="row">{escape({"issuer_reported_members": "Company earnings exhibit", "cms_monthly_enrollment_contract": "CMS contract total"}.get(p["source_id"], "CMS contract "+p["source_id"].split(":")[-1]))} · {date(p["period"])}</th><td data-label="Value">{sealed_input(p)}</td><td data-label="Available" class="small">{date(p["first_seen_utc"])} · {"SEC acceptance" if p["availability_basis"]=="sec_acceptance" else "our capture"}</td></tr>' for p in payload['inputs'])
    earlier = payload['supersedes']
    history = (f'<p>Version {escape(payload["version"])}. {link(PREFIX+"/components/receipts/"+earlier+"/", "The first version")} stays the scored headline call.</p>' if earlier else
               '<p>First version. This is the scored headline call.</p>')
    content = f'''<p class="breadcrumb"><a href="{PREFIX}/scoreboard/">Timestamped calls</a> / {name}</p><h1>{title}</h1>
<p class="small">Q{(int(period[5:7])-1)//3+1} {period[:4]} · Quarter ending {date(period)} · <span class="kind">{row['kind']}</span></p>
<section class="call-summary" aria-label="Timestamped call summary"><dl class="call-facts">
<div class="call-estimate"><dt>Timestamped estimate</dt><dd>{sealed(shown(estimate['point']))}</dd><dd class="small">members · <span class="static">80%</span> range {sealed(shown(interval['low'])+' to '+shown(interval['high']))}</dd></div>
<div><dt>Outcome</dt><dd>{chip(row)}{"" if result else " · Cannot yet be scored"}</dd><dd class="small">{outcome}</dd></div>
<div><dt>Independently timestamped</dt><dd><a href="#verification"><time datetime="{timestamp}">{date(timestamp)} at {timestamp[11:19]} UTC</time></a></dd></div></dl>
<p class="small">The range is provisional: it comes from {derived(escape(params['n_history']), 'Past same-quarter cases in the sealed payload; retrospective, not live calls.', json_path)} past quarters recalculated afterwards, not from live calls.</p></section>
<div class="actions page-actions"><a class="action secondary" href="#inputs">Read the source inputs ↓</a><a class="action" href="#verification">Check timestamp evidence ↓</a></div>
<section><h2>Method</h2><p>{escape(payload['method']['description'])}</p>{cms_change_view(payload)}</section>
<section id="inputs"><h2>Inputs</h2><table><thead><tr><th scope="col">Source / period</th><th scope="col">Value</th><th scope="col">Available</th></tr></thead><tbody>{inputs}</tbody></table></section>
<aside class="caveat"><h2>What this estimate can’t tell you</h2><ul>{''.join(f'<li>{escape(text)}</li>' for text in payload['caveats'])}</ul></aside>
<section id="verification"><h2>Fingerprint and timestamps</h2><div class="hash-block"><p class="micro">SHA-256</p><div class="hash-row"><code>{row['sha256']}</code><button data-copy="{row['sha256']}" aria-label="Copy SHA-256 fingerprint">Copy</button></div><ul class="proofs">{proofs}</ul><p class="small">Timestamps attest to the exact bytes, not the estimate’s correctness. Compare the verified time with the actual release. <a href="{PREFIX}/verify/">How to check →</a></p></div></section>
<section><h2>Version history</h2>{history}</section>'''
    evidence = base.route_links(re.sub(r'<h1>.*?</h1>', '', source_main(route), count=1, flags=re.S), route) if evidence is None else evidence
    content += f'<details><summary>Full receipt evidence, proof requests and exact payload</summary>{evidence}</details><p>{link(json_path,"View raw JSON · exact sealed bytes")} · {link("/receipts/"+receipt_id+".sha256","Download SHA-256",download="")}</p>'
    return title, content


def receipt(route):
    receipt_id = route.split('/')[-1]
    row = next(r for r in ROWS if r['id']==receipt_id)
    payload = json.loads((ROOT/'receipts'/f'{receipt_id}.json').read_text())
    if new_format(payload):
        return receipt_v2(route, row, payload)
    anchors = json.loads((ROOT/'receipts/anchors'/f'{receipt_id}.json').read_text())
    title = 'Humana’s quarter-end Medicare Advantage membership' if row['company']=='Humana' else 'DraftKings’ New Jersey gaming gross revenue'
    target = datetime.strptime(payload['target_period'], '%Y-%m')
    quarter_end = target.replace(day=monthrange(target.year, target.month)[1]).strftime('%Y-%m-%d')
    timestamp = anchors['official_timestamp_utc']
    pending = row['status'] == 'Pending'
    outcome_text = ' · Cannot yet be scored' if pending else ''
    outcome_note = (f'No actual published. Expected {date(row["expected_resolution_date"])}; date not announced.'
                    if pending else 'See the original receipt evidence below for outcome details.')
    scope = ('Based on CMS contract enrollment. This estimates issuer-reported Medicare Advantage membership; CMS and issuer populations may differ.'
             if row['company']=='Humana' else
             'Based on NJ DGE gaming reports, including mapped Golden Nugget. New Jersey gross revenue only. Not company-reported net revenue.')
    content = f'''<p class="breadcrumb"><a href="{PREFIX}/scoreboard/">Timestamped calls</a> / {escape(row['company'])}</p><h1>{title}</h1>
<p class="small">Q{(target.month-1)//3+1} {target.year} · Quarter ending {date(quarter_end)} · <span class="kind">{row['kind']}</span></p>
<section class="call-summary" aria-label="Timestamped call summary"><dl class="call-facts">
<div class="call-estimate"><dt>Timestamped estimate</dt><dd>{link('/receipts/'+receipt_id+'.json',shown(payload['value'],payload['unit']),class_='num prov').replace('class-=', 'class=')}</dd><dd class="small">{payload['unit']}</dd></div>
<div><dt>Outcome</dt><dd>{chip(row)}{outcome_text}</dd><dd class="small">{outcome_note}</dd></div>
<div><dt>Independently timestamped</dt><dd><a href="#verification"><time datetime="{timestamp}">{date(timestamp)} at {timestamp[11:19]} UTC</time></a></dd></div></dl>
<p>{scope}</p><p class="small">No interval in the original timestamped payload, and no monthly projection path. The timestamped point estimate is not a reported result.</p>
<p class="small">A timestamp establishes when the file existed, not whether the estimate is right or predates the actual release.</p></section>
<div class="actions page-actions"><a class="action secondary" href="#inputs">Read the source inputs ↓</a><a class="action" href="#verification">Check timestamp evidence ↓</a></div>'''
    if row['company'] == 'Humana':
        content += '<aside class="caveat"><h2>A test of definitions, not enrollment growth</h2><p>This call takes December’s CMS contract aggregate unchanged. It estimates issuer-reported quarter-end Medicare Advantage membership using that same number; no future monthly enrollment is projected. A close result would support this particular population match, not establish a general forecasting edge.</p></aside>'
    proof_lines = ''.join(f'<li>✓ <a href="/{p["tsr"]}">RFC 3161 · {"FreeTSA" if p["tsa"]=="freetsa" else "DigiCert"}</a> <time title="{p["gen_time_utc"]}">{p["gen_time_utc"].replace("T"," ").replace("Z"," UTC")}</time></li>' for p in anchors['rfc3161'])
    proof_section = f'''<section id="verification"><h2>Fingerprint and timestamps</h2><div class="hash-block"><p class="micro">SHA-256</p><div class="hash-row"><code>{row['sha256']}</code><button data-copy="{row['sha256']}" aria-label="Copy SHA-256 fingerprint">Copy</button></div><ul class="proofs">{proof_lines}<li><a href="/receipts/{receipt_id}.json.ots">OpenTimestamps proof</a> · awaiting Bitcoin confirmation in this snapshot</li></ul><p class="proof-summary">Independent timestamp: <time title="{timestamp}">{date(timestamp)} at {timestamp[11:19]} UTC</time>.</p><p class="small">Timestamps attest to the exact bytes, not the estimate’s correctness. Compare the verified time with the actual release. <a href="{PREFIX}/verify/">How to check →</a></p></div></section>'''
    content += f'<section><h2>Method</h2><p>{escape(payload["method"])}</p></section><section id="inputs"><h2>Inputs</h2>'
    if row['company']=='DraftKings':
        content += receipt_reconstruction(receipt_id,payload)
    content += '<h3>Sealed source inputs</h3><table><thead><tr><th scope="col">Source / period</th><th scope="col">Value</th><th scope="col">Captured</th></tr></thead><tbody>'
    for p in payload['inputs']:
        content += f'<tr><th scope="row">{p.get("series","CMS enrollment")} · {date(p["period"])}</th><td data-label="Value">{prov(shown(p["value"],payload["unit"]),p)}</td><td data-label="Captured" class="small">{date(p["first_seen_at"])}</td></tr>'
    content += '</tbody></table></section>'
    content += f'<aside class="caveat"><h2>What this estimate can’t tell you</h2><p>{"CMS contract aggregate; issuer populations may differ." if row["company"]=="Humana" else "State-level gross revenue for NJ only. Not company-reported net revenue. Includes mapped Golden Nugget. Pennsylvania and Michigan are excluded."}</p><p>This legacy receipt retains its original sealed bytes and does not use <span class="static">receipt/2</span>. Its public mirror was committed about nine hours after the original internal commit. Git committer times are self-reported; only a verified independent proof establishes an external timestamp.</p></aside>'
    content += proof_section
    content += f'<section><h2>Version history</h2><p><span class="kind">Original sealed estimate</span> Original payload preserved unchanged. Later metadata and timestamp proofs do not rewrite it.</p><p>{link("/receipts/annotations/"+receipt_id+".json","Later annotation: expected release and classification")} · {link("/receipts/anchors/"+receipt_id+".json","Timestamp metadata")}</p></section>'
    evidence = base.route_links(re.sub(r'<h1>.*?</h1>', '', source_main(route), count=1, flags=re.S), route)
    payload_path = '/receipts/' + receipt_id + '.json'
    download_action = link(payload_path, 'Download exact payload')
    if evidence.count(download_action) != 1:
        raise ValueError('Receipt download insertion point changed; update the preview adapter.')
    evidence = evidence.replace(download_action, link(payload_path, 'Download exact payload', download=''))
    content += f'<details><summary>Full receipt evidence, proof requests and exact payload</summary>{evidence}</details><p>{link(payload_path,"View raw JSON · exact sealed bytes")} · {link("/receipts/"+receipt_id+".sha256","Download SHA-256",download="")}</p>'
    return title,content


def data_page(sector_sources=''):
    rows = ''
    audits=''
    for name,filename,description in [
        ('Issuer results','issuer-actuals.json','Extracted values, definitions and original-filing provenance. Broader Medicare figures remain separate from standalone MA.'),
        ('Ranked summary','cms-contract-drivers.json','The ten largest monthly contract contributions and the arithmetic residual for each tracked insurer; not the national CMS file.'),
        ('All contracts mapped to the six insurers in either month','cms-contract-ledger.json','Published contract counts, parent mappings and counted aggregate contributions, including unavailable counts. This is not the national CMS contract file.'),
        ('Retrospective quarterly sensitivity','cms-sensitivity.json','Quarterly observations, baseline inputs, errors and eligibility flags. Only matched rows passing the date screen enter the paired sample.')]:
        audits+=f'<li>{link(PREFIX+"/data/"+filename,name+" · JSON · "+filesize(HERE/"data"/filename),download="")}<p class="small">{description}</p></li>'
    for name,path in [('Normalized observations','components/data.json'),('Vintage archive','components/vintages.json')]:
        rows += f'<tr><th scope="row">{name}</th><td data-label="Coverage">CMS, NJ DGE, Taiwan suppliers</td><td data-label="Snapshot">{date(DATA["snapshot_at"])}</td><td data-label="Licence"><a href="https://github.com/UFNM-Xenon/ufnm-xenon.github.io/blob/main/docs/sources.md">Source-specific</a></td><td data-label="Download">{link("/"+path,"JSON · "+filesize(ROOT/path),download="")}</td></tr>'
    return f'<h1>Data</h1><p class="lede">The observations behind the tracker, with their source and capture history.</p><table><thead><tr><th scope="col">Dataset</th><th scope="col">Coverage</th><th scope="col">Snapshot</th><th scope="col">Licence</th><th scope="col">Download</th></tr></thead><tbody>{rows}</tbody></table>{sector_sources}<section id="source-audits"><h2>Insurer source audits</h2><ul>{audits}</ul><p class="small">Issuer downloads contain extracts and links to original filings, not locally archived raw exhibit files. Sensitivity is retrospective, not a point-in-time forecast record.</p></section><p class="small">Each vintage records the original source URL, SHA-256 fingerprint and UTC capture time. Capture time is not the original release time. The normalized observation and vintage downloads include all available series, not just the months shown on company charts.</p><p class="small">CSV is not published in this snapshot. <a href="{PREFIX}/taiwan/">Taiwan FSC attribution and Open Government Data License →</a></p>'


def verify():
    raw = source_main('verify')
    raw = raw.replace('<h1>Verify a receipt</h1>','<h1>Verify a receipt</h1>')
    proof_links = ''.join(f'<li>{link(PREFIX + "/components/receipts/" + row["id"] + "/#verification", "Inspect " + escape(row["company"]) + "’s fingerprint and proof files →")}</li>' for row in ROWS)
    return raw+f'<div class="flow" aria-label="Verification process"><span>Receipt bytes</span><b aria-hidden="true">→</b><span>SHA-256 fingerprint</span><b aria-hidden="true">→</b><span>Independent timestamp<br><small>TSA + Bitcoin when confirmed</small></span><b aria-hidden="true">→</b><span>Compare against the actual release time</span></div><aside class="caveat"><h2>What verification proves</h2><p>The estimate existed by the independently verified time. It does not prove the estimate is correct, or that it predates the actual release; check the release time separately.</p></aside><section><h2>Choose the receipt to check</h2><ul>{proof_links}</ul></section>'


def imported(route):
    source_route = LEGACY_SOURCE_ROUTES.get(route,route)
    content = base.route_links(source_main(source_route),source_route)
    content = re.sub(r'<script\b[^>]*>.*?</script>','',content,flags=re.S|re.I)
    # Legacy SVG mark colours use the same neutral/accent tokens as new charts.
    content = re.sub(r'(stroke|fill)="#[0-9a-fA-F]{3,8}"',r'\1="var(--accent)"',content)
    if route in ['archive','archive/track-record','methodology','out-of-coverage']:
        content=content.replace('href="'+PREFIX+'/track-record/"','href="'+PREFIX+'/archive/track-record/"')
        if route=='archive/track-record':
            content=content.replace('href="'+PREFIX+'/"','href="'+PREFIX+'/archive/#covered-companies"')
            content=content.replace('class="stat-strip"','class="archive-record-stats"')
            content=re.sub(r'(<h1\b[^>]*>)Track record(</h1>)',r'\1Earlier EPS record\2',content)
            content=content.replace('The pilot has not published any forecasts.','The earlier EPS pilot did not publish any forecasts.')
            content=content.replace('No forecasts, probabilities or ranges have been released.','No EPS forecasts, probabilities or ranges were released in that pilot.')
            content=content.replace('The live record starts only after Quant signs off on the significance test and forecast calibration passes.','The earlier pilot required Quant sign-off on the significance test and passing forecast calibration before a live record could start.')
        content = f'<aside class="archive-notice"><b>Earlier EPS research pilot</b><p>The content below describes the earlier pilot, not the current Component Tracker. <a href="{PREFIX}/scoreboard/">Current scoreboard →</a></p></aside>'+content
    if route=='components/methodology':
        content = content.replace('Component Tracker methodology','Methodology')
        content = content.replace('<section id="intervals"><h2>Intervals</h2>', '<section id="intervals"><h2 id="intervals-2">Point errors and intervals</h2><p><b>Point error = sealed estimate − actual.</b> Positive values are overestimates; negative values are underestimates. Errors retain the target’s unit.</p>')
        content = content.replace('The scoreboard counts interval hits only for confirmed resolutions with an interval.', 'The scoreboard counts resolved point errors separately from resolved calls with a pre-issued interval. It does not report an interval coverage rate.')
        content = content.replace('Earlier experiments with related series did not reliably beat a seasonal naive baseline. ', '')
        content = content.replace('No gain over the seasonal naive baseline in the brief’s diagnostic. ', '')
        content = content.replace('This does not explain the backtest result; the treatment', 'The treatment')
        content = content.replace('Quarterly baseline comparison', 'Point-in-time baseline comparison')
        content = content.replace('<section id="quarterly-backtest">', f'<section id="quarterly-backtest"><p class="research-link">Verified issuer results and a separate <a href="{PREFIX}/evidence/#lag-sensitivity">retrospective harsh-lag sensitivity</a> are available. They do not establish a point-in-time forecast record.</p>')
        content = re.sub(r'(<section id="baselines-and-metrics"><h2>.*?</h2>)<p>.*?</p>',r'\1<p>The retrospective sensitivity compares the unchanged CMS level, the latest earlier issuer result (random walk), and the same issuer quarter last year (seasonal naïve). Each baseline uses only issuer filings accepted by the simulated origin. Qualifying quarters must pass both the SEC-acceptance and exhibit-date screens, but earliest issuer release times remain unverified. These comparisons are not independently timestamped forecasts.</p>',content,flags=re.S)
        content = content.replace('public data that directly measures part of a reported KPI.', 'public data that counts all or part of a reported KPI, with definitional gaps listed per company.')
        content = content.replace('Payloads cannot be changed.', 'Any change would be detectable: its fingerprint would no longer match the timestamped one.')
        # Keep every factual limit, but give the caveat treatment visual priority.
        content = re.sub(r'<section id="known-failures-and-limits">','<section class="caveat" id="known-failures-and-limits">',content)
    if route in ['components/methodology','case/humana-q4-2026']:
        comparison = f'<section id="quarterly-backtest"><h2>Historical comparisons, not a forecast record</h2><p>No eligible point-in-time forecast record is established. A separate retrospective sensitivity compares the CMS level, random walk and seasonal naïve on matched CVS and Humana quarters.</p><p><a href="{PREFIX}/evidence/#lag-sensitivity">Review the matched results and availability assumptions →</a></p><p class="small">Backfilled CMS captures and unverified earliest issuer release times do not establish real-time availability. <a href="https://github.com/UFNM-Xenon/ufnm-xenon.github.io/blob/main/docs/verification-log.md#backtest-and-publication-timing">Archived inputs and timing limits</a>.</p></section>'
        content = re.sub(r'<section id="quarterly-backtest">.*?</section>',comparison,content,flags=re.S)
        headings = []
        used = set(re.findall(r'\bid="([^"]+)"',content))
        def heading_id(match):
            attrs, label = match[1], match[2]
            plain = unescape(re.sub('<[^>]*>', '', label))
            existing = re.search(r'\bid="([^"]+)"', attrs)
            if existing:
                key = existing[1]
            else:
                slug = re.sub('[^a-z0-9]+', '-', plain.lower()).strip('-') or 'section'
                key = slug
                suffix = 2
                while key in used:
                    key = f'{slug}-{suffix}'
                    suffix += 1
                used.add(key)
                attrs += f' id="{key}"'
            headings.append((key, escape(plain)))
            return f'<h2{attrs}>{label}</h2>'
        content = re.sub(r'<h2([^>]*)>(.*?)</h2>',heading_id,content,flags=re.S)
        toc = ''.join(f'<a href="#{key}">{label}</a>' for key,label in headings)
        content = f'<div class="document-layout"><nav class="toc" aria-label="Page contents"><details open><summary>Contents</summary>{toc}</details></nav><article>{content}</article></div>'
    if route=='search':
        content = content.replace('class="intro"','class="intro"').replace('<form id="search-form"','<form class="search-form" id="search-form"')
        content = content.replace('<p class="eyebrow">SEC filing directory</p>','<p class="eyebrow">SEC filing directory</p>')
    return content


class AnnotateNumbers(HTMLParser):
    """Classify numeric text; source-linked values are promoted separately.

    Existing legacy prose numbers are static labels, not invented provenance.
    """
    def __init__(self, multiline=False):
        super().__init__(convert_charrefs=False)
        self.parts=[];self.stack=[];self.multiline=multiline

    def handle_starttag(self, tag, attrs):
        self.parts.append(self.get_starttag_text())
        if tag not in ['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']:
            self.stack.append((tag,dict(attrs)))

    def handle_startendtag(self,tag,attrs):self.parts.append(self.get_starttag_text())
    def handle_endtag(self,tag):
        self.parts.append(f'</{tag}>')
        for i in range(len(self.stack)-1,-1,-1):
            if self.stack[i][0]==tag:
                self.stack=self.stack[:i];break
        # Keep large generated chart pages reviewable: a changed asset version
        # must not pull whole SVGs/tables into unchanged diff-context lines.
        if self.multiline and tag in {'p','div','section','dl','table','thead','tbody','tr','h1','h2','h3','h4','svg'} and not any(t in {'pre','code','script','style'} for t,_ in self.stack):
            self.parts.append('\n')
    def handle_data(self,text):
        skip=any(tag in ['svg','script','style','select','option','pre','code'] or set(attrs.get('class','').split())&{'prov','derived','static'} for tag,attrs in self.stack)
        self.parts.append(text if skip else re.sub(r'([−+\-$]?\d[\d,.:%/–−-]*(?:\s?(?:KB|MB|UTC))?)',r'<span class="static">\1</span>',text))
    def handle_entityref(self,name):self.parts.append('&'+name+';')
    def handle_charref(self,name):self.parts.append('&#'+name+';')


def enhance(content):
    # Formatted receipt JSON is for reading, never for fingerprint verification.
    def exact_receipt(match):
        try:
            value = json.loads(unescape(match[2]))
        except (ValueError, TypeError):
            return match[0]
        for row in ROWS:
            path = '/receipts/' + row['id'] + '.json'
            # receipt/2 is shown with readable labels, so match it by ID and copy the sealed file.
            if (isinstance(value, dict) and value.get('receipt_id') == row['id']
                    or value == json.loads((ROOT / path.lstrip('/')).read_text())):
                return f'<pre{match[1]} data-copy-url="{path}">{match[2]}</pre>'
        return match[0]
    content = re.sub(r'<pre([^>]*)>(.*?)</pre>', exact_receipt, content, flags=re.S)
    # A stat can have two definitions (value and explanatory note), but a
    # <small> cannot be a direct child of the definition-list group.
    content = re.sub(r'</dd><small>(.*?)</small>',r'</dd><dd class="stat-note"><small>\1</small></dd>',content,flags=re.S)
    content = re.sub(r'<pre(?![^>]*\btabindex=)', '<pre tabindex="0"', content)
    # Preserve the original source URL, capture time and fingerprint on imported values.
    content = re.sub(r'<a href="([^"]+)" title="Captured ([^·]+) · SHA-256 ([^"]+)">',lambda m:f'<a class="prov num" href="{m[1]}" data-seen="{m[2].strip()}" data-sha="{m[3]}" data-source="Published source file">',content)
    # Give imported tables mobile card labels without a JS dependency.
    def table_labels(match):
        text=match[0]
        head=re.search(r'<thead\b[^>]*>(.*?)</thead>',text,re.S)
        header_text=head[1] if head else re.search(r'<tr\b[^>]*>.*?</tr>',text,re.S)[0]
        headers=[unescape(re.sub('<[^>]+>','',v)) for v in re.findall(r'<th\b[^>]*>(.*?)</th>',header_text,re.S)]
        def row(match):
            index=0
            def label_cell(cell):
                nonlocal index
                tag,attrs=cell[1],cell[2]
                label=headers[index] if index<len(headers) else ''
                colspan=re.search(r'colspan=["\'](\d+)["\']',attrs)
                index+=int(colspan[1]) if colspan else 1
                if tag=='td' and 'data-label=' not in attrs:
                    attrs+=' data-label="'+escape(label,quote=True)+'"'
                return '<'+tag+attrs+'>'
            return re.sub(r'<(td|th)\b([^>]*)>',label_cell,match[0])
        return re.sub(r'<tr\b[^>]*>.*?</tr>',row,text,flags=re.S)
    content=re.sub(r'<table\b[^>]*>.*?</table>',table_labels,content,flags=re.S)
    parser=AnnotateNumbers(multiline=len(content)>40000);parser.feed(content)
    return ''.join(parser.parts)


def build_search(write=True):
    search = 'const searchPrefix = ' + json.dumps(PREFIX) + ';\n'
    coverage = {'/components/company/' + slug + '/': {'name': name, 'measure': 'monthly enrollment' if group == 'cms' else 'New Jersey gaming revenue'}
                for group, _, entries in tracked_groups() for _, name, slug, _ in entries}
    # TSMC is the Taiwan supplier with an SEC listing in the published search index.
    # Its observations exist in the downloads, but it has no dedicated tracker page.
    if SERIES.get('tw:2330'):
        for ticker, _, cik, _ in SEARCH_INDEX:
            if ticker == 'TSM':
                coverage['sec:' + cik] = {'name': DATA['companies']['tw']['2330'][0], 'supplier': True}
    search += 'const operatingCoverage = ' + json.dumps(coverage, ensure_ascii=False) + ';\n'
    sector_index = ROOT/'search/sector/index.json'
    sectors = json.loads(sector_index.read_text())['companies'] if sector_index.is_file() else {}
    search += 'const sectorCoverage = ' + json.dumps({cik: row['feed'] for cik, row in sectors.items()}) + ';\n'
    search += (HERE/'site/search.js').read_text()
    if write:
        (HERE/'search.js').write_text(search)
    return search


def render_pages(*, sector_sources=''):
    """Render fresh published data without writing either production or preview."""
    january_content = january_status()
    for route in ROUTES:
        prose=route in ['components/methodology','case/humana-q4-2026','verify']
        if route in ('', 'search'):title,content='Company search',landing()
        elif route in ['scoreboard', 'components']:title,content='Timestamped calls · Scoreboard',home()
        elif route=='track-record':title,content='Track record',track_record()
        elif route=='companies':title,content='Companies',companies()
        elif route=='evidence':title,content='Source data vs reported results',evidence_views.research_page(AUDIT,SERIES,DATA['companies']['cms'])
        elif route.startswith('history/'):title,content='Full CMS source history',history(route)
        elif route=='events/january-2027':title,content='January CMS release status',january_content
        elif route.startswith('components/company/'):title,content=route.split('/')[-1].upper(),company(route)
        elif route.startswith('components/receipts/'):title,content=receipt(route)
        elif route=='components/data':title,content='Data',data_page(sector_sources)
        elif route=='verify':title,content='Verify a receipt',verify()
        else:
            source_route=LEGACY_SOURCE_ROUTES.get(route,route)
            title=unescape(re.search(r'<title>(.*?)</title>',source_html(source_route),re.S)[1]).split(' · ')[0].replace('KPI signals', 'Quartermark')
            content=imported(route)
        yield route, shell(route,title,enhance(content),prose)


def build():
    # Fail closed before search assets or any preview route can be written.
    january_status()
    # Generate before HTML so its URL describes this build, not the previous one.
    build_search()
    for route, html in render_pages():
        output=HERE/route/'index.html';output.parent.mkdir(parents=True,exist_ok=True)
        output.write_text(html)
    print(f'Built {len(ROUTES)} pages; all writes confined to preview/e/.')


if __name__=='__main__':build()
