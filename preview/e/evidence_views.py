"""Small, source-linked audit views. No scores for unresolved receipts."""
from html import escape
from decimal import Decimal

PREFIX='/preview/e'
SLUGS={ticker:ticker.lower() for ticker in ('HUM','UNH','CVS','ELV','CNC','ALHC')}
ACTUALS=PREFIX+'/data/issuer-actuals.json'
SENSITIVITY=PREFIX+'/data/cms-sensitivity.json'
DRIVERS=PREFIX+'/data/cms-contract-drivers.json'


def number(value):
    return f'{value:,}'


def signed(value):
    return ('+' if value>=0 else '−')+number(abs(value))


def quarter(value):
    return f'{value[-2:]} {value[:4]}'


def anchor(url,text,**attributes):
    attrs=''.join(f' {key.rstrip("_").replace("_","-")}="{escape(str(value),quote=True)}"' for key,value in attributes.items())
    return f'<a href="{escape(url,quote=True)}"{attrs}>{text}</a>'


def calculation(value,explanation,source=SENSITIVITY):
    return f'<span class="num derived" tabindex="0" data-derived="{escape(explanation,quote=True)}" data-source-url="{source}">{value}</span>'


def ratio(cms,issuer):
    return calculation(f'{Decimal(cms)/Decimal(issuer):.4f}×',f'CMS aggregate {cms:,} divided by issuer result {issuer:,}; rounded to four decimals. Scope may differ. This is not forecast accuracy.')


def issuer_number(row,related=False):
    metric=row['related_reported_metric'] if related else row
    filing=metric['filing'] if related else row['actual_filing']
    label=metric['label'] if related else row['value_label'] if row['ticker']=='ALHC' else 'Medicare Advantage members'
    return anchor(filing['exhibit_url'],number(metric['value']),class_='num prov',
                  data_source='Issuer-reported '+label,data_accepted=filing['sec_accepted_at_utc'],
                  data_dateline=row.get('issuer_stated_release_date') or 'Not recorded',
                  data_period=row['period_end'],data_definition=row['definition'],
                  data_sha=filing['exhibit_sha256']).replace('class-=','class=')


def cms_number(point):
    return anchor(point['url'],number(point['value']),class_='num prov',data_source='CMS contract aggregate',
                  data_seen=point['first_seen_at'],data_sha=point['artifact_sha256']).replace('class-=','class=')


def issuer_stat(evidence,ticker):
    row=evidence.latest(ticker)
    if row is None:
        return '<dt>Issuer result</dt><dd class="stat-note">Not in this audit</dd><small>No issuer value is inferred.</small>'
    if row['value'] is None:
        return f'<dt>Issuer Medicare · {quarter(row["quarter"])}</dt><dd>{issuer_number(row,True)}</dd><small>Broader than MA; no standalone MA count verified.</small>'
    scope='Health Plan Membership · issuer scope' if ticker=='ALHC' else 'Issuer-reported MA members'
    return f'<dt>Issuer result · {quarter(row["quarter"])}</dt><dd>{issuer_number(row)}</dd><small>{scope}; not the latest CMS month.</small>'


def comparison(evidence,ticker,series):
    latest=evidence.latest(ticker)
    if latest is None:
        return ''
    intro='<section id="issuer-comparison"><h2>Source data vs issuer results</h2><p class="small">Compare the same quarter end, not December source data with a September result. Differences describe populations, mapping and measurement; they are not forecast errors.</p>'
    if latest['value'] is None:
        return intro+f'<aside class="caveat"><h3>No standalone MA count verified</h3><p>Centene reported {issuer_number(latest,True)} Medicare members for {quarter(latest["quarter"])}. This includes Medicare Supplement and Applicable Integrated Plans; separately listed PDP is excluded. It is not substituted for an MA actual, and no MA difference is calculated.</p></aside></section>'
    rows=[]
    for row in evidence.issuer_rows(ticker):
        if row['value'] is None:
            continue
        point=evidence.cms_point(series,ticker,row['period_end'][:7])
        change=point['value']-row['value']
        explanation=f'{row["quarter"]}: CMS contract aggregate {point["value"]} minus issuer-reported {row["value"]} = {change} members. Descriptive population difference, not a forecast score.'
        rows.append(f'<tr><th scope="row">{quarter(row["quarter"])}</th><td class="numeric">{cms_number(point)}</td><td class="numeric">{issuer_number(row)}</td><td class="numeric">{calculation(signed(change),explanation)}</td><td class="numeric">{ratio(point["value"],row["value"])}</td></tr>')
    latest_point=evidence.cms_point(series,ticker,latest['period_end'][:7])
    difference=latest_point['value']-latest['value']
    label=latest['value_label'] if ticker=='ALHC' else 'Medicare Advantage members'
    warning='<p class="scope-warning"><b>Unreconciled perimeter gap.</b> The CMS total is much higher than UnitedHealth’s reported MA figure. Its cause is not established; do not treat the series as like-for-like.</p>' if ticker=='UNH' else ''
    filing=latest['actual_filing']
    explanation=f'CMS {latest_point["value"]} minus issuer {latest["value"]}; populations may differ.'
    intro+=f'<dl class="comparison-facts"><div><dt>Same quarter end</dt><dd>{latest["period_end"]}</dd></div><div><dt>CMS contract aggregate</dt><dd>{cms_number(latest_point)}</dd></div><div><dt>Issuer · {label}</dt><dd>{issuer_number(latest)}</dd></div><div><dt>CMS minus issuer · members</dt><dd>{calculation(signed(difference),explanation)}</dd></div><div><dt>CMS / issuer · scope may differ</dt><dd>{ratio(latest_point["value"],latest["value"])}</dd></div></dl>{warning}<p class="small">{escape(latest["definition"])}</p>'
    intro+=f'<details><summary>Original filing and timing</summary><p>{anchor(filing["exhibit_url"],"Original "+filing["exhibit_type"])} · {anchor(filing["filing_index_url"],"8-K filing index")}. SEC accepted: <time>{filing["sec_accepted_at_utc"]}</time>. Exhibit dateline: {latest.get("issuer_stated_release_date") or "not recorded"}. Earliest public release time is not verified; SEC acceptance and exhibit dates are not a first-publication clock.</p><p class="small">Exhibit SHA-256: <code>{filing["exhibit_sha256"]}</code></p></details>'
    intro+=f'<details><summary>All {len(rows)} issuer quarters in this audit</summary><table class="readout-table"><caption>Members · CMS and issuer definitions may differ. Ratios are descriptive, not forecast accuracy.</caption><thead><tr><th scope="col">Quarter end</th><th scope="col">CMS aggregate</th><th scope="col">Issuer reported</th><th scope="col">CMS minus issuer</th><th scope="col">CMS / issuer</th></tr></thead><tbody>{"".join(rows)}</tbody></table></details></section>'
    return intro


def contract_panel(evidence,ticker):
    driver=evidence.drivers['insurers'].get(ticker)
    if driver is None:
        return ''
    previous,current=evidence.drivers['inputs']
    rows=[]
    for row in driver['top_10_absolute_changes']:
        before='Not published / ≤10' if row['previous_unpublished_or_le_10'] else number(row['previous_counted_members'])
        after='Not published / ≤10' if row['current_unpublished_or_le_10'] else number(row['current_counted_members'])
        flags=' · Parent label changed' if row['parent_changed'] else ''
        explanation=f'{row["contract_id"]}: counted {row["current_counted_members"]} minus {row["previous_counted_members"]} = {row["change"]} members. Suppressed/absent counts contribute zero to this aggregate, not zero true enrollment.'
        rows.append(f'<tr><th scope="row">{row["contract_id"]}<small>{escape(row["current_parent"] or row["previous_parent"] or "Parent not recorded")}{flags}</small></th><td class="numeric">{before}</td><td class="numeric">{after}</td><td class="numeric">{calculation(signed(row["change"]),explanation,DRIVERS)}</td></tr>')
    other=driver['change']-sum(row['change'] for row in driver['top_10_absolute_changes'])
    rows.append(f'<tr><th scope="row">Other mapped contracts</th><td></td><td></td><td class="numeric">{calculation(signed(other),"Aggregate change minus the listed contract contributions. Includes all other counted changes, not a missing-data estimate.",DRIVERS)}</td></tr>')
    rows.append(f'<tr class="total-row"><th scope="row">Total source change</th><td class="numeric">{number(driver["previous_members"])}</td><td class="numeric">{number(driver["current_members"])}</td><td class="numeric">{calculation(signed(driver["change"]),"Current aggregate minus previous aggregate. Listed contributions plus other mapped contracts reconcile to this total.",DRIVERS)}</td></tr>')
    appeared=len(driver['appeared']);disappeared=len(driver['disappeared'])
    appearance_note='Appeared IDs: '+escape(', '.join(driver['appeared']) or 'None')+'; disappeared IDs: '+escape(', '.join(driver['disappeared']) or 'None')+'. '
    return f'<section id="contract-changes"><h2>What contributed to the monthly change</h2><p>November → December 2026. Largest contract contributions to the CMS aggregate, not an explanation of member migration or business performance.</p><details><summary>Inspect contract contributions · {signed(driver["change"])} members in total</summary><table class="readout-table"><thead><tr><th scope="col">Contract</th><th scope="col">Nov · counted members</th><th scope="col">Dec · counted members</th><th scope="col">Change · members</th></tr></thead><tbody>{"".join(rows)}</tbody></table><p class="small">Filtered source appearances: {appeared}; disappearances: {disappeared}. {appearance_note}These do not establish legal launches, terminations or transfers.</p></details><p class="small">Fixed CMS parent-name aliases, not a reviewed dated ownership crosswalk. Suppressed or absent counts are not zero true membership. State breakdown is not available from these files.</p><p class="small">{anchor(previous["url"],"November CMS ZIP")} · {anchor(current["url"],"December CMS ZIP")} · {anchor(DRIVERS,"Contract audit · JSON")}</p></section>'


def research_page(evidence,series,names):
    rows=[]
    for ticker,name in names.items():
        row=evidence.latest(ticker)
        if row is None:
            continue
        point=evidence.cms_point(series,ticker,row['period_end'][:7])
        count=issuer_number(row) if row['value'] is not None else issuer_number(row,True)
        scope=row['value_label'] if ticker=='ALHC' else 'Broader Medicare; not an MA actual' if row['value'] is None else 'Medicare Advantage'
        gap='Not compared' if row['value'] is None else calculation(signed(point['value']-row['value']),'CMS minus issuer-reported membership for the same quarter end; not a forecast error.')
        if ticker=='UNH':
            gap+='<small>Unreconciled perimeter</small>'
        rows.append(f'<tr><th scope="row">{anchor(PREFIX+"/components/company/"+SLUGS[ticker]+"/#issuer-comparison",escape(name))}<small>{quarter(row["quarter"])}</small></th><td class="numeric">{cms_number(point)}</td><td class="numeric">{count}<small>{scope}</small></td><td class="numeric">{gap}</td></tr>')
    content=f'<p class="eyebrow">Historical source check · not a forecast record</p><h1>Source data vs<br>reported results</h1><p class="lede">CMS counts contracts. Companies report their own membership populations. Check the difference before using one as a proxy for the other.</p><section><h2>Latest original-filing comparison</h2><p class="small">Same quarter end, members. Issuer values come from original earnings exhibits, not restated Company Facts. A small difference does not establish a forecasting edge. Existing timestamped calls remain unresolved.</p><table class="readout-table"><thead><tr><th scope="col">Company / quarter</th><th scope="col">CMS aggregate</th><th scope="col">Issuer reported</th><th scope="col">CMS minus issuer</th></tr></thead><tbody>{"".join(rows)}</tbody></table><p class="small">ALHC keeps its issuer label; Centene’s broader Medicare figure is not used as an MA actual. UnitedHealth’s large perimeter gap is unresolved. Open a company for definitions, source timing and all verified quarters.</p></section>'
    content+='<section id="lag-sensitivity"><h2>A deliberately late availability assumption</h2><aside class="caveat"><h3>Retrospective sensitivity, not point-in-time evidence</h3><p>Assume quarter-end CMS data becomes available at the end of the following month, US Eastern. Keep only quarters where that simulated origin is before both SEC acceptance and the exhibit’s stated release day.</p><p>The archived CMS files are backfills, not proven historical publication vintages. Earliest issuer release times are unverified. Fixed parent aliases are not historical ownership. This screen does not establish that a forecast could have been made in real time.</p></aside><p>Compare the unchanged CMS level with the latest earlier issuer result (random walk) and the same issuer quarter last year (seasonal naïve), using only issuer filings accepted by the simulated origin. No missing baseline is imputed. Values below are members; absolute differences follow each estimate.</p>'
    for ticker in ('CVS','HUM'):
        sample=evidence.common_sample(ticker)
        body=[]
        for row in sample:
            actual=next(a for a in evidence.issuer_rows(ticker) if a['quarter']==row['quarter'])
            cells=[]
            for method in ('cms_level','random_walk','seasonal_naive'):
                error=row['forecast_errors'][method]
                explanation=f'{method}, {row["quarter"]}: {error["estimate_members"]} minus {row["actual_members"]} = {error["signed_error_members"]} members; absolute difference {error["absolute_error_members"]}. Input quarter {error["input_quarter"]}; simulated origin {row["assumed_available_at_et"]}. Retrospective sensitivity only.'
                cells.append(f'<td class="numeric"><span class="sensitivity-pair">{calculation(number(error["estimate_members"]),explanation)}<span class="sensitivity-error">/ {number(error["absolute_error_members"])}</span></span></td>')
            body.append(f'<tr><th scope="row">{quarter(row["quarter"])}<small>Assumed available {row["assumed_available_at_et"][:10]}</small></th><td class="numeric">{issuer_number(actual)}</td>{"".join(cells)}</tr>')
        content+=f'<details><summary>{escape(names[ticker])} · {len(sample)} matched quarters</summary><table class="readout-table"><caption>Members throughout. Each model: estimate / absolute error. Every method uses the same {len(sample)} matched quarters. Retrospective sensitivity, not point-in-time evidence or a forward accuracy record.</caption><thead><tr><th scope="col">Quarter / simulated origin</th><th scope="col">Issuer actual</th><th scope="col">CMS level</th><th scope="col">Last issuer result</th><th scope="col">Same quarter last year</th></tr></thead><tbody>{"".join(body)}</tbody></table></details>'
        if ticker=='HUM' and sample:
            latest=max(sample,key=lambda row:row['quarter'])
            errors=latest['forecast_errors']
            cms_error=errors['cms_level']['absolute_error_members']
            rw_error=errors['random_walk']['absolute_error_members']
            content+=f'<p class="small">Humana {quarter(latest["quarter"])}: CMS absolute error {calculation(number(cms_error),"Absolute CMS-level difference from the issuer result; retrospective only.")} members versus random walk {calculation(number(rw_error),"Absolute difference using the most recent issuer result available at the assumed origin; retrospective only.")}. The large year-on-year membership step makes seasonal naïve a weak benchmark here; its gap is not evidence of forecasting skill.</p>'
    content+='<p class="small">Other companies do not have a complete three-way sample under this rule. The small, selected sample cannot establish superiority. These are hypothetical historical estimates, not independently timestamped calls.</p></section>'
    content+=f'<details><summary>Every quarter’s eligibility and source evidence</summary><p>{anchor(ACTUALS,"Issuer figures, definitions and filing provenance · JSON")} · {anchor(SENSITIVITY,"All 90 quarter screens and baseline calculations · JSON")} · {anchor(DRIVERS,"December contract contributions · JSON")}</p><p>Unavailable figures and baselines stay null, never zero. SEC acceptance is a filing clock, not a verified earliest issuer release time.</p></details>'
    return content
