"""Read the App-host original-filing audit; never collect or resolve receipts.

These are retrospective source comparisons, not point-in-time forecast results.
The archived exhibits stay private; only extracted values and provenance ship.
"""
from calendar import monthrange
from datetime import datetime
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent


def stamp(value):
    result = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if result.utcoffset() is None:
        raise ValueError('Evidence timestamps must include a timezone')
    return result


def filing_valid(filing):
    url = urlsplit(filing['exhibit_url'])
    if (url.scheme != 'https' or url.hostname != 'www.sec.gov'
            or not url.path.startswith('/Archives/edgar/data/')
            or not re.fullmatch(r'[a-f0-9]{64}', filing['exhibit_sha256'])):
        raise ValueError('Issuer value requires original EDGAR exhibit provenance')
    stamp(filing['sec_accepted_at_utc'])


def lag_origin(period_end):
    """Final instant of the following calendar month in US Eastern time."""
    year,month=map(int,period_end[:7].split('-'))
    year,month=(year+1,1) if month==12 else (year,month+1)
    return datetime(year,month,monthrange(year,month)[1],23,59,59,999999,
                    tzinfo=ZoneInfo('America/New_York'))


class Evidence:
    def __init__(self, series, directory=HERE/'data'):
        self.actuals = json.loads((directory/'issuer-actuals.json').read_text())['rows']
        self.sensitivity = json.loads((directory/'cms-sensitivity.json').read_text())['rows']
        self.drivers = json.loads((directory/'cms-contract-drivers.json').read_text())
        actual_index = {}
        for row in self.actuals:
            key = row['ticker'], row['quarter']
            if key in actual_index or not re.fullmatch(r'\d{4}Q[1-4]', row['quarter']):
                raise ValueError('Duplicate or invalid issuer quarter')
            actual_index[key] = row
            month = int(row['quarter'][-1])*3
            expected = f'{row["quarter"][:4]}-{month:02d}-{monthrange(int(row["quarter"][:4]),month)[1]}'
            if row['period_end'] != expected or row['unit'] != 'members':
                raise ValueError('Issuer period or unit mismatch')
            if row['value'] is not None:
                if type(row['value']) is not int or row['value'] <= 0:
                    raise ValueError('Invalid original issuer membership')
                filing_valid(row['actual_filing'])
            if row.get('related_reported_metric'):
                metric=row['related_reported_metric']
                if type(metric['value']) is not int or metric['value']<=0:
                    raise ValueError('Invalid related issuer metric')
                filing_valid(metric['filing'])
        if len({(r['ticker'],r['quarter']) for r in self.sensitivity}) != len(self.sensitivity):
            raise ValueError('Duplicate sensitivity quarter')
        for row in self.sensitivity:
            actual = actual_index[row['ticker'],row['quarter']]
            cms = self.cms_point(series,row['ticker'],actual['period_end'][:7])
            if (cms['value'],cms['artifact_sha256'],cms['url'],actual['value']) != (
                    row['cms_members'],row['cms_source_sha256'],row['cms_source_url'],row['actual_members']):
                raise ValueError('Historical CMS/issuer evidence does not match published sources')
            origin = stamp(row['assumed_available_at_et'])
            if origin != lag_origin(actual['period_end']):
                raise ValueError('Sensitivity origin must be following month end in America/New_York')
            for method,error in (row.get('forecast_errors') or {}).items():
                if error is None:
                    continue
                if error['signed_error_members'] != error['estimate_members']-actual['value']:
                    raise ValueError('Historical signed difference does not reconcile')
                if error['absolute_error_members'] != abs(error['signed_error_members']):
                    raise ValueError('Historical absolute difference does not reconcile')
                if method == 'cms_level':
                    if error['estimate_members'] != row['cms_members']:
                        raise ValueError('CMS sensitivity must carry the source level unchanged')
                else:
                    prior = actual_index[row['ticker'],error['input_quarter']]
                    if (prior['quarter'] >= row['quarter'] or prior['value'] != error['estimate_members']
                            or stamp(prior['actual_filing']['sec_accepted_at_utc']) > origin):
                        raise ValueError('Baseline uses an unavailable issuer observation')
                    candidates=[item for item in self.actuals if item['ticker']==row['ticker']
                                and item['quarter']<row['quarter'] and item['value'] is not None
                                and stamp(item['actual_filing']['sec_accepted_at_utc'])<=origin]
                    expected=(max(item['quarter'] for item in candidates) if method=='random_walk'
                              else str(int(row['quarter'][:4])-1)+row['quarter'][4:])
                    if prior['quarter']!=expected:
                        raise ValueError('Baseline does not follow its stated quarter rule')
            if row['sensitivity_status'] == 'eligible_by_dates_not_point_in_time':
                accepted = stamp(actual['actual_filing']['sec_accepted_at_utc'])
                release_day = actual['issuer_stated_release_date']
                if not (actual['value'] is not None and origin < accepted and origin.date().isoformat() < release_day):
                    raise ValueError('Sensitivity row fails its stated date screen')
        inputs = self.drivers['inputs']
        for ticker,driver in self.drivers['insurers'].items():
            contracts=driver['top_10_absolute_changes']
            if len(contracts)>10 or len({row['contract_id'] for row in contracts})!=len(contracts):
                raise ValueError('Repeated contract in contribution audit')
            previous,current = [self.cms_point(series,ticker,item['period']) for item in inputs]
            if (previous['value'],current['value'],current['value']-previous['value']) != (
                    driver['previous_members'],driver['current_members'],driver['change']):
                raise ValueError('Contract movement does not reconcile with published CMS totals')
            if [p['artifact_sha256'] for p in (previous,current)] != [item['sha256'] for item in inputs]:
                raise ValueError('Contract source files differ from the published observations')
            for row in driver['top_10_absolute_changes']:
                if row['current_counted_members']-row['previous_counted_members'] != row['change']:
                    raise ValueError('Contract contribution does not reconcile')

    @staticmethod
    def cms_point(series,ticker,period):
        return next(point for point in series['cms:'+ticker] if point['period']==period)

    def issuer_rows(self,ticker):
        return sorted((row for row in self.actuals if row['ticker']==ticker),key=lambda row:row['period_end'])

    def latest(self,ticker):
        rows = [row for row in self.issuer_rows(ticker) if row['value'] is not None or row.get('related_reported_metric')]
        return rows[-1] if rows else None

    def paired(self,ticker):
        return [row for row in self.sensitivity if row['ticker']==ticker and row['actual_members'] is not None]

    def common_sample(self,ticker=None):
        return [row for row in self.sensitivity
                if (ticker is None or row['ticker']==ticker)
                and row['sensitivity_status']=='eligible_by_dates_not_point_in_time'
                and all((row.get('forecast_errors') or {}).get(key) is not None
                        for key in ('cms_level','random_walk','seasonal_naive'))]
