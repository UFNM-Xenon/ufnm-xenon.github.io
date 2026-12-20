"""Keep issuer results, source observations and hypothetical baselines distinct."""
from copy import deepcopy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('preview_e_evidence',HERE/'evidence.py')
audit=importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)
SERIES=json.loads((HERE.parents[1]/'components/data.json').read_text())['series']


class OriginalEvidence(unittest.TestCase):
    def test_retrospective_selection_counts_keep_timing_and_baselines_separate(self):
        evidence=audit.Evidence(SERIES)
        expected={'ALHC':(15,1,0),'CNC':(15,0,0),'CVS':(15,13,9),
                  'ELV':(15,0,0),'HUM':(15,6,4),'UNH':(15,0,0)}
        for ticker,counts in expected.items():
            summary=evidence.screening_summary(ticker)
            self.assertEqual(counts,tuple(summary[key] for key in ('screened','date_eligible','matched')))
            self.assertEqual(summary['screened'],summary['matched']+sum(summary['exclusions'].values()))
        self.assertEqual({'missing_both':1,'missing_seasonal':3,'late_both':2},
                         evidence.screening_summary('CVS')['exclusions'])
        self.assertEqual({'late_both':9,'missing_seasonal':2},evidence.screening_summary('HUM')['exclusions'])
        self.assertEqual({'no_actual':15},evidence.screening_summary('CNC')['exclusions'])

    def test_a_wrong_date_eligibility_classification_is_rejected_in_both_directions(self):
        with tempfile.TemporaryDirectory() as directory:
            directory=Path(directory)
            for source in (HERE/'data').glob('*.json'):
                (directory/source.name).write_bytes(source.read_bytes())
            path=directory/'cms-sensitivity.json'
            original=json.loads(path.read_text())
            for quarter,status in [('2023Q1','fails_lag_screen'),
                                   ('2025Q2','eligible_by_dates_not_point_in_time')]:
                data=deepcopy(original)
                row=next(r for r in data['rows'] if r['ticker']=='CVS' and r['quarter']==quarter)
                row['sensitivity_status']=status
                path.write_text(json.dumps(data))
                with self.assertRaisesRegex(ValueError,'classification'):
                    audit.Evidence(SERIES,directory)

    def test_mapping_boundary_keeps_the_published_count_separate(self):
        evidence=audit.Evidence(SERIES)
        row=evidence.ledger['contracts']['H5580']
        self.assertEqual(10965,row['previous']['source_members'])
        self.assertFalse(row['previous']['counted_in_aggregate'])
        self.assertEqual(10984,row['current']['source_members'])
        self.assertEqual('boundary_entrant',row['contributions']['CVS']['category'])
        self.assertEqual(10984,row['contributions']['CVS']['contribution'])
        self.assertEqual(-5705,evidence.ledger['insurers']['CVS']['categories']['stable_mapped']['contribution'])
        self.assertEqual(266,len(evidence.ledger['contracts']))

    def test_ledger_rejects_changed_mappings_categories_and_unreconciled_residuals(self):
        for mutation in ('mapping','category','residual','omitted'):
            with self.subTest(mutation=mutation), tempfile.TemporaryDirectory() as directory:
                directory=Path(directory)
                for source in (HERE/'data').glob('*.json'):
                    (directory/source.name).write_bytes(source.read_bytes())
                path=directory/'cms-contract-ledger.json'
                data=json.loads(path.read_text())
                if mutation=='mapping':
                    data['contracts']['H5580']['previous']['mapped_insurer']='CVS'
                elif mutation=='category':
                    data['insurers']['CVS']['categories']['stable_mapped']['contribution']+=1
                elif mutation=='residual':
                    data['insurers']['ELV']['net_contribution_outside_top_10']+=1
                else:
                    del data['contracts']['H5580']
                path.write_text(json.dumps(data))
                with self.assertRaisesRegex(ValueError,'Ledger'):
                    audit.Evidence(SERIES,directory)

    def test_humana_uses_detailed_actual_exhibit_not_brief_or_guidance(self):
        evidence=audit.Evidence(SERIES)
        row=evidence.latest('HUM')
        self.assertEqual('2026Q3',row['quarter'])
        self.assertEqual(7185200,row['value'])
        self.assertEqual('EX-99.2',row['actual_filing']['exhibit_type'])
        self.assertIsNone(row['earliest_issuer_release_at_utc'])

    def test_centene_broader_medicare_metric_does_not_become_an_ma_actual(self):
        evidence=audit.Evidence(SERIES)
        row=evidence.latest('CNC')
        self.assertIsNone(row['value'])
        self.assertEqual(954400,row['related_reported_metric']['value'])
        self.assertEqual([],evidence.paired('CNC'))
        self.assertEqual([],evidence.common_sample('CNC'))

    def test_common_comparison_requires_every_baseline_on_the_same_quarters(self):
        evidence=audit.Evidence(SERIES)
        self.assertEqual(9,len(evidence.common_sample('CVS')))
        self.assertEqual(4,len(evidence.common_sample('HUM')))
        self.assertEqual([],evidence.common_sample('UNH'))
        for row in evidence.common_sample():
            self.assertTrue(row['before_sec_acceptance'])
            self.assertTrue(row['before_stated_release_day'])
            for error in row['forecast_errors'].values():
                self.assertIsNotNone(error)

    def test_different_cms_vintage_fails_instead_of_showing_an_unreconciled_chart(self):
        series=deepcopy(SERIES)
        next(p for p in series['cms:HUM'] if p['period']=='2026-09')['value']+=1
        with self.assertRaisesRegex(ValueError,'does not match published sources'):
            audit.Evidence(series)

    def test_later_issuer_actual_cannot_leak_into_hypothetical_baseline(self):
        with tempfile.TemporaryDirectory() as directory:
            directory=Path(directory)
            for source in (HERE/'data').glob('*.json'):
                (directory/source.name).write_bytes(source.read_bytes())
            path=directory/'cms-sensitivity.json'
            data=json.loads(path.read_text())
            row=next(row for row in data['rows'] if row['ticker']=='CVS' and row['quarter']=='2026Q3')
            baseline=row['forecast_errors']['random_walk']
            baseline['input_quarter']='2026Q3'
            baseline['estimate_members']=row['actual_members']
            baseline['signed_error_members']=baseline['absolute_error_members']=0
            path.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError,'unavailable issuer observation'):
                audit.Evidence(SERIES,directory)

    def test_lag_origin_is_derived_from_calendar_month_end_and_eastern_dst(self):
        self.assertEqual('2027-01-31T23:59:59.999999-05:00',audit.lag_origin('2026-12-31').isoformat())
        self.assertEqual('2026-10-31T23:59:59.999999-04:00',audit.lag_origin('2026-09-30').isoformat())
        with tempfile.TemporaryDirectory() as directory:
            directory=Path(directory)
            for source in (HERE/'data').glob('*.json'):
                (directory/source.name).write_bytes(source.read_bytes())
            path=directory/'cms-sensitivity.json'
            data=json.loads(path.read_text())
            row=next(r for r in data['rows'] if r['ticker']=='HUM' and r['quarter']=='2026Q3')
            for origin in ['2026-10-01T23:59:59.999999-04:00','2026-10-31T23:59:59.999999-05:00']:
                row['assumed_available_at_et']=origin
                path.write_text(json.dumps(data))
                with self.assertRaisesRegex(ValueError,'following month end'):
                    audit.Evidence(SERIES,directory)


if __name__=='__main__':
    unittest.main()
