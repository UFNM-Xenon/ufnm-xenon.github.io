"""Read the App-host original-filing audit; never collect or resolve receipts.

These are retrospective source comparisons, not point-in-time forecast results.
The archived exhibits stay private; only extracted values and provenance ship.
"""
from calendar import monthrange
from collections import Counter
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
        self.ledger = json.loads((directory/'cms-contract-ledger.json').read_text())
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
            date_eligible=(actual['value'] is not None
                           and origin < stamp(actual['actual_filing']['sec_accepted_at_utc'])
                           and origin.date().isoformat() < actual['issuer_stated_release_date'])
            if (row['sensitivity_status']=='eligible_by_dates_not_point_in_time') != date_eligible:
                raise ValueError('Sensitivity classification does not match its stated date screen')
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
        self.validate_ledger()

    def validate_ledger(self):
        """Recompute contributions from published counts and explicit mappings."""
        categories=('stable_mapped','boundary_entrant','boundary_exit',
                    'suppressed_or_unknown','new_contract','ended_contract')
        inputs=lambda rows:[(r['period'],r['url'],r['sha256']) for r in rows]
        if inputs(self.ledger['inputs']) != inputs(self.drivers['inputs']):
            raise ValueError('Ledger source files differ from the contract audit')
        totals={ticker:[] for ticker in self.drivers['insurers']}
        normalize=lambda value:re.sub(r'[^a-z0-9]','',(value or '').lower())
        mapping=self.ledger['mapping']
        for contract,row in self.ledger['contracts'].items():
            for side in ('previous','current'):
                observation=row[side]
                raw=observation['source_enrollment_text']
                status={None:'absent','':'blank','*':'suppressed'}.get(raw,'published')
                members=int(raw.replace(',','')) if status=='published' else None
                present=raw is not None
                tracked=normalize(observation['source_organization_type']) in mapping['normalized_tracked_ma_org_types'] if present else None
                alias=mapping['normalized_parent_aliases'].get(normalize(observation['source_parent'])) if present else None
                mapped=alias if tracked else None
                counted=mapped is not None and members is not None and members>mapping['minimum_published_count_exclusive']
                expected=(present,status,members,tracked,alias,mapped,counted,members if counted else 0)
                observed=tuple(observation[k] for k in ('present_in_source','source_count_status','source_members','tracked_ma_type','parent_alias_ticker','mapped_insurer','counted_in_aggregate','counted_members'))
                if observed!=expected:
                    raise ValueError('Ledger published counts or mapping do not reconcile')
            before,after=row['previous'],row['current']
            tickers={before['mapped_insurer'],after['mapped_insurer']}-{None}
            if set(row['contributions'])!=tickers:
                raise ValueError('Ledger omits a mapped-insurer contribution')
            if row['mapped_boundary_change']!=(before['mapped_insurer']!=after['mapped_insurer']):
                raise ValueError('Ledger boundary flag is inconsistent')
            parent_changed=before['source_parent']!=after['source_parent'] if before['present_in_source'] and after['present_in_source'] else None
            if row['parent_label_changed']!=parent_changed:
                raise ValueError('Ledger parent-label flag is inconsistent')
            for ticker in tickers:
                start=before['counted_members'] if before['mapped_insurer']==ticker else 0
                end=after['counted_members'] if after['mapped_insurer']==ticker else 0
                category=('new_contract' if not before['present_in_source'] else
                          'ended_contract' if not after['present_in_source'] else
                          'boundary_entrant' if before['mapped_insurer']!=ticker else
                          'boundary_exit' if after['mapped_insurer']!=ticker else
                          'suppressed_or_unknown' if before['source_members'] is None or after['source_members'] is None else 'stable_mapped')
                expected={'category':category,'previous_counted_members':start,
                          'current_counted_members':end,'contribution':end-start}
                if row['contributions'][ticker]!=expected:
                    raise ValueError('Ledger contract contribution does not reconcile')
                totals[ticker].append({'contract_id':contract,**expected})
        coverage=self.ledger['coverage']
        if len(self.ledger['contracts'])!=coverage['contracts_exported'] or coverage['contracts_exported']!=coverage['contracts_with_insurer_contributions']:
            raise ValueError('Ledger export is incomplete')
        for ticker,rows in totals.items():
            summary=self.ledger['insurers'][ticker]
            driver=self.drivers['insurers'][ticker]
            for category in categories:
                subset=[r for r in rows if r['category']==category]
                expected={'contract_count':len(subset),**{k:sum(r[k] for r in subset) for k in ('previous_counted_members','current_counted_members','contribution')}}
                if summary['categories'][category]!=expected:
                    raise ValueError('Ledger category totals do not reconcile')
            for field in ('previous_members','current_members','change'):
                key={'previous_members':'previous_counted_members','current_members':'current_counted_members','change':'contribution'}[field]
                if summary[field]!=sum(row[key] for row in rows) or summary[field]!=driver[field]:
                    raise ValueError('Ledger aggregate does not reconcile')
            top=sorted((r for r in rows if r['contribution']),key=lambda r:(-abs(r['contribution']),r['contract_id']))[:10]
            if top!=summary['top_10_absolute_contributions'] or [(r['contract_id'],r['contribution']) for r in top]!=[(r['contract_id'],r['change']) for r in driver['top_10_absolute_changes']]:
                raise ValueError('Ledger top contracts differ from the existing audit')
            if summary['net_contribution_outside_top_10']!=summary['change']-sum(r['contribution'] for r in top) or summary['reconciliation_residual']!=0:
                raise ValueError('Ledger residual does not reconcile')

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

    def common_sample(self,ticker=None,methods=('cms_level','random_walk','seasonal_naive')):
        if not methods or not set(methods)<={'cms_level','random_walk','seasonal_naive'}:
            raise ValueError('A comparison sample needs known, nonempty methods')
        return [row for row in self.sensitivity
                if (ticker is None or row['ticker']==ticker)
                and row['sensitivity_status']=='eligible_by_dates_not_point_in_time'
                and all((row.get('forecast_errors') or {}).get(key) is not None
                        for key in methods)]

    def screening_summary(self,ticker):
        """Count each exclusion once, at its first failing stage."""
        rows=[row for row in self.sensitivity if row['ticker']==ticker]
        actuals=self.issuer_rows(ticker)
        index={row['quarter']:row for row in actuals}
        matched={row['quarter'] for row in self.common_sample(ticker)}
        eligible=0
        excluded=Counter()
        for row in rows:
            if row['actual_members'] is None:
                excluded['no_actual']+=1
                continue
            origin=stamp(row['assumed_available_at_et'])
            actual=index[row['quarter']]
            if row['sensitivity_status']!='eligible_by_dates_not_point_in_time':
                late_sec=origin>=stamp(actual['actual_filing']['sec_accepted_at_utc'])
                late_release=origin.date().isoformat()>=actual['issuer_stated_release_date']
                excluded['late_both' if late_sec and late_release else 'late_sec' if late_sec else 'late_release']+=1
                continue
            eligible+=1
            if row['quarter'] in matched:
                continue
            prior={item['quarter'] for item in actuals if item['value'] is not None
                   and item['quarter']<row['quarter']
                   and stamp(item['actual_filing']['sec_accepted_at_utc'])<=origin}
            year_ago=str(int(row['quarter'][:4])-1)+row['quarter'][4:]
            reason='missing_both' if not prior else 'missing_seasonal' if year_ago not in prior else 'not_computed'
            excluded[reason]+=1
        if len(rows)!=len(matched)+sum(excluded.values()):
            raise ValueError('Retrospective sample counts do not reconcile')
        return {'screened':len(rows),'date_eligible':eligible,'matched':len(matched),
                'exclusions':dict(excluded)}
