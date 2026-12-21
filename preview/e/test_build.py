"""Evidence, preview-scope and design checks; no network or collectors."""
import hashlib
from copy import deepcopy
from contextlib import contextmanager
import shutil
import subprocess
from tempfile import TemporaryDirectory
from html import unescape
from html.parser import HTMLParser
import importlib.util
from pathlib import Path
import re
import unittest
from urllib.parse import parse_qs, urlsplit, unquote
from unittest.mock import patch
from types import SimpleNamespace

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
spec=importlib.util.spec_from_file_location('preview_e_build',HERE/'build.py')
build=importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


@contextmanager
def isolated_build():
    """Exercise writes without updating the deliberately frozen live preview."""
    with TemporaryDirectory() as temporary:
        root=Path(temporary)
        for folder in ('components','receipts','pipeline/site/legacy','preview/e'):
            destination=root/folder
            destination.parent.mkdir(parents=True,exist_ok=True)
            shutil.copytree(ROOT/folder,destination)
        with patch.object(build,'ROOT',root), patch.object(build,'HERE',root/'preview/e'):
            yield root,root/'preview/e'


class PreviewEvidence(unittest.TestCase):
    @staticmethod
    def source_change_row(category,amount):
        present={'source_parent':'CVS Health Corporation','source_members':amount,'mapped_insurer':'CVS','counted_in_aggregate':True}
        absent={'source_parent':None,'source_members':None,'mapped_insurer':None,'counted_in_aggregate':False}
        appeared=category=='new_contract'
        before,after=(0,amount) if appeared else (amount,0)
        return {'previous':absent if appeared else present,'current':present if appeared else absent,
                'parent_label_changed':True,'mapped_boundary_change':True,
                'contributions':{'CVS':{'category':category,'previous_counted_members':before,
                                      'current_counted_members':after,'contribution':after-before}}}

    def test_source_appearances_and_disappearances_take_priority_over_mapping_flags(self):
        for category,heading in [('new_contract','Source appearances'),('ended_contract','Source disappearances')]:
            with self.subTest(category=category):
                evidence=SimpleNamespace(ledger=deepcopy(build.AUDIT.ledger))
                row=self.source_change_row(category,10984)
                evidence.ledger['contracts']['H5580']=row
                summary=evidence.ledger['insurers']['CVS']
                contribution=row['contributions']['CVS']
                ranked=next(r for r in summary['top_10_absolute_contributions'] if r['contract_id']=='H5580')
                ranked.update(contribution)
                summary['categories']['boundary_entrant']={'contract_count':0,'contribution':0}
                summary['categories'][category]={'contract_count':1,'contribution':contribution['contribution']}
                summary['change']=sum(c['contribution'] for c in summary['categories'].values())
                panel=build.evidence_views.contract_panel(evidence,'CVS')
                table=re.search('<h3>'+heading+r'</h3><table.*?</table>',panel,re.S)
                self.assertIsNotNone(table)
                self.assertIn('H5580',table[0])
                self.assertNotIn('<h3>Parent mapping or label changes</h3>',panel)
                self.assertIn('not proof of a legal launch or termination',panel)

    def test_all_source_change_ids_remain_visible_outside_the_ranked_ten(self):
        evidence=SimpleNamespace(ledger=deepcopy(build.AUDIT.ledger))
        summary=evidence.ledger['insurers']['CVS']
        for contract,category,amount in [('TEST-NEW','new_contract',17),('TEST-END','ended_contract',13)]:
            row=self.source_change_row(category,amount)
            evidence.ledger['contracts'][contract]=row
            contribution=row['contributions']['CVS']['contribution']
            summary['categories'][category]={'contract_count':1,'contribution':contribution}
            summary['change']+=contribution
            summary['net_contribution_outside_top_10']+=contribution
        panel=build.evidence_views.contract_panel(evidence,'CVS')
        lists,ranked=panel.split('<details><summary>Inspect ranked contract contributions</summary>')
        text=unescape(re.sub('<[^>]*>','',lists))
        for contract,value in [('TEST-NEW','+17'),('TEST-END','−13')]:
            self.assertIn(contract+': '+value,text)
            self.assertNotIn(contract,ranked)
        self.assertIn('Includes contracts outside the ranked ten',lists)

    def test_contract_takeaway_reconciles_before_the_ranked_tables(self):
        panel=build.evidence_views.contract_panel(build.AUDIT,'CVS')
        leading=panel.split('<details>')[0]
        for value in ('−5,705','+10,984','−2,724','not growth from zero'):
            self.assertIn(value,leading)
        self.assertIn('Mercy Care → CVS Health Corporation',panel)
        self.assertIn('Not mapped to CVS',panel)
        self.assertIn('>10,965</a>',panel)
        text=unescape(re.sub('<[^>]*>','',leading))
        self.assertLess(text.index('−5,705'),text.index('+19'))
        self.assertLess(text.index('+19'),text.index('+10,984'))
        self.assertIn('entries: +10,984; exits: +0',text)
        leading=build.evidence_views.contract_panel(build.AUDIT,'ELV').split('<details>')[0]
        for value in ('+1,171','−1,738','−567'):
            self.assertIn(value,leading)

    def test_unsupported_legacy_diagnostic_does_not_leak_into_research(self):
        for route in build.ROUTES:
            page=(HERE/route/'index.html').read_text()
            self.assertNotIn('No gain over the seasonal naive baseline',page,route)
        for route in ('components/methodology','case/humana-q4-2026'):
            page=(HERE/route/'index.html').read_text()
            section=re.search(r'<section id="quarterly-backtest">.*?</section>',page,re.S)[0]
            self.assertNotIn('<table',section)
            self.assertIn('/evidence/#lag-sensitivity',section)
            self.assertIn('No eligible point-in-time forecast record',section)
        self.assertIn('Three continuing contracts',(HERE/'components/company/elv/index.html').read_text())
        self.assertNotIn('Three continuing contracts',(HERE/'components/company/cnc/index.html').read_text())

    def test_record_and_scoreboard_share_the_actual_public_call_status(self):
        for name in ('scoreboard','track-record'):
            page=(HERE/name/'index.html').read_text()
            text=unescape(re.sub('<[^>]*>','',page))
            self.assertIn('2 timestamped calls, 0 resolved, no ranges issued.',text)
            self.assertNotIn('No forecasts, probabilities or ranges have been released',text)
            for row in build.ROWS:
                self.assertIn('/components/receipts/'+row['id']+'/',page)
        record=build.track_record()
        self.assertIn('Forecast',record)
        self.assertIn('Nowcast',record)
        self.assertIn('hypothetical historical estimates, not resolved timestamped calls',record)
        resolved=dict(build.ROWS[0],status='Resolved')
        with patch.object(build,'ROWS',[resolved]):
            for render in (build.home,build.track_record):
                text=unescape(re.sub('<[^>]*>','',render()))
                self.assertIn('1 timestamped call, 1 resolved, no ranges issued.',text)

    def test_eps_archive_keeps_its_own_scoped_record_and_diagnostics(self):
        archive=(HERE/'archive/index.html').read_text()
        self.assertIn('href="/preview/e/archive/track-record/" class="ledger-link"',archive)
        record=(HERE/'archive/track-record/index.html').read_text()
        text=unescape(re.sub('<[^>]*>','',record))
        self.assertIn('Earlier EPS record',text)
        self.assertIn('No EPS forecasts, probabilities or ranges were released in that pilot',text)
        self.assertIn('coverage and diagnostics',text)
        self.assertIn('href="/preview/e/archive/#covered-companies">Explore companies',record)
        self.assertIn('class="archive-record-stats"',record)
        self.assertIn('The earlier pilot required Quant sign-off',text)
        self.assertNotIn('The live record starts',text)
        self.assertNotIn('2026-12-draftkings-nj',record)
        self.assertIn('href="/preview/e/scoreboard/"',record)
        self.assertIn('/archive/track-record/',build.track_record())

    def test_january_status_is_pending_and_rejects_unreviewed_new_year_data(self):
        page=(HERE/'events/january-2027/index.html').read_text()
        self.assertIn('No January observation is published here',page)
        self.assertIn('not yet published here',page)
        self.assertIn('Bookmark this page; no release alert is active',page)
        self.assertIn('/events/aep-2026/',page)
        self.assertIn('historical fixture',page)
        self.assertIn('no fixture values or feed items are published here',page)
        self.assertIn('A January release feed is not published',page)
        self.assertNotIn('application/atom+xml',page)
        self.assertIn('/events/january-2027/',(HERE/'index.html').read_text())
        with patch.dict(build.SERIES,{'cms:TEST':[{'period':'2027-01'}]}), patch.object(Path,'write_text') as writes:
            with self.assertRaisesRegex(ValueError,'reviewed update'):
                build.build()
            writes.assert_not_called()

    def test_dkng_reconstruction_combines_lines_before_applying_growth(self):
        payload=build.json.loads((build.ROOT/'receipts/2026-12-draftkings-nj.json').read_text())
        model=build.dkng_reconstruction(payload)
        self.assertEqual(model['factor'],build.Fraction(93325720,89645281))
        self.assertEqual(model['quarter'],293065742)
        self.assertEqual([row['status'] for row in model['months']],
                         ['Observed input','Reconstructed projection','Reconstructed projection'])
        self.assertEqual(model['months'][1]['value'],97606149*model['factor'])
        self.assertEqual(model['months'][2]['value'],94256827*model['factor'])
        separate=0
        for series in ('iGaming','Sportsbook'):
            x={period:model['inputs'][period,series]['value'] for period in ('2026-10','2025-10','2025-11','2025-12')}
            separate+=x['2026-10']+(x['2025-11']+x['2025-12'])*build.Fraction(x['2026-10'],x['2025-10'])
        self.assertEqual(round(separate),292593483)
        with self.assertRaisesRegex(ValueError,'eight sealed'):
            build.dkng_reconstruction(dict(payload,inputs=payload['inputs'][:-1]))
        with self.assertRaisesRegex(ValueError,'eight sealed'):
            build.dkng_reconstruction(dict(payload,inputs=payload['inputs']+[payload['inputs'][0]]))
        with self.assertRaisesRegex(ValueError,'does not reproduce'):
            build.dkng_reconstruction(dict(payload,value=payload['value']+1))
        future=dict(payload,target_period='2027-03',inputs=[])
        fallback=build.receipt_reconstruction('2027-03-draftkings-nj',future)
        self.assertIn('No reconstruction is provided here',fallback)
        self.assertNotIn('October multiplier',fallback)
        page=(HERE/'components/receipts/2026-12-draftkings-nj/index.html').read_text()
        text=unescape(re.sub('<[^>]*>','',page))
        self.assertIn('Reconstruction from sealed inputs',text)
        self.assertIn('$101,613,426.05',text)
        self.assertIn('$98,126,595.70',text)
        self.assertIn('not additional timestamped calls',text)
        for amount in ('$62,903,283','$30,422,437','$59,124,867','$30,520,414',
                       '$97,606,149','$94,256,827','$293,065,742'):
            self.assertIn(amount,text)

    def test_point_errors_do_not_become_interval_coverage_samples(self):
        original=build.json.loads((build.ROOT/'receipts/2026-12-draftkings-nj.json').read_text())
        row=dict(build.ROWS[0],status='Resolved',actual={'value':293065740,'unit':'USD',
                 'released_at_utc':'2027-01-20T13:00:00Z','release_time_verified':True})
        payloads={row['id']:original}
        self.assertEqual(build.evaluation_counts([row]*10,payloads),{'point_errors':10,'preissued_intervals':0})
        rendered=build.receipt_table([row],'Synthetic unit check')
        table=unescape(re.sub('<[^>]*>','',rendered))
        self.assertIn('293,065,740 USD',unescape(rendered))
        self.assertIn('293,065,742 − 293,065,740 = +2 USD',unescape(rendered))
        self.assertEqual(build.point_result(row,original),(build.Decimal('293065740'),build.Decimal('2')))
        self.assertIn('+$2',table)
        posthoc=dict(row,interval={'level':'0.80','low':'280000000','high':'310000000'})
        self.assertEqual(build.evaluation_counts([posthoc],payloads)['preissued_intervals'],0)
        issued={'schema_version':'receipt/2','issued_utc':'2026-12-13T21:16:22Z',
                'estimate':{'point':'293065742','unit':'USD',
                            'interval':{'level':'0.80','low':'280000000','high':'310000000'}}}
        self.assertEqual(build.evaluation_counts([row],{row['id']:issued}),{'point_errors':1,'preissued_intervals':1})
        late=dict(row,timestamped_utc='2027-01-21T00:00:00Z')
        self.assertEqual(build.evaluation_counts([late],{row['id']:issued})['preissued_intervals'],0)
        unknown_clock=dict(row,actual=dict(row['actual'],release_time_verified=False))
        self.assertEqual(build.evaluation_counts([unknown_clock],{row['id']:issued})['preissued_intervals'],0)
        bad_unit=dict(row,actual=dict(row['actual'],unit='members'))
        self.assertEqual(build.evaluation_counts([bad_unit],payloads)['point_errors'],0)
        for route in ('scoreboard','track-record'):
            page=(HERE/route/'index.html').read_text()
            text=unescape(re.sub('<[^>]*>','',page))
            self.assertIn('Resolved point errors: 0',text)
            self.assertIn('Resolved calls with pre-issued 80% intervals: 0',text)
            self.assertNotIn('10 resolved forecasts',text)

    def test_issued_ranges_come_from_original_payloads_not_annotations(self):
        real=next(row for row in build.ROWS if row['company']=='DraftKings')
        row=deepcopy(real)
        row['id']='qa-synthetic-interval'
        row['status']='Pending'
        payload={'schema_version':'receipt/2','estimate':{'point':str(row['estimate']['value']),'unit':'USD',
                 'interval':{'level':'0.80','low':'280000000.25','high':'310000000.75'}}}
        originals={row['id']:payload}
        status=re.sub('<[^>]+>','',build.public_call_status([row],originals))
        self.assertEqual(status,'1 timestamped call, 0 resolved, 1 range issued.')
        table=build.receipt_table([row],'Private synthetic interval fixture',originals)
        self.assertIn('$280,000,000.25–$310,000,000.75',unescape(re.sub('<[^>]+>','',table)))
        self.assertNotIn('Not issued',table)
        legacy=build.json.loads((build.ROOT/'receipts'/f"{real['id']}.json").read_text())
        row['interval']=payload['estimate']['interval']  # A later annotation is not an issued range.
        originals[row['id']]=legacy
        self.assertIn('no ranges issued',build.public_call_status([row],originals))
        self.assertIn('Not issued',build.receipt_table([row],'Private annotation fixture',originals))
        payload['estimate']['interval']['low']='NaN'
        with self.assertRaisesRegex(ValueError,'ordered, finite'):
            build.sealed_interval(payload)

    def test_new_format_details_fail_closed_until_the_full_renderer_is_ready(self):
        with patch.object(build.json,'loads',return_value={'schema_version':'receipt/2'}) as loads:
            with self.assertRaisesRegex(ValueError,'receipt/2 detail publication is gated'):
                build.receipt('components/receipts/2026-12-draftkings-nj')
            loads.assert_called_once()

    def test_retrospective_mae_uses_absolute_member_errors_not_signed_average(self):
        sample=[{'actual_members':100,'forecast_errors':{'cms_level':{'estimate_members':110}}},
                {'actual_members':100,'forecast_errors':{'cms_level':{'estimate_members':80}}}]
        self.assertEqual(build.evidence_views.sample_mae(sample,'cms_level'),15)
        self.assertIsNone(build.evidence_views.sample_mae([],'cms_level'))
        self.assertIn('not available',build.evidence_views.mae_summary('HUM',[],('cms_level',)))
        page=unescape(re.sub('<[^>]*>','',build.evidence_views.research_page(build.AUDIT,build.SERIES,build.DATA['companies']['cms'])))
        for value in ('83,955.1','151,222.2','82,860.2','119,500.0','9,457.0','6,075.0','14,741.8','40,800.0'):
            self.assertIn(value,page)
        self.assertIn('lower than the last-issuer-result benchmark over these 6 quarters, but higher than that benchmark over the separate 4-quarter three-method sample',page)

    def test_two_method_sample_is_separate_and_does_not_impute_seasonal_inputs(self):
        for ticker,three_count,two_count in [('CVS',9,12),('HUM',4,6)]:
            three=build.AUDIT.common_sample(ticker)
            two=build.AUDIT.common_sample(ticker,methods=('cms_level','random_walk'))
            self.assertEqual(len(three),three_count)
            self.assertEqual(len(two),two_count)
            self.assertTrue({r['quarter'] for r in three}<={r['quarter'] for r in two})
            extra=[r for r in two if r['quarter'] not in {item['quarter'] for item in three}]
            self.assertEqual(len(extra),two_count-three_count)
            self.assertTrue(all(r['forecast_errors']['seasonal_naive'] is None for r in extra))
            self.assertTrue(all(r['sensitivity_status']=='eligible_by_dates_not_point_in_time' for r in two))
        page=unescape(re.sub('<[^>]*>','',(HERE/'evidence/index.html').read_text()))
        self.assertIn('12 two-method quarters',page)
        self.assertIn('6 two-method quarters',page)
        self.assertIn('9 matched quarters',page)
        self.assertIn('4 matched quarters',page)
        self.assertIn('separate from the three-method sample',page)

    def test_lower_error_frequency_uses_paired_absolute_errors_and_separate_ties(self):
        def row(cms,rw):
            return {'actual_members':100,'forecast_errors':{'cms_level':{'estimate_members':cms},'random_walk':{'estimate_members':rw}}}
        counts=build.evidence_views.paired_error_counts
        self.assertEqual(counts([row(110,120),row(80,110),row(110,90)],'cms_level','random_walk'),(1,1))
        self.assertEqual(counts([],'cms_level','random_walk'),(0,0))
        for ticker,methods,n,lower in [('CVS',('cms_level','random_walk'),12,5),('CVS',('cms_level','random_walk','seasonal_naive'),9,5),('HUM',('cms_level','random_walk'),6,4),('HUM',('cms_level','random_walk','seasonal_naive'),4,2)]:
            sample=build.AUDIT.common_sample(ticker,methods=methods)
            self.assertEqual((len(sample),*counts(sample,'cms_level','random_walk')),(n,lower,0))
            summary=unescape(re.sub('<[^>]*>','',build.evidence_views.mae_summary(ticker,sample,methods)))
            self.assertIn(f'in {lower} of {n} quarters; 0 ties',summary)
            self.assertIn('retrospective',summary)

    def test_ratio_charts_are_scoped_dots_with_a_reference_not_accuracy(self):
        research=build.evidence_views.research_page(build.AUDIT,build.SERIES,build.DATA['companies']['cms'])
        self.assertEqual(5,research.count('class="ratio-reference"'))
        self.assertIn('1.00×',research)
        self.assertLess(research.index('Jump to retrospective comparison'),research.index('Latest original-filing comparison'))
        for ticker in ('ALHC','CVS','ELV','HUM','UNH'):
            chart=build.evidence_views.ratio_chart(build.AUDIT,ticker,build.SERIES)
            self.assertEqual(len([r for r in build.AUDIT.issuer_rows(ticker) if r['value'] is not None]),chart.count('<circle'))
            self.assertNotIn('<polyline',chart)
            self.assertIn('forecast accuracy',chart)
            self.assertIn('/components/company/'+ticker.lower()+'/#issuer-quarter-table',chart)
            self.assertIn('id="issuer-quarter-table"',build.evidence_views.comparison(build.AUDIT,ticker,build.SERIES))
        self.assertIn('HMO/PPO',build.evidence_views.ratio_chart(build.AUDIT,'ALHC',build.SERIES))
        self.assertIn('unreconciled',build.evidence_views.ratio_chart(build.AUDIT,'UNH',build.SERIES))
        cnc=build.evidence_views.ratio_chart(build.AUDIT,'CNC',build.SERIES)
        self.assertIn('No ratio series',cnc)
        self.assertNotIn('<svg',cnc)
        self.assertIn('/components/company/cnc/#issuer-comparison',cnc)
        self.assertNotIn('Median',cnc)

    def test_ratio_medians_show_all_paired_quarters_and_keep_scope_next_to_statistics(self):
        expected={'ALHC':('0.9922','Q4 2025–Q3 2026',4),
                  'CVS':('0.9787','Q1 2023–Q3 2026',15),
                  'ELV':('0.9966','Q1 2023–Q3 2026',15),
                  'HUM':('1.0003','Q1 2023–Q3 2026',15),
                  'UNH':('1.2156','Q1 2023–Q3 2026',15)}
        for ticker,(median,period,count) in expected.items():
            chart=build.evidence_views.ratio_chart(build.AUDIT,ticker,build.SERIES)
            caption=re.search('<figcaption>(.*?)</figcaption>',chart)[1]
            text=unescape(re.sub('<[^>]*>','',caption))
            self.assertIn(f'Median {median}× · {period} · {count} paired quarters',text)
            if ticker=='UNH':self.assertIn('UNH perimeter unreconciled',text)
            if ticker=='ALHC':self.assertIn('HMO/PPO and CMS MA scopes differ',text)
        funnel=build.evidence_views.screening_funnel(build.AUDIT,build.DATA['companies']['cms'])
        for counts in ('15 → 13 → 9','15 → 6 → 4','15 → 1 → 0','15 → 0 → 0'):
            self.assertIn(counts,funnel)
        self.assertIn('without the same-quarter-last-year baseline',funnel)
        self.assertIn('broader Medicare is not substituted',funnel)

    @unittest.skipUnless(shutil.which('node'),'Node.js is needed for the UI behavior test')
    def test_quarter_links_reveal_closed_details_without_native_browser_help(self):
        script=r'''
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(process.argv[1], 'utf8');
function page(hash, hasTable = true) {
  const events = {}, clicks = {}, disclosure = {open: false};
  let scrolls = 0;
  const control = {addEventListener() {}, querySelector() {return control;}};
  const table = {closest() {return disclosure;}, scrollIntoView() {scrolls++;}};
  const location = {hash, href: 'https://example.invalid/preview/e/components/company/hum/' + hash};
  const link = {href: 'https://example.invalid/preview/e/components/company/hum/#issuer-quarter-table',
    addEventListener(name, callback) {clicks[name] = callback;}};
  const document = {
    querySelector(selector) {return ['.menu', '#navigation', '.provenance-dialog'].includes(selector) ? control : null;},
    querySelectorAll(selector) {return selector === 'a[href$="#issuer-quarter-table"]' ? [link] : [];},
    getElementById(id) {return hasTable && id === 'issuer-quarter-table' ? table : null;}
  };
  const window = {location, matchMedia() {return {matches: false};},
    addEventListener(name, callback) {events[name] = callback;}};
  vm.runInNewContext(source, {document, window});
  return {events, clicks, disclosure, location, get scrolls() {return scrolls;}};
}
const initial = page('#issuer-quarter-table');
assert.equal(initial.disclosure.open, true, 'A direct URL must reveal the closed table');
assert.equal(initial.scrolls, 1);
initial.disclosure.open = false;
initial.clicks.click({button: 0});
assert.equal(initial.disclosure.open, true, 'Reusing the same fragment must reopen the table');
initial.disclosure.open = false;
initial.clicks.click({button: 0, ctrlKey: true});
assert.equal(initial.disclosure.open, false, 'Opening a new tab must not mutate this page');
const later = page('#issuer-comparison');
assert.equal(later.disclosure.open, false, 'Unrelated fragments must leave the table collapsed');
assert.equal(later.scrolls, 0);
later.location.hash = '#issuer-quarter-table';
later.events.hashchange();
assert.equal(later.disclosure.open, true, 'Changing the fragment must reveal the table');
assert.equal(later.scrolls, 1);
assert.equal(page('#issuer-quarter-table', false).scrolls, 0);
'''
        result=subprocess.run(['node','-e',script,str(HERE/'site/static/ui.js')],capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)

    def test_gaming_metrics_have_separate_months_values_and_usd_changes(self):
        # Stable October fixture; the current archive now also has November.
        fixture={key:[p for p in build.SERIES[key] if p['period']<='2026-10']
                 for key in ('igaming:DKNG','sports:DKNG')}
        with patch.dict(build.SERIES,fixture):
            stats=build.gaming_stats('DKNG')
        for value in ('$62,903,283','$30,422,437','−$1,307,521','+$9,111,187'):
            self.assertIn(value,stats)
        self.assertEqual(2,stats.count('Oct 2026'))
        self.assertIn('do not resolve a quarterly call',stats)
        self.assertIn('not MGM consolidated revenue',build.gaming_stats('MGM'))

    def test_data_index_links_directly_to_the_source_audits(self):
        page=build.data_page()
        for name in ('issuer-actuals','cms-contract-drivers','cms-contract-ledger','cms-sensitivity'):
            self.assertIn(f'href="/preview/e/data/{name}.json" download=""',page)
        self.assertIn('not locally archived raw exhibit files',page)
        self.assertIn('Ranked summary',page)
        self.assertIn('All contracts mapped to the six insurers in either month',page)
        self.assertIn('not the national CMS contract file',page)
        landing=build.landing()
        self.assertLess(landing.index('January 2027 readout:'),landing.index('New Jersey online casino gross revenue'))

    def test_alignment_chart_names_the_issuer_population(self):
        page=(HERE/'components/company/alhc/index.html').read_text()
        label='Alignment Health Plan Membership (HMO/PPO)'
        self.assertIn(f'data-issuer-label="{label}"',page)
        self.assertIn(f'<span class="issuer-key">{label}</span>',page)
        self.assertIn(f'<th scope="col">{label}',page)
        self.assertIn('module.dataset.issuerLabel',(HERE/'site/static/ui.js').read_text())

    def test_mobile_comparison_labels_include_row_headings_and_explicit_cells(self):
        page=build.enhance('<table><thead><tr><th>Quarter</th><th>CMS</th><th>Issuer</th></tr></thead><tbody><tr><th scope="row">Q3</th><td data-label="CMS">100</td><td>90</td></tr></tbody></table>')
        self.assertIn('<td data-label="Issuer">',page)
        research=(HERE/'evidence/index.html').read_text()
        row=re.search(r'<tbody><tr>.*?</tr>',research,re.S)[0]
        self.assertIn('data-label="CMS aggregate"',row)
        self.assertIn('data-label="Issuer reported"',row)
        self.assertIn('data-label="CMS minus issuer"',row)

    def test_original_issuer_figures_use_the_same_quarter_and_keep_scope_gaps(self):
        for ticker in build.DATA['companies']['cms']:
            page=(HERE/'components/company'/ticker.lower()/'index.html').read_text()
            row=build.AUDIT.latest(ticker)
            self.assertIn('id="issuer-comparison"',page)
            self.assertIn('id="contract-changes"',page)
            if row['value'] is None:
                self.assertIn('No standalone MA count verified',page)
                self.assertNotIn('class="chart-point issuer-point"',page)
            else:
                self.assertIn(row['actual_filing']['exhibit_sha256'],page)
                self.assertIn('data-accepted="'+row['actual_filing']['sec_accepted_at_utc']+'"',page)
                self.assertIn('class="chart-point issuer-point"',page)
                pair=re.search(r'<tr data-period="'+row['period_end'][:7]+r'">.*?</tr>',page,re.S)[0]
                self.assertIn(f'{row["value"]:,}',pair)
                point=build.AUDIT.cms_point(build.SERIES,ticker,row['period_end'][:7])
                self.assertIn(f'{point["value"]:,}',pair)
        self.assertIn('Unreconciled perimeter gap',(HERE/'components/company/unh/index.html').read_text())
        self.assertIn('Health Plan Membership',(HERE/'components/company/alhc/index.html').read_text())

    def test_full_history_has_every_source_month_without_invented_issuer_values(self):
        for ticker in build.DATA['companies']['cms']:
            page=(HERE/'history'/ticker.lower()/'index.html').read_text()
            periods=re.findall(r'<tr data-period="([^"]+)"',page)
            self.assertEqual([p['period'] for p in build.SERIES['cms:'+ticker]],periods)
            self.assertIn('not point-in-time publication evidence',page)
            for row in build.AUDIT.issuer_rows(ticker):
                if row['value'] is not None:
                    self.assertIn(row['actual_filing']['exhibit_sha256'],page)

    def test_lag_exercise_is_explicitly_retrospective_and_separate_from_receipts(self):
        page=re.sub(r'<[^>]*>','',(HERE/'evidence/index.html').read_text())
        for phrase in ('not point-in-time evidence','9 matched quarters','4 matched quarters',
                       'Every method uses the same','Earliest issuer release times are unverified',
                       'not independently timestamped calls','Existing timestamped calls remain unresolved'):
            self.assertIn(phrase,page)
        self.assertNotIn('3.4%',page)
        self.assertNotIn('0.6%',page)
        for row in build.ROWS:
            self.assertEqual('Pending',row['status'])

    def test_monthly_readout_has_source_periods_units_and_reconciled_changes(self):
        readout=build.enhance(build.monthly_readout())
        self.assertIn('different publication schedules',readout)
        self.assertIn('full reconciliation',readout)
        for ticker in ('ALHC','CNC','CVS','ELV','HUM','UNH'):
            self.assertIn('/components/company/'+ticker.lower()+'/#contract-changes',readout)
            self.assertIn('aria-label="Why '+ticker+' moved"',readout)
        cvs=re.search(r'<tr><th scope="row"><a href="/preview/e/components/company/cvs/">.*?</tr>',readout,re.S)[0]
        context=re.search(r'<small class="driver-context">(.*?)</small>',cvs,re.S)[1]
        self.assertEqual(unescape(re.sub('<[^>]*>','',context)),
                         'Continuing contracts −5,705; Mapping entry H5580 +10,984')
        for ticker,change in [('HUM','−3,910'),('ELV','−567'),('UNH','−13,300'),('CNC','−10,681'),('ALHC','+2,584')]:
            row=re.search(r'<tr><th scope="row"><a href="/preview/e/components/company/'+ticker.lower()+r'/">.*?</tr>',readout,re.S)[0]
            context=re.search(r'<small class="driver-context">(.*?)</small>',row,re.S)[1]
            self.assertEqual(unescape(re.sub('<[^>]*>','',context)),
                             'Continuing contracts '+change+'; No mapping changes')
        self.assertIn('not issuer-reported membership',readout)
        self.assertIn('Month-on-month · USD',readout)
        self.assertIn('not MGM consolidated revenue',readout)
        for group, _, entries in build.tracked_groups():
            for _, _, slug, points in entries:
                row=re.search(r'<tr><th scope="row"><a href="/preview/e/components/company/'+slug+r'/">.*?</tr>',readout,re.S)[0]
                current, previous=points[-1],points[-2]
                change=int(current['value'])-int(previous['value'])
                expected=('+' if change>=0 else '−')+('$' if group!='cms' else '')+f'{abs(change):,}'
                self.assertIn(expected,row)
                self.assertIn(current['period'],row)
                self.assertIn(previous['period'],row)
                self.assertIn(current['artifact_sha256'],row)

    def test_preview_does_not_claim_timestamped_files_are_immutable(self):
        method=(HERE/'components/methodology/index.html').read_text()
        self.assertNotIn('Payloads cannot be changed.',method)
        self.assertNotIn('directly measures part of a reported KPI',method)
        self.assertIn('Any change would be detectable',method)
        humana=(HERE/'components/receipts/2026-12-humana-ma/index.html').read_text()
        self.assertIn('CMS contract aggregate unchanged',humana)
        self.assertIn('not establish a general forecasting edge',humana)

    def test_asset_versions_match_the_current_build_not_a_stale_search_bundle(self):
        with isolated_build() as (root,here):
            search=here/'search.js'
            expected=build.build_search(write=False).encode()
            search.write_text('// stale generated search bundle\n')
            build.build()
            self.assertEqual(expected,search.read_bytes())
            for page in here.rglob('index.html'):
                assets=re.findall(r'(?:href|src)="([^"]+\.(?:css|js)\?v=[^"]+)"',page.read_text())
                self.assertEqual(4 if page.parent == here/'search' else 3,len(assets),str(page))
                for url in assets:
                    parsed=urlsplit(unescape(url))
                    target=root/parsed.path.lstrip('/')
                    self.assertEqual([hashlib.sha256(target.read_bytes()).hexdigest()[:12]],
                                     parse_qs(parsed.query)['v'],f'{page}: {url}')

    def test_receipt_figures_hashes_and_caveats(self):
        for row in build.ROWS:
            page=(HERE/'components/receipts'/row['id']/'index.html').read_text()
            self.assertIn(row['sha256'],page)
            self.assertIn(build.shown(row['estimate']['value'],row['estimate']['unit']),page)
            self.assertIn('/receipts/'+row['id']+'.json',page)
            self.assertIn('data-copy-url="/receipts/'+row['id']+'.json"',page)
            self.assertIn('only a verified independent proof establishes an external timestamp',page)
            self.assertIn('No interval in the original timestamped payload',page)
        home=(HERE/'scoreboard/index.html').read_text()
        for text in ['Point errors and interval coverage','Not company-reported net revenue.',
                     'Pennsylvania gaming data is excluded','Michigan gaming data is excluded',
                     'CMS and issuer populations may differ','Not investment advice.']:
            self.assertIn(text,home)
        self.assertFalse((HERE/'receipts').exists())

    def test_all_local_page_asset_and_download_links_exist(self):
        for page in HERE.rglob('index.html'):
            for url in re.findall(r'(?:href|src)="([^"]+)"',page.read_text()):
                parsed=urlsplit(unescape(url))
                if parsed.scheme or parsed.netloc or not parsed.path:continue
                target=ROOT/unquote(parsed.path).lstrip('/') if parsed.path.startswith('/') else page.parent/unquote(parsed.path)
                self.assertTrue(target.exists(),f'{page.relative_to(HERE)}: {url}')
            self.assertIn('content="noindex, nofollow"',page.read_text())

    def test_receipt_explains_estimate_scope_and_timing_before_proof(self):
        for row in build.ROWS:
            page=(HERE/'components/receipts'/row['id']/'index.html').read_text()
            summary=re.search(r'<section class="call-summary".*?</section>',page,re.S)[0]
            text=unescape(re.sub(r'<[^>]+>','',summary))
            for phrase in ['Timestamped estimate','Pending','Cannot yet be scored','No actual published.',
                           'Independently timestamped','16 Dec 2026 at 03:27:21 UTC',
                           'No interval in the original timestamped payload','not a reported result']:
                self.assertIn(phrase,text)
            scope='CMS and issuer populations may differ' if row['company']=='Humana' else 'Not company-reported net revenue'
            self.assertIn(scope,text)
            self.assertLess(page.index(summary),page.index('id="verification"'))
            self.assertLess(page.index('id="inputs"'),page.index('id="verification"'))
            self.assertIn('href="#inputs"',page)
            self.assertIn('href="#verification"',summary)
            self.assertIn('Original sealed estimate',page)
            self.assertNotIn('Scored headline · earliest version',page)

    def test_pending_outcome_guidance_is_not_used_for_other_statuses(self):
        for status in ['Resolved', 'Void']:
            row={**build.ROWS[0], 'status':status}
            with patch.object(build,'ROWS',[row]):
                _,page=build.receipt('components/receipts/'+row['id'])
            summary=re.search(r'<section class="call-summary".*?</section>',page,re.S)[0]
            self.assertIn(status,summary)
            self.assertNotIn('Cannot yet be scored',summary)
            self.assertNotIn('No actual published',summary)

    def test_research_path_does_not_assume_a_company(self):
        for route in ['companies','search','scoreboard','verify']:
            nav=build.research_steps(route)
            self.assertIn('href="/preview/e/companies/#tracked-companies" data-company-step',nav)
            self.assertNotIn('/components/company/hum/',nav)
        for slug in ['hum','dkng','unh']:
            self.assertIn(f'href="/preview/e/components/company/{slug}/"',
                          build.research_steps('components/company/'+slug))
        for row in build.ROWS:
            slug='hum' if row['company']=='Humana' else 'dkng'
            self.assertIn(f'href="/preview/e/components/company/{slug}/"',
                          build.research_steps('components/receipts/'+row['id']))
        self.assertNotIn('Start with Humana',build.next_step('companies'))
        directory=(HERE/'companies/index.html').read_text()
        self.assertLess(directory.index('id="tracked-query"'),directory.index('class="coverage-links"'))

    def test_verification_requires_a_separate_release_time_comparison(self):
        page=(HERE/'verify/index.html').read_text()
        self.assertIn('Compare against the actual release time',page)
        self.assertNotIn('Result published later',page)
        self.assertIn('or that it predates the actual release; check the release time separately.',page)

    def test_build_is_deterministic_and_only_writes_inside_preview_e(self):
        def fingerprints(paths):
            return {p:hashlib.sha256(p.read_bytes()).hexdigest() for p in paths if p.is_file()}
        inputs=list((ROOT/'receipts').rglob('*'))
        inputs += [ROOT/('' if r=='archive' else r)/'index.html' for r in build.ROUTES if r not in ['companies','scoreboard']]
        before=fingerprints(inputs)
        outputs=list(HERE.rglob('index.html'))+[HERE/'search.js']
        generated=fingerprints(outputs)
        # The published preview is deliberately dated; production now renders
        # from newer archives. Check rebuilding in an isolated preview copy,
        # not by overwriting the approved public snapshot during a test run.
        with isolated_build() as (_,isolated):
            build.build()
            rebuilt=fingerprints(list(isolated.rglob('index.html'))+[isolated/'search.js'])
            build.build()
            self.assertEqual(rebuilt,fingerprints(list(isolated.rglob('index.html'))+[isolated/'search.js']))
        self.assertEqual(before,fingerprints(inputs))
        self.assertEqual(generated,fingerprints(outputs))

    def test_published_intervals_are_not_invented(self):
        for row in build.ROWS:
            self.assertNotIn('interval',row)
        home=(HERE/'scoreboard/index.html').read_text()
        self.assertNotIn('class="range-bar"',home)
        self.assertIn('Not issued',home)
        self.assertIn('No coverage percentage is reported here.',home)

    def test_chart_views_and_source_links(self):
        for page in (HERE/'components/company').rglob('index.html'):
            text=page.read_text()
            for name in ['Chart','Table','Sources','Download']:
                self.assertIn('>'+name+'</button>',text)
            self.assertIn('role="img"',text)
            self.assertIn('data-sha=',text)
            self.assertIn('data-seen=',text)
            self.assertIn('Source:',text)
            self.assertIn('data-source-url="/components/data.json"',text)
            self.assertNotRegex(text,r'<a\b[^>]*>\s*<title>.*?</title><circle')

    def test_tokens_fonts_and_page_weight(self):
        css=HERE/'site/static'
        for path in css.glob('*.css'):
            if path.name!='tokens.css':
                self.assertNotRegex(path.read_text(),r'#[0-9a-fA-F]{3,8}\b')
        fonts=list((css/'fonts').glob('*.woff*'))
        self.assertEqual({font.name for font in fonts},{'space-grotesk.woff2','noto-sans.woff2'})
        for font in fonts:self.assertLess(font.stat().st_size,60000,font.name)
        shared=sum(p.stat().st_size for p in css.glob('*') if p.is_file())+sum(p.stat().st_size for p in fonts)
        for page in HERE.rglob('index.html'):
            self.assertLess(page.stat().st_size+shared+(HERE/'search.js').stat().st_size,300000,str(page))

    def test_search_and_material_qa_limits_survive(self):
        search=(HERE/'search.js').read_text()
        self.assertIn('"/search/" + path',search)
        self.assertIn('"/preview/e" + href',search)
        self.assertIn('new URLSearchParams(location.search).get("q")',search)
        for slug,copy in [('elv','the treatment of dual-eligible members'),('cnc','includes Medicare Supplement')]:
            self.assertIn(copy,(HERE/'components/company'/slug/'index.html').read_text())

    def test_case_contents_include_all_sections(self):
        page=(HERE/'case/humana-q4-2026/index.html').read_text()
        toc=re.search(r'<nav class="toc".*?</nav>',page,re.S)[0]
        article=re.search(r'<article>(.*?)</article>',page,re.S)[1]
        for key, label in re.findall(r'<h2 id="([^"]+)">(.*?)</h2>',article):
            self.assertIn(f'href="#{key}"',toc)
        for key in ['result','caveats']:
            self.assertIn(f'href="#{key}"',toc)
        self.assertIn('id="quarterly-backtest"',page)

    def test_directory_coverage_matches_available_company_series(self):
        page=build.companies()
        names=re.findall(r'data-company-name="([^"]+)"',page)
        expected=[build.company_search_terms(ticker,name) for _, _, entries in build.tracked_groups() for ticker, name, _, _ in entries]
        self.assertCountEqual([unescape(name) for name in names],expected)
        self.assertIn(f'{len(expected)} companies shown.',unescape(re.sub(r'<[^>]+>', '', page)))
        for group, _, entries in build.tracked_groups():
            self.assertIn(f'href="#tracked-{group}"',page)
            self.assertIn(f'id="tracked-{group}"',page)
            for _, _, slug, _ in entries:
                self.assertIn(f'href="/preview/e/components/company/{slug}/"',page)
        self.assertIn('id="directory-empty"',page)
        betmgm=unescape(re.search(r'data-company-name="([^"]+)"[^>]*><a href="/preview/e/components/company/betmgm/"',page)[1])
        self.assertIn('JV',betmgm)
        # Canonical search stays unchanged; the preview derives coverage labels from its real series.
        search=(HERE/'search.js').read_text()
        for text in ['Explore ', 'monthly enrollment', 'New Jersey gaming revenue',
                     'No operating-data signal is published for this company.', 'Browse tracked companies']:
            self.assertIn(text,search)
        self.assertNotIn('No early data yet.',search)
        self.assertIn('Alignment Healthcare',build.company_search_terms('ALHC','Alignment'))
        self.assertIn('CVS HEALTH',build.company_search_terms('CVS','CVS / Aetna'))
        for ticker,name,spaced in [('UNH','UnitedHealth','United Health'),('DKNG','DraftKings','Draft Kings'),('FLUT','Flutter / FanDuel','Fan Duel')]:
            self.assertIn(spaced,build.company_search_terms(ticker,name))
        self.assertIn('"sec:0001046179": {"name": "TSMC", "supplier": true}',search)
        self.assertIn('monthly supplier revenue observations',search)
        self.assertIn("'/components/data.json'",search)

    def test_landing_and_guided_research_path(self):
        landing=(HERE/'index.html').read_text()
        form=re.search(r'<form class="home-search".*?</form>',landing,re.S)[0]
        self.assertIn('action="/preview/e/search/"',form)
        self.assertIn('method="get"',form)
        self.assertIn('name="q"',form)
        self.assertIn('for="home-company-query"',form)
        self.assertIn('id="home-company-query"',form)
        self.assertIn('type="submit"',form)
        self.assertLess(landing.index(form),landing.index('class="home-watchlist"'))
        self.assertIn('Search SEC-listed companies.',landing)
        self.assertIn('href="/preview/e/search/?q=AAPL"',landing)
        self.assertIn('href="/preview/e/search/?q=MSFT"',landing)
        self.assertIn('<details class="home-watchlist">',landing)
        self.assertNotIn('<details class="home-watchlist" open',landing)
        self.assertIn('Medicare enrollment.',landing)
        self.assertIn('New Jersey gaming.',landing)
        self.assertIn('What changed this month',landing)
        self.assertIn('Receipts timestamped',landing)
        self.assertNotIn('One question, four steps',landing)
        self.assertNotIn('class="receipt-table"',landing)
        self.assertIn('href="/preview/e/companies/"',landing)
        self.assertIn('href="/preview/e/scoreboard/"',landing)
        self.assertIn('href="/preview/e/components/data/"',landing)
        # BetMGM has operating data but no SEC directory entry of its own.
        betmgm=(HERE/'components/company/betmgm/index.html').read_text()
        workflow=re.search(r'<nav class="research-steps".*?</nav>',betmgm,re.S)[0]
        self.assertIn('href="/preview/e/companies/"',workflow)
        self.assertIn('Choose a tracked company',workflow)
        # The actual company/receipt relationship must drive next-step actions.
        for company, receipt in [('hum','2026-12-humana-ma'),('dkng','2026-12-draftkings-nj')]:
            page=(HERE/'components/company'/company/'index.html').read_text()
            next_section=re.search(r'<section class="next-step".*?</section>',page,re.S)[0]
            self.assertIn(f'href="/preview/e/components/receipts/{receipt}/"',next_section)
        for company in ('alhc','cnc','cvs','elv','unh'):
            other=(HERE/'components/company'/company/'index.html').read_text()
            self.assertIn('No timestamped call has been issued for this company',other)
            next_section=re.search(r'<section class="next-step".*?</section>',other,re.S)[0]
            self.assertIn(f'href="/preview/e/components/company/{company}/#issuer-comparison"',next_section)
            research_nav=re.search(r'<nav class="research-steps".*?</nav>',other,re.S)[0]
            label='See why issuer results aren’t comparable' if company=='cnc' else 'Compare with issuer results'
            self.assertIn(label,research_nav)
            self.assertIn(label,next_section)
            self.assertNotIn('Read a timestamped call',research_nav)
        for route, step in [('companies',1),('components/company/hum',2),('scoreboard',3),('components/receipts/2026-12-humana-ma',3),('verify',4)]:
            page=(HERE/route/'index.html').read_text()
            self.assertIn(f'Research path · Step {step} of 4',unescape(re.sub(r'<[^>]+>','',page)))
            self.assertEqual(page.count('aria-current="step"'),1)
            self.assertIn('aria-label="Next step"',page)
        # Existing scoreboard entry points still expose the calls, not the landing.
        self.assertIn('class="receipt-table"',(HERE/'components/index.html').read_text())
        verification=(HERE/'verify/index.html').read_text()
        for receipt in ['2026-12-humana-ma','2026-12-draftkings-nj']:
            self.assertIn(f'href="/preview/e/components/receipts/{receipt}/#verification"',verification)


if __name__=='__main__':unittest.main()
