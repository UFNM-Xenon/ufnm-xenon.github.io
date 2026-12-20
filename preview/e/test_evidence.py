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
