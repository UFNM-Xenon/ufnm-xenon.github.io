"""Small, source-linked audit views. No scores for unresolved receipts."""
from html import escape
from decimal import Decimal
from statistics import median

PREFIX='/preview/e'
SLUGS={ticker:ticker.lower() for ticker in ('HUM','UNH','CVS','ELV','CNC','ALHC')}
ACTUALS=PREFIX+'/data/issuer-actuals.json'
SENSITIVITY=PREFIX+'/data/cms-sensitivity.json'
DRIVERS=PREFIX+'/data/cms-contract-drivers.json'
LEDGER=PREFIX+'/data/cms-contract-ledger.json'
METHOD_LABELS={'cms_level':'CMS level','random_walk':'Last issuer result','seasonal_naive':'Same quarter last year'}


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


def comparison(evidence,ticker,series,company_name=None):
    latest=evidence.latest(ticker)
    if latest is None:
        return ''
    intro='<section id="issuer-comparison"><h2>Source data vs issuer results</h2><p class="small">Compare the same quarter end, not December source data with a September result. Differences describe populations, mapping and measurement; they are not forecast errors.</p>'
    if latest['value'] is None:
        return intro+f'<aside class="caveat"><h3>No standalone MA count verified</h3><p>Centene reported {issuer_number(latest,True)} Medicare members for {quarter(latest["quarter"])}. This includes Medicare Supplement and Applicable Integrated Plans; separately listed PDP is excluded. It is not substituted for an MA actual, and no MA difference or ratio series is calculated.</p></aside></section>'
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
    intro+=ratio_chart(evidence,ticker,series)
    intro+=f'<details><summary>All {len(rows)} issuer quarters in this audit</summary><table id="issuer-quarter-table" class="readout-table"><caption>{escape(company_name or ticker)} · Members · CMS and issuer definitions may differ. Ratios are descriptive, not forecast accuracy.</caption><thead><tr><th scope="col">Quarter end</th><th scope="col">CMS aggregate</th><th scope="col">Issuer reported</th><th scope="col">CMS minus issuer</th><th scope="col">CMS / issuer</th></tr></thead><tbody>{"".join(rows)}</tbody></table></details></section>'
    return intro


def ratio_chart(evidence,ticker,series):
    """Quarter-end dots only; neither interpolation nor a forecast score."""
    rows=[r for r in evidence.issuer_rows(ticker) if r['value'] is not None]
    title=f'{ticker} · quarter-end CMS / issuer'
    if not rows:
        scope_link=anchor(PREFIX+'/components/company/'+SLUGS[ticker]+'/#issuer-comparison','Issuer scope and quarter&nbsp;→',class_='keep')
        return f'<figure class="ratio-plot"><h3>{title}</h3><p>No ratio series. A standalone MA issuer count has not been verified; broader Medicare is not a substitute.</p><p>{scope_link}</p></figure>'
    values=[Decimal(evidence.cms_point(series,ticker,r['period_end'][:7])['value'])/Decimal(r['value']) for r in rows]
    low=min(Decimal(1),*values)-Decimal('.01')
    high=max(Decimal(1),*values)+Decimal('.01')
    y=lambda value:132-float((value-low)/(high-low))*112
    # Calendar spacing keeps missing quarters visible without joining the dots.
    periods=[int(r['period_end'][:4])*12+int(r['period_end'][5:7]) for r in rows]
    x=lambda index:196 if periods[-1]==periods[0] else 62+(periods[index]-periods[0])/(periods[-1]-periods[0])*268
    dots=''.join(f'<circle cx="{x(i):.2f}" cy="{y(value):.2f}" r="3"><title>{row["quarter"]}: {value:.4f}×</title></circle>' for i,(row,value) in enumerate(zip(rows,values)))
    scope=('CMS MA / Alignment Health Plan Membership (HMO/PPO); scopes may differ.' if ticker=='ALHC' else 'UNH’s perimeter remains unreconciled; not a like-for-like series.' if ticker=='UNH' else 'Issuer and CMS membership definitions may differ.')
    latest=rows[-1];point=evidence.cms_point(series,ticker,latest['period_end'][:7])
    identifier='ratio-'+ticker.lower()
    reference_y=y(Decimal(1))
    limits=''.join(f'<text x="46" y="{axis_y+4}" text-anchor="end">{value:.2f}×</text>' for value,axis_y in ((high,20),(low,132)) if abs(reference_y-axis_y)>18)
    last_label=f'<text x="330" y="158" text-anchor="end">{quarter(rows[-1]["quarter"])}</text>' if len(rows)>1 else ''
    quarter_link=anchor(PREFIX+'/components/company/'+SLUGS[ticker]+'/#issuer-quarter-table','View quarter table&nbsp;→',class_='keep')
    period=f'{quarter(rows[0]["quarter"])}–{quarter(rows[-1]["quarter"])}'
    typical=calculation(f'{median(values):.4f}×',
                        f'Median of {len(values)} unrounded quarter-end CMS/issuer ratios over {period}; middle ratio, or the average of the two middle ratios. Descriptive populations, not forecast accuracy.')
    warning='UNH perimeter unreconciled. ' if ticker=='UNH' else 'Alignment HMO/PPO and CMS MA scopes differ. ' if ticker=='ALHC' else ''
    caption=f'{warning}Latest {quarter(latest["quarter"])}: {ratio(point["value"],latest["value"])}. Median {typical} · {period} · {len(rows)} paired quarters. Equal counts do not establish comparable populations or forecast accuracy. Scale {low:.2f}–{high:.2f}×; vertical scales vary. {quarter_link}'
    return f'<figure class="ratio-plot"><h3 id="{identifier}-title">{title}</h3><p class="small">{scope}</p><svg viewBox="0 0 360 174" role="img" aria-labelledby="{identifier}-title {identifier}-description"><desc id="{identifier}-description">Quarter-end dots, without interpolation. Reference line: 1.00 times, equal counts not equal definitions. Vertical scale {low:.2f} to {high:.2f}. Quarterly counts and four-decimal ratios are in the issuer comparison table.</desc><g class="ratio-grid"><line x1="54" x2="344" y1="20" y2="20"/><line x1="54" x2="344" y1="132" y2="132"/></g><line class="ratio-reference" x1="54" x2="344" y1="{y(Decimal(1)):.2f}" y2="{y(Decimal(1)):.2f}"/><g class="ratio-labels">{limits}<text x="46" y="{y(Decimal(1))+4:.2f}" text-anchor="end">1.00×</text><text x="62" y="158">{quarter(rows[0]["quarter"])}</text>{last_label}</g><g class="ratio-dots">{dots}</g></svg><figcaption>{caption}</figcaption></figure>'


def screening_funnel(evidence,names):
    labels={'no_actual':'without a verified issuer count in this audit',
            'late_both':'simulated origins on/after SEC acceptance and stated release day',
            'late_sec':'simulated origins on/after SEC acceptance',
            'late_release':'simulated origins on/after stated release day',
            'missing_both':'without either issuer baseline',
            'missing_seasonal':'without the same-quarter-last-year baseline',
            'not_computed':'with incomplete comparison calculations'}
    content='<h3>How the retrospective sample shrinks</h3><p class="small">Screened → date-eligible → matched across all three methods. Exclusions below count each quarter once, at its first failing stage; missing issuer counts are checked before timing, then baselines. Date eligibility does not establish point-in-time availability.</p><dl class="eligibility-list">'
    for ticker,name in names.items():
        summary=evidence.screening_summary(ticker)
        reasons=[]
        for key,label in labels.items():
            count=summary['exclusions'].get(key,0)
            if count:
                if ticker=='CNC' and key=='no_actual':
                    label='without a verified standalone MA count; broader Medicare is not substituted'
                reasons.append(f'{count} {label}')
        excluded='; '.join(reasons) or 'None excluded'
        content+=f'<div><dt>{escape(name)}</dt><dd><span class="static">{summary["screened"]} → {summary["date_eligible"]} → {summary["matched"]}</span><small>{escape(excluded)}.</small></dd></div>'
    return content+'</dl>'


def contract_digest(evidence,ticker):
    """A short mapped-contribution reconciliation, not organic growth."""
    ledger=evidence.ledger
    categories=ledger['insurers'][ticker]['categories']
    parts=['Continuing contracts '+calculation(signed(categories['stable_mapped']['contribution']),
           'Count movement in contracts mapped to this insurer in both source months.',LEDGER)]
    labels={'boundary_entrant':'Mapping entry','boundary_exit':'Mapping exit',
            'new_contract':'Source appearances','ended_contract':'Source disappearances',
            'suppressed_or_unknown':'Unavailable-count contribution'}
    for category,label in labels.items():
        summary=categories[category]
        mapping=category in ('boundary_entrant','boundary_exit')
        if not summary['contribution'] and not (mapping and summary['contract_count']):
            continue
        if mapping and summary['contract_count']==1:
            contract=next(contract for contract,row in ledger['contracts'].items()
                          if row['contributions'].get(ticker,{}).get('category')==category)
            label+=' '+escape(contract)
        parts.append(label+' '+calculation(signed(summary['contribution']),
                     'Counted contribution to the mapped aggregate; not organic growth or proof of legal ownership.',LEDGER))
    boundary_rows=[row for row in ledger['contracts'].values() if row['mapped_boundary_change']
                   and ticker in row['contributions']
                   and row['contributions'][ticker]['category'] not in ('new_contract','ended_contract')]
    if not boundary_rows:
        parts.append('No mapping changes')
    elif not any(categories[key]['contract_count'] for key in ('boundary_entrant','boundary_exit')):
        parts.append('Mapping changes with unavailable counts; inspect the contract audit')
    return '; '.join(parts)


def contract_panel(evidence,ticker):
    summary=evidence.ledger['insurers'].get(ticker)
    if summary is None:
        return ''
    ledger=evidence.ledger
    categories=summary['categories']
    movements=[{'contract_id':key,**row['contributions'][ticker]} for key,row in ledger['contracts'].items() if ticker in row['contributions']]
    positive=max((r for r in movements if r['contribution']>0),key=lambda r:r['contribution'],default=None)
    negative=min((r for r in movements if r['contribution']<0),key=lambda r:r['contribution'],default=None)
    calc=lambda value,explanation:calculation(signed(value),explanation,LEDGER)
    takeaways=[]
    for name,row in [('Largest positive contribution',positive),('Largest negative contribution',negative)]:
        takeaways.append(f'{name}: {row["contract_id"]} {calc(row["contribution"],"Contribution to this mapped insurer aggregate, not necessarily a change in the contract’s published enrollment.")}' if row else name+': none')
    stable=categories['stable_mapped']['contribution']
    entries=categories['boundary_entrant']['contribution']
    exits=categories['boundary_exit']['contribution']
    other=summary['net_contribution_outside_top_10']
    top=summary['top_10_absolute_contributions']
    listed=sum(row['contribution'] for row in top)
    contrasts=[]
    for movement in movements:
        row=ledger['contracts'][movement['contract_id']]
        before,after=row['previous'],row['current']
        if row['mapped_boundary_change'] and before['source_members'] is not None and after['source_members'] is not None:
            published_change=after['source_members']-before['source_members']
            contrasts.append(f'{escape(movement["contract_id"])}: published count change {calc(published_change,"Current published contract count minus previous published count, independent of insurer mapping.")}; mapped contribution {calc(movement["contribution"],"Contribution to this insurer’s mapped aggregate, not the contract’s enrollment change.")}.')
    boundary_summary=(f'Mapping/type-boundary entries: {calc(entries,"Sum of boundary entrants, separate from exits; not organic growth or proof of legal ownership.")}; exits: {calc(exits,"Sum of boundary exits, separate from entrants; not legal terminations.")}.' if categories['boundary_entrant']['contract_count'] or categories['boundary_exit']['contract_count'] else 'No mapping/type-boundary entries or exits.')
    content=f'<section id="contract-changes"><h2>What contributed to the monthly change</h2><p>November → December 2026 · {calc(summary["change"],"Current mapped CMS aggregate minus previous aggregate.")} members overall.</p><div class="contract-takeaway"><p><strong>Continuing mapped contracts: {calc(stable,"Sum of count movements in contracts mapped to this insurer in both months.")}. {" ".join(contrasts)}</strong></p><p>{boundary_summary}</p><p>{". ".join(takeaways)}.</p><p>Listed {len(top)} contracts: {calc(listed,"Sum of the ranked contract contributions.")}; all other contracts: {calc(other,"Overall mapped change minus the ranked contributions. Arithmetic residual, not organic growth.")}. Together they reconcile to {calc(summary["change"],"Ranked contributions plus all other contract contributions.")}. The residual is not an organic-growth measure.</p></div>'
    appearances=categories['new_contract']['contract_count']
    disappearances=categories['ended_contract']['contract_count']
    unknown=categories['suppressed_or_unknown']['contract_count']
    content+=f'<p class="small">Source appearances: {appearances}; disappearances: {disappearances}. Unpublished or unknown counts affect {unknown} mapped contracts; their counted contribution is {calc(categories["suppressed_or_unknown"]["contribution"],"Contribution under the published-count rule; missing actual membership is not estimated.")}. These are not proof of launches, terminations or zero true enrollment.</p>'
    for category,label in [('new_contract','Source appearances'),('ended_contract','Source disappearances')]:
        changed=sorted((row for row in movements if row['category']==category),key=lambda row:row['contract_id'])
        if changed:
            items=''.join(f'<li>{escape(row["contract_id"])}: {calc(row["contribution"],"Contribution to this mapped aggregate from a source appearance or disappearance; not a legal launch or termination.")}</li>' for row in changed)
            content+=f'<details><summary>{label} · all {len(changed)} IDs and contributions</summary><p class="small">Includes contracts outside the ranked ten. Source presence is not proof of a legal launch or termination.</p><ul>{items}</ul></details>'
    groups={'Source appearances':[],'Source disappearances':[],'Parent mapping or label changes':[],'Continuing mapped-contract counts':[],'Other source-availability changes':[]}
    for ranked in top:
        contract=ranked['contract_id']
        row=ledger['contracts'][contract]
        before,after=row['previous'],row['current']
        parent=escape(before['source_parent'] or 'Not in source')
        if before['source_parent']!=after['source_parent']:
            parent+=' → '+escape(after['source_parent'] or 'Not in source')
        cells=[]
        for side,observation,source in [('previous',before,ledger['inputs'][0]),('current',after,ledger['inputs'][1])]:
            value='Not available' if observation['source_members'] is None else anchor(source['url'],number(observation['source_members']),class_='num prov',data_source='CMS published contract '+contract,data_seen=source['first_captured_at_utc'],data_sha=source['sha256'])
            mapped=observation['mapped_insurer']==ticker
            counted=ranked[side+'_counted_members']
            note=('Mapped to ' if mapped else 'Not mapped to ')+ticker+' · '+calculation(number(counted),'Counted contribution to this insurer aggregate; zero is not zero contract enrollment.',LEDGER)+' counted'
            cells.append(f'<td class="numeric">{value}<small>{note}</small></td>')
        change=calc(ranked['contribution'],f'{contract}: counted {ranked["current_counted_members"]} minus {ranked["previous_counted_members"]}. Published counts are separate; this is not necessarily enrollment growth.')
        if ranked['category']=='new_contract':
            group='Source appearances'
        elif ranked['category']=='ended_contract':
            group='Source disappearances'
        elif row['parent_label_changed'] or row['mapped_boundary_change']:
            group='Parent mapping or label changes'
        else:
            group='Continuing mapped-contract counts' if ranked['category']=='stable_mapped' else 'Other source-availability changes'
        groups[group].append(f'<tr><th scope="row">{contract}<small>{parent}</small></th>{"".join(cells)}<td class="numeric">{change}</td></tr>')
        if row['mapped_boundary_change'] and before['source_members'] is not None and after['source_members'] is not None:
            published_change=after['source_members']-before['source_members']
            content+=f'<aside class="caveat"><h3>{contract}: a mapping boundary, not growth from zero</h3><p>{parent}. Its published contract count changed by {calc(published_change,"Current published contract count minus previous published contract count, independent of mapped aggregate membership.")} members. The {ticker} aggregate contribution is {change}; that is not the contract’s enrollment change or proof of an ownership transfer.</p></aside>'
    content+='<details><summary>Inspect ranked contract contributions</summary>'
    for heading,rows in groups.items():
        if rows:
            content+=f'<h3>{heading}</h3><table class="readout-table"><caption>Published contract counts and contributions to {ticker} are different measures.</caption><thead><tr><th scope="col">Contract / source parent</th><th scope="col">Nov · published members</th><th scope="col">Dec · published members</th><th scope="col">Mapped contribution · members</th></tr></thead><tbody>{"".join(rows)}</tbody></table>'
    content+=f'</details><p class="small">Fixed parent aliases, not a dated ownership crosswalk. Suppressed or absent counts are not zero true membership. State breakdown and member migration are not established.</p><p class="small">{anchor(ledger["inputs"][0]["url"],"November CMS ZIP")} · {anchor(ledger["inputs"][1]["url"],"December CMS ZIP")} · {anchor(LEDGER,"Complete mapped-contract ledger · JSON")}</p></section>'
    return content


def absolute_member_error(row,method):
    return abs(Decimal(str(row['forecast_errors'][method]['estimate_members']))-Decimal(str(row['actual_members'])))


def paired_error_counts(sample,method,benchmark):
    errors=[(absolute_member_error(row,method),absolute_member_error(row,benchmark)) for row in sample]
    return sum(a<b for a,b in errors),sum(a==b for a,b in errors)


def sample_mae(sample,method):
    if not sample:
        return None
    errors=(absolute_member_error(row,method) for row in sample)
    return sum(errors,Decimal(0))/len(sample)


def mae_summary(ticker,sample,methods):
    count=calculation(str(len(sample)),'Matched quarters with every listed method available in this separate retrospective sample.')
    values=[]
    for method in methods:
        mean=sample_mae(sample,method)
        explanation=f'Mean absolute error: sum of the absolute differences between each {METHOD_LABELS[method]} estimate and issuer actual, divided by {len(sample)} matched quarters. Members, rounded to one decimal. Retrospective sensitivity, not live accuracy.'
        value='not available' if mean is None else calculation(f'{mean:,.1f}',explanation)
        values.append(f'{METHOD_LABELS[method]} {value}')
    frequency=''
    if sample and {'cms_level','random_walk'} <= set(methods):
        lower,ties=paired_error_counts(sample,'cms_level','random_walk')
        lower_count=calculation(str(lower),'Quarters in this same retrospective sample where CMS had a strictly smaller absolute member error than the last-issuer-result benchmark. Ties are counted separately, not as lower errors.')
        tie_count=calculation(str(ties),'Quarters in this same retrospective sample where CMS and the last-issuer-result benchmark had exactly equal absolute member errors, before display rounding.')
        frequency=f'<br>CMS had a lower absolute error than the last-issuer-result benchmark in {lower_count} of {count} quarters; {tie_count} ties.'
    return f'<p class="small"><b>{ticker} retrospective mean absolute error · members</b> · n = {count} matched quarters: {"; ".join(values)}.{frequency}</p>'


def sensitivity_table(evidence,ticker,sample,methods,caption):
    body=[]
    for row in sample:
        actual=next(a for a in evidence.issuer_rows(ticker) if a['quarter']==row['quarter'])
        cells=[]
        for method in methods:
            error=row['forecast_errors'][method]
            explanation=f'{method}, {row["quarter"]}: {error["estimate_members"]} minus {row["actual_members"]} = {error["signed_error_members"]} members; absolute difference {error["absolute_error_members"]}. Input quarter {error["input_quarter"]}; simulated origin {row["assumed_available_at_et"]}. Retrospective sensitivity only.'
            cells.append(f'<td class="numeric"><span class="sensitivity-pair">{calculation(number(error["estimate_members"]),explanation)}<span class="sensitivity-error">/ {number(error["absolute_error_members"])}</span></span></td>')
        body.append(f'<tr><th scope="row">{quarter(row["quarter"])}<small>Assumed available {row["assumed_available_at_et"][:10]}</small></th><td class="numeric">{issuer_number(actual)}</td>{"".join(cells)}</tr>')
    headers=''.join(f'<th scope="col">{METHOD_LABELS[method]}</th>' for method in methods)
    return f'<table class="readout-table"><caption>{caption}</caption><thead><tr><th scope="col">Quarter / simulated origin</th><th scope="col">Issuer actual</th>{headers}</tr></thead><tbody>{"".join(body)}</tbody></table>'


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
    content=f'<p class="eyebrow">Historical source check · not a forecast record</p><h1>Source data vs<br>reported results</h1><p class="lede">CMS reports enrollment by contract; Quartermark aggregates those counts by mapped parent. Companies report their own membership populations. Check the difference before using one as a proxy for the other.</p><p>{anchor("#lag-sensitivity","Jump to retrospective comparison ↓")}</p><section><h2>Latest original-filing comparison</h2><p class="small">Same quarter end, members. Issuer values come from original earnings exhibits, not restated Company Facts. A small difference does not establish a forecasting edge. Existing timestamped calls remain unresolved.</p><table class="readout-table"><thead><tr><th scope="col">Company / quarter</th><th scope="col">CMS aggregate</th><th scope="col">Issuer reported</th><th scope="col">CMS minus issuer</th></tr></thead><tbody>{"".join(rows)}</tbody></table><p class="small">ALHC keeps its issuer label; Centene’s broader Medicare figure is not used as an MA actual. UnitedHealth’s large perimeter gap is unresolved. Open a company for definitions, source timing and all verified quarters.</p></section>'
    content+='<section id="quarterly-ratios"><h2>Quarter-end ratios, not accuracy scores</h2><p class="small">Dots compare the same quarter end. The 1.00× line means equal counts, not equal populations. Each chart shows its own vertical scale; no issuer quarter is interpolated.</p><div class="ratio-grid-list">'+''.join(ratio_chart(evidence,ticker,series) for ticker in names)+'</div></section>'
    content+='<section id="lag-sensitivity"><h2>A deliberately late availability assumption</h2><aside class="caveat"><h3>Retrospective sensitivity, not point-in-time evidence</h3><p>Assume quarter-end CMS data becomes available at the end of the following month, US Eastern. Keep only quarters where that simulated origin is before both SEC acceptance and the exhibit’s stated release day.</p><p>The archived CMS files are backfills, not proven historical publication vintages. Earliest issuer release times are unverified. Fixed parent aliases are not historical ownership. This screen does not establish that a forecast could have been made in real time.</p></aside><p>Compare the unchanged CMS level with the latest earlier issuer result (random walk) and the same issuer quarter last year (seasonal naïve), using only issuer filings accepted by the simulated origin. No missing baseline is imputed. Values below are members; absolute differences follow each estimate.</p>'
    content+=screening_funnel(evidence,names)
    for ticker in ('CVS','HUM'):
        sample=evidence.common_sample(ticker)
        caption=f'{escape(names[ticker])}. Members throughout. Each model: estimate / absolute error. Every method uses the same {len(sample)} matched quarters. Retrospective sensitivity, not point-in-time evidence or a forward accuracy record.'
        methods=('cms_level','random_walk','seasonal_naive')
        content+=mae_summary(ticker,sample,methods)+f'<details><summary>{escape(names[ticker])} · {len(sample)} matched quarters</summary>'+sensitivity_table(evidence,ticker,sample,methods,caption)+'</details>'
        if ticker=='HUM' and sample:
            latest=max(sample,key=lambda row:row['quarter'])
            errors=latest['forecast_errors']
            cms_error=errors['cms_level']['absolute_error_members']
            rw_error=errors['random_walk']['absolute_error_members']
            content+=f'<p class="small">Humana {quarter(latest["quarter"])}: CMS absolute error {calculation(number(cms_error),"Absolute CMS-level difference from the issuer result; retrospective only.")} members versus random walk {calculation(number(rw_error),"Absolute difference using the most recent issuer result available at the assumed origin; retrospective only.")}. The large year-on-year membership step makes seasonal naïve a weak benchmark here; its gap is not evidence of forecasting skill.</p>'
    content+='<p class="small">Other companies do not have a complete three-way sample under this rule. The small, selected sample cannot establish superiority. These are hypothetical historical estimates, not independently timestamped calls.</p>'
    content+='<section id="two-method-comparison"><h3>CMS versus random walk: a separate sample</h3><p>This view also includes quarters without a same-quarter-last-year baseline. It keeps the same date screen and historical-vintage limits; nothing missing is imputed. It is retrospective sensitivity, not live accuracy.</p>'
    for ticker in ('CVS','HUM'):
        methods=('cms_level','random_walk')
        sample=evidence.common_sample(ticker,methods=methods)
        three=evidence.common_sample(ticker)
        extra=len(sample)-len(three)
        caption=f'{escape(names[ticker])}. Members; estimate / absolute error. Both methods use these same {len(sample)} quarters, including {extra} without a seasonal baseline. This is separate from the three-method sample. Retrospective, not point-in-time evidence.'
        content+=mae_summary(ticker,sample,methods)
        if ticker=='HUM' and sample and three:
            differences=[sample_mae(rows,'cms_level')-sample_mae(rows,'random_walk') for rows in (sample,three)]
            directions=['lower than' if gap<0 else 'higher than' if gap>0 else 'equal to' for gap in differences]
            conjunction='but' if directions[0]!=directions[1] else 'and'
            two_count=calculation(str(len(sample)),'Number of Humana quarters in the separate two-method retrospective sample.')
            three_count=calculation(str(len(three)),'Number of Humana quarters in the three-method matched retrospective sample.')
            content+=f'<p>Humana’s CMS mean absolute error is {directions[0]} the last-issuer-result benchmark over these {two_count} quarters, {conjunction} {directions[1]} that benchmark over the separate {three_count}-quarter three-method sample. Both comparisons are retrospective, not live accuracy.</p>'
        content+=f'<details><summary>{escape(names[ticker])} · {len(sample)} two-method quarters</summary>'+sensitivity_table(evidence,ticker,sample,methods,caption)+'</details>'
    content+='</section></section>'
    content+=f'<details><summary>Every quarter’s eligibility and source evidence</summary><p>{anchor(ACTUALS,"Issuer figures, definitions and filing provenance · JSON")} · {anchor(SENSITIVITY,"All 90 quarter screens and baseline calculations · JSON")} · {anchor(DRIVERS,"December contract contributions · JSON")}</p><p>Unavailable figures and baselines stay null, never zero. SEC acceptance is a filing clock, not a verified earliest issuer release time.</p></details>'
    return content
