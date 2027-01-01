const searchPrefix = "";
const operatingCoverage = {"/components/company/alhc/": {"name": "Alignment", "measure": "monthly enrollment"}, "/components/company/cnc/": {"name": "Centene", "measure": "monthly enrollment"}, "/components/company/cvs/": {"name": "CVS / Aetna", "measure": "monthly enrollment"}, "/components/company/elv/": {"name": "Elevance", "measure": "monthly enrollment"}, "/components/company/hum/": {"name": "Humana", "measure": "monthly enrollment"}, "/components/company/unh/": {"name": "UnitedHealth", "measure": "monthly enrollment"}, "/components/company/czr/": {"name": "Caesars", "measure": "New Jersey gaming revenue"}, "/components/company/dkng/": {"name": "DraftKings", "measure": "New Jersey gaming revenue"}, "/components/company/flut/": {"name": "Flutter / FanDuel", "measure": "New Jersey gaming revenue"}, "/components/company/betmgm/": {"name": "BetMGM joint venture", "measure": "New Jersey gaming revenue"}, "sec:0001046179": {"name": "TSMC", "supplier": true}};
const sectorCoverage = {"0000019617": "fdic_bankfind", "0000070858": "fdic_bankfind", "0000072971": "fdic_bankfind", "0000831001": "fdic_bankfind", "0000036104": "fdic_bankfind", "0000713676": "fdic_bankfind", "0000092230": "fdic_bankfind", "0000927628": "fdic_bankfind", "0000027904": "usdot_airline_majors", "0000006201": "usdot_airline_majors", "0000100517": "usdot_airline_majors", "0000092380": "usdot_airline_majors", "0000766421": "usdot_airline_majors", "0001158463": "usdot_airline_majors", "0001670076": "usdot_airline_majors"};
const publicCoverage = {"0000027904":["airlines"],"0000006201":["airlines"],"0000100517":["airlines"],"0000092380":["airlines"],"0000766421":["airlines"],"0001158463":["airlines"],"0001670076":["airlines"],"0000793733":["airlines"],"0001362468":["airlines"],"0000100885":["rail","transit","highway"],"0000277948":["rail","transit","highway"],"0000702165":["rail","transit","highway"],"0000016868":["rail","transit","highway"],"0000016875":["rail","transit","highway"],"0000943452":["rail","transit","highway"],"0000923120":["rail","transit","highway"],"0000099780":["rail","transit","highway"],"0000040211":["rail","transit","highway"],"0001048911":["highway"],"0001090727":["highway"],"0000728535":["highway"],"0001492691":["highway"],"0001166003":["highway"],"0001852244":["highway"],"0000799233":["highway"],"0000878927":["highway"],"0001177702":["highway"],"0000894405":["highway"],"0000853816":["highway"],"0000912728":["highway"],"0000104169":["retail"],"0000027419":["retail"],"0000909832":["retail"],"0001018724":["retail"],"0000354950":["retail"],"0000060667":["retail"],"0000056873":["retail"],"0001646972":["retail"],"0000064803":["retail"],"0000029534":["retail"],"0000935703":["retail"],"0001531152":["retail"],"0000764478":["retail"],"0000109198":["retail"],"0000745732":["retail"],"0000898173":["retail"],"0000866787":["retail"]};
// Reverse-DCF, thesis forecast and exports. Rates and margins are fractions; money is in USD.
const QuartermarkModel = (() => {
  const years = [1, 2, 3, 4, 5];
  const scenarioNames = {bear: 'Bear', base: 'Base', bull: 'Bull'};
  const offsets = {bear: {growth: -0.03, margin: -0.02}, base: {growth: 0, margin: 0}, bull: {growth: 0.03, margin: 0.02}};
  const driverLabels = {growth: 'Revenue growth', gross: 'Gross margin', ebit: 'EBIT margin', da: 'D&A / revenue', capex: 'CapEx / revenue', nwc: 'NWC / revenue'};
  const secArchive = 'https://www.sec.gov/Archives/edgar/data/';
  const days = (from, to) => (Date.parse(to) - Date.parse(from)) / 86400000;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const clampTax = value => clamp(value, 0.1, 0.35);
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const sum = values => values.reduce((total, value) => total + value, 0);
  const percent = value => finite(value) ? (100 * value).toFixed(1) + '%' : '—';
  const money = value => !finite(value) ? '—' : (value < 0 ? '−$' : '$') +
    new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 2}).format(Math.abs(value));
  const perShare = value => finite(value) ? (value < 0 ? '−$' : '$') + Math.abs(value).toFixed(2) : '—';

  const lineOf = (model, key) => model.lines.find(line => line.key === key);

  function trace(model, key, frequency, i) {
    const line = lineOf(model, key), cell = line?.values[frequency][i];
    if (!cell) return null;
    const [value, concept, accession, basis, unit] = cell, path = model.filings?.[accession]?.[2];
    return {key, label: line.label, period: model.columns[frequency][i], frequency, value, unit, basis, concept,
      url: path?.startsWith('/Archives/edgar/data/') ? 'https://www.sec.gov' + path : ''};
  }

  // Four consecutive USD quarters starting `offset` quarters back; any gap leaves it blank.
  function ttm(model, key, offset = 0) {
    const ends = model.columns.quarter.slice(offset, offset + 4);
    if (ends.length < 4 || ends.some((end, i) => i && !(days(end, ends[i - 1]) >= 75 && days(end, ends[i - 1]) <= 120))) return null;
    const cells = ends.map((_, i) => trace(model, key, 'quarter', offset + i));
    if (cells.some(cell => !cell || cell.unit !== 'USD')) return null;
    return {value: sum(cells.map(cell => cell.value)), cells};
  }

  function latestBalance(model, key) {
    const cell = trace(model, key, 'quarter', 0);
    return cell?.unit === 'USD' ? cell : null;
  }

  function revenueCagr(model, span) {
    const last = trace(model, 'revenue', 'annual', 0);
    const first = last && model.columns.annual.map((_, i) => trace(model, 'revenue', 'annual', i))
      .find(cell => cell && Math.abs(days(cell.period, last.period) - 365.25 * span) <= 20);
    if (!first || first.unit !== 'USD' || last.unit !== 'USD' || !(first.value > 0) || !(last.value > 0)) return null;
    return {value: (last.value / first.value) ** (1 / span) - 1, first, last};
  }

  function baseline(model, market, context) {
    const sources = [], used = cells => { sources.push(...cells); };
    const flow = key => {
      const result = model ? ttm(model, key) : null;
      if (result) used(result.cells);
      return result?.value ?? null;
    };
    const balance = key => {
      const cell = model ? latestBalance(model, key) : null;
      if (cell) used([cell]);
      return cell?.value ?? null;
    };
    const revenue = flow('revenue'), ebit = flow('operating_income'), fcf = flow('free_cash_flow'), interest = flow('interest_expense');
    const da = flow('depreciation'), capex = flow('capex'), incomeTax = flow('income_tax');
    let pretax = flow('pretax_income');
    const netIncome = pretax === null ? flow('net_income') : null;
    if (pretax === null && netIncome !== null && incomeTax !== null) pretax = netIncome + incomeTax;
    let gross = flow('gross_profit');
    if (gross === null && revenue !== null) {
      const cost = flow('cost_of_revenue');
      if (cost !== null) gross = revenue - cost;
    }
    const effective = pretax > 0 && incomeTax !== null ? incomeTax / pretax : null;
    const tax = effective === null ? {value: 0.21, note: '21% US statutory rate: no positive trailing effective rate is tagged'} :
      {value: clampTax(effective), note: 'Trailing effective rate ' + percent(effective) + (effective === clampTax(effective) ? '' : ', clamped to 10%–35%')};
    const prior = model ? ttm(model, 'revenue', 4) : null;
    if (prior) used(prior.cells);
    const currentAssets = balance('current_assets'), currentLiabilities = balance('current_liabilities');
    const cash = balance('cash'), debt = balance('total_debt'), currentDebt = balance('debt_current');
    const nwc = [currentAssets, currentLiabilities, cash].includes(null) || !(revenue > 0) ? null :
      (currentAssets - cash - (currentLiabilities - (currentDebt || 0))) / revenue;
    const asOf = model?.columns.quarter[0] || '';

    const missing = [];
    if (!model) missing.push('Financial statements are not collected for this company.');
    else {
      if (!context.trade) missing.push('No IEX price is published for this ticker.');
      if (!context.common) missing.push('The cover-page shares cannot be tied to this ticker among the issuer’s listings.');
      if (context.foreign) missing.push('20-F filer: the cover-page share count may not match the traded depositary share.');
      else if (!(model.cover_shares?.[0] > 0)) missing.push('No cover-page share count is tagged.');
      if (debt === null) missing.push('Total debt is not tagged on the latest balance sheet' + (asOf ? ' (' + asOf + ')' : '') + '.');
      if (cash === null) missing.push('Cash is not tagged in USD on the latest balance sheet.');
    }
    const netDebt = debt === null || cash === null ? null : debt - cash;
    const shares = context.common && !context.foreign && model?.cover_shares?.[0] > 0 ? model.cover_shares[0] : null;
    const price = context.common ? context.trade?.price ?? null : null;
    const ev = market?.enterpriseValue ?? null;
    const annualRevenue = model ? model.columns.annual.map((_, i) => trace(model, 'revenue', 'annual', i))
      .filter(cell => cell?.unit === 'USD') : [];
    used(annualRevenue);
    const [coverValue, coverDate, coverAccession] = model?.cover_shares || [];
    const coverPath = model?.filings?.[coverAccession]?.[2];
    const cover = coverValue > 0 ? {value: coverValue, date: coverDate,
      url: coverPath?.startsWith('/Archives/edgar/data/') ? 'https://www.sec.gov' + coverPath : ''} : null;
    const unique = [...new Map(sources.map(source => [[source.key, source.frequency, source.period].join(), source])).values()];
    return {revenue, ebit, fcf, interest, da, capex, gross, tax, nwc, debt, cash, netDebt, shares, price, ev, asOf,
      priceDate: context.trade?.date || '', growth: prior && prior.value > 0 && revenue !== null ? revenue / prior.value - 1 : null,
      cagr3: model ? revenueCagr(model, 3) : null, cagr5: model ? revenueCagr(model, 5) : null, missing, sources: unique, annualRevenue, cover, netDebtInput: false};
  }

  // Used only when the filings leave net debt blank; an empty input restores the blank.
  function withNetDebt(base, netDebt) {
    const known = finite(netDebt);
    return {...base, netDebt: known ? netDebt : null, netDebtInput: known,
      ev: known && base.price !== null && base.shares !== null ? base.price * base.shares + netDebt : null};
  }

  // Unlevered cash margin behind the reverse DCF: reported FCF plus after-tax interest, or after-tax EBIT.
  function cashMargin(base, basis, tax) {
    if (!(base.revenue > 0)) return {reason: 'Four consecutive quarters of USD revenue are not available.'};
    if (basis === 'ebit') {
      if (base.ebit === null) return {reason: 'Trailing operating income (EBIT) is not tagged.'};
      return {value: base.ebit * (1 - tax) / base.revenue, note: 'After-tax EBIT margin; assumes reinvestment equals D&A'};
    }
    if (base.fcf === null) return {reason: 'Trailing free cash flow (operating cash flow less CapEx) is not tagged.'};
    return {value: (base.fcf + (base.interest === null ? 0 : base.interest * (1 - tax))) / base.revenue,
      note: base.interest === null ? 'Reported FCF margin; no trailing interest expense is tagged to add back' : 'FCF plus after-tax interest, as a share of revenue'};
  }

  function discount(flows, wacc, terminal) {
    const pvExplicit = sum(flows.map((flow, i) => flow / (1 + wacc) ** (i + 1)));
    const pvTerminal = flows.at(-1) * (1 + terminal) / (wacc - terminal) / (1 + wacc) ** flows.length;
    return {pvExplicit, pvTerminal, ev: pvExplicit + pvTerminal};
  }

  const ratesProblem = (wacc, terminal) => !finite(wacc) || !finite(terminal) ? 'Enter a WACC and terminal growth rate.' :
    wacc <= terminal || wacc <= 0 ? 'WACC must exceed terminal growth.' : '';

  const constantGrowth = (revenue, margin, growth) => years.map(year => revenue * (1 + growth) ** year * margin);

  // Bisection for the constant five-year revenue growth whose DCF equals the current enterprise value.
  function impliedGrowth(ev, revenue, margin, wacc, terminal) {
    const problem = ratesProblem(wacc, terminal);
    if (problem) return {reason: problem};
    if (!finite(ev)) return {reason: 'Enterprise value is unavailable.'};
    if (!(ev > 0)) return {reason: 'Enterprise value is not positive.'};
    if (!(revenue > 0) || !finite(margin)) return {reason: 'Trailing revenue or margin is unavailable.'};
    if (!(margin > 0)) return {reason: 'The trailing cash margin is zero or negative, so no revenue growth rate justifies a positive value.'};
    const value = growth => discount(constantGrowth(revenue, margin, growth), wacc, terminal).ev;
    let low = -0.5, high = 1;
    if (value(low) > ev) return {reason: 'Implied growth is below −50% a year.'};
    if (value(high) < ev) return {reason: 'Implied growth is above 100% a year.'};
    for (let i = 0; i < 80; i++) {
      const middle = (low + high) / 2;
      if (value(middle) < ev) low = middle; else high = middle;
    }
    return {growth: (low + high) / 2};
  }

  function sensitivity(ev, revenue, margin, wacc, terminal) {
    const steps = [-2, -1, 0, 1, 2];
    const waccs = steps.map(step => wacc + step * 0.005), terminals = steps.map(step => terminal + step * 0.005);
    return {waccs, terminals, cells: waccs.map(rate => terminals.map(tg => impliedGrowth(ev, revenue, margin, rate, tg).growth ?? null))};
  }

  const revenueConcepts = ['us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax', 'us-gaap:Revenues',
    'us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax', 'us-gaap:SalesRevenueNet'];

  // Filings often tag overlapping breakdowns on one axis; take the most evenly split set that adds up exactly.
  function partition(facts, total) {
    let best = [], largest = Infinity;
    if (facts.length > 12) return best;
    for (let mask = 1; mask < 2 ** facts.length; mask++) {
      const list = facts.filter((_, i) => mask & (1 << i));
      const top = Math.max(...list.map(fact => fact.value));
      if (list.length >= 2 && top < largest && list.every(fact => fact.value > 0) && Math.abs(sum(list.map(fact => fact.value)) / total - 1) <= 0.001) {
        best = list; largest = top;
      }
    }
    return best;
  }

  // Segment members are used only when they add back to the filing's total revenue for the latest fiscal year.
  function segments(model, drivers) {
    const none = reason => ({rows: [], reason});
    if (!drivers) return none('Segment drivers are not collected for this company; revenue is forecast top-line.');
    const total = model && trace(model, 'revenue', 'annual', 0);
    if (!total || total.unit !== 'USD') return none('No annual revenue to reconcile segments against; revenue is forecast top-line.');
    const facts = drivers.xbrl.filter(fact => fact.form === '10-K' && fact.unit === 'USD' && fact.members.length === 1 &&
      revenueConcepts.includes(fact.concept) && fact.start && days(fact.start, fact.end) > 340 && days(fact.start, fact.end) < 380 &&
      fact.url.startsWith(secArchive));
    for (const axis of ['Product', 'Segment', 'Geography']) {
      for (const concept of revenueConcepts) {
        const group = facts.filter(fact => fact.concept === concept && fact.members[0].startsWith(axis + ':'));
        const latest = group.filter(fact => fact.end === total.period);
        const name = fact => fact.members[0].slice(axis.length + 2);
        const aggregate = fact => /^(products?|services?)$/i.test(name(fact));
        const candidates = [latest.filter(fact => !aggregate(fact)).concat(latest.filter(fact => /^services?$/i.test(name(fact)))),
          latest, latest.filter(fact => !/^products?$/i.test(name(fact))), latest.filter(fact => !/^services?$/i.test(name(fact))),
          latest.filter(aggregate), partition(latest, total.value)];
        const chosen = candidates.find(list => list.length >= 2 && new Set(list).size === list.length &&
          Math.abs(sum(list.map(fact => fact.value)) / total.value - 1) <= 0.02);
        if (!chosen) continue;
        const whole = sum(chosen.map(fact => fact.value));
        return {axis, rows: chosen.map(fact => {
          const before = group.find(other => other.members[0] === fact.members[0] && Math.abs(days(other.end, fact.end) - 365) <= 20);
          return {name: name(fact), value: fact.value, prior: before?.value ?? null, share: fact.value / whole,
            growth: before?.value > 0 ? fact.value / before.value - 1 : null, start: fact.start, end: fact.end,
            concept: fact.concept, url: fact.url};
        }).sort((a, b) => b.value - a.value)};
      }
    }
    return none('Tagged segments do not add back to total revenue; revenue is forecast top-line.');
  }

  function presets(base, parts, terminal) {
    const trend = base.growth ?? base.cagr3?.value ?? null;
    const first = trend === null ? terminal : clamp(trend, -0.1, 0.25);
    const fade = (start, shift) => years.map((_, i) => start + (terminal - start) * i / (years.length - 1) + shift);
    const ratio = value => value === null || !(base.revenue > 0) ? null : value / base.revenue;
    const flat = value => years.map(() => value);
    return Object.fromEntries(Object.entries(offsets).map(([name, shift]) => {
      const margin = value => value === null ? null : value + shift.margin;
      return [name, {
        growth: fade(first, shift.growth),
        gross: flat(margin(ratio(base.gross))), ebit: flat(margin(ratio(base.ebit))),
        da: flat(ratio(base.da)), capex: flat(ratio(base.capex)), nwc: flat(base.nwc ?? 0),
        segments: parts.rows.map(row => fade(row.growth === null ? first : clamp(row.growth, -0.2, 0.3), shift.growth)),
      }];
    }));
  }

  function revenuePath(base, scenario, parts) {
    if (!(base.revenue > 0)) return null;
    if (parts.rows.length) {
      if (scenario.segments.some(path => !path.every(finite))) return null;
      const paths = parts.rows.map((row, i) => {
        let value = base.revenue * row.share;
        return scenario.segments[i].map(growth => (value *= 1 + growth));
      });
      return {segments: paths, total: years.map((_, t) => sum(paths.map(path => path[t])))};
    }
    if (!scenario.growth.every(finite)) return null;
    let value = base.revenue;
    return {segments: [], total: scenario.growth.map(growth => (value *= 1 + growth))};
  }

  function project(base, scenario, parts, {wacc, terminal, tax}) {
    const path = revenuePath(base, scenario, parts);
    if (!path) return {reason: base.revenue > 0 ? 'Fill in every growth input.' : 'Four consecutive quarters of USD revenue are not available.'};
    const blank = ['ebit', 'da', 'capex', 'nwc'].filter(key => !scenario[key].every(finite));
    const forecast = path.total.map((revenue, i) => {
      const previous = i ? path.total[i - 1] : base.revenue;
      const row = {revenue, growth: revenue / previous - 1, gross: finite(scenario.gross[i]) ? revenue * scenario.gross[i] : null};
      if (blank.length) return row;
      const ebit = revenue * scenario.ebit[i], taxes = Math.max(ebit, 0) * tax;
      const da = revenue * scenario.da[i], capex = revenue * scenario.capex[i], change = scenario.nwc[i] * (revenue - previous);
      return {...row, ebit, taxes, da, capex, change, ufcf: ebit - taxes + da - capex - change};
    });
    const result = {forecast, segments: path.segments, cagr: (path.total.at(-1) / base.revenue) ** (1 / years.length) - 1};
    if (blank.length) return {...result, reason: 'Missing inputs, not guessed: ' + blank.map(key => driverLabels[key]).join(', ') + '.'};
    const problem = ratesProblem(wacc, terminal);
    if (problem) return {...result, reason: problem};
    const value = discount(forecast.map(row => row.ufcf), wacc, terminal);
    const equity = base.netDebt === null ? null : value.ev - base.netDebt;
    const target = equity > 0 && base.shares > 0 ? equity / base.shares : null;
    return {...result, ...value, equity, target, upside: target !== null && base.price > 0 ? target / base.price - 1 : null,
      margin: sum(forecast.map(row => row.ufcf)) / sum(path.total),
      reason: base.netDebt === null ? 'Net debt is unavailable, so there is no equity value or target price.' :
        !(base.shares > 0) ? 'No usable share count, so there is no target price.' : equity <= 0 ? 'DCF equity value is not positive.' : ''};
  }

  // Market EV → your revenue path at the trailing cash margin → your cash conversion. The two steps sum exactly.
  function bridge(base, thesis, margin, implied, {wacc, terminal}) {
    if (implied.growth === undefined || !finite(thesis.ev)) return null;
    const revenueOnly = discount(thesis.forecast.map(row => row.revenue * margin), wacc, terminal).ev;
    const steps = [['Market enterprise value', base.ev], ['Your revenue path', revenueOnly - base.ev],
      ['Your margins and reinvestment', thesis.ev - revenueOnly], ['Your enterprise value', thesis.ev]];
    return steps.map(([label, value], i) => ({label, value,
      perShare: base.shares > 0 && base.netDebt !== null ? (i === 1 || i === 2 ? value : value - base.netDebt) / base.shares : null}));
  }

  function guidanceRows(drivers) {
    const release = drivers?.release;
    if (!release?.url.startsWith(secArchive)) return [];
    return release.tables.filter(table => table.kind === 'guidance').flatMap(table => table.rows
      .filter(row => /revenue|net yields?\b|net sales|capacity|ALBDs?\b|APCDs?\b/i.test(row.label))
      .map(row => ({label: row.label, values: row.values, units: row.units, filed: release.filed, url: release.url}))).slice(0, 6);
  }

  const guidanceText = row => row.values.map(([column, value], i) => column + ': ' + value + (row.units?.[i] ? ' ' + row.units[i] : '')).join('; ');

  function evaluate(input) {
    const {base, parts, scenarios, rates, basis, selected} = input;
    const margin = cashMargin(base, basis, rates.tax);
    const implied = margin.reason ? {reason: margin.reason} : base.ev === null ?
      {reason: 'Enterprise value is unavailable.'} :
      impliedGrowth(base.ev, base.revenue, margin.value, rates.wacc, rates.terminal);
    const results = Object.fromEntries(Object.keys(scenarios).map(name => [name, project(base, scenarios[name], parts, rates)]));
    const thesis = results[selected];
    return {...input, margin, implied, results, thesis,
      matrix: implied.growth === undefined ? null : sensitivity(base.ev, base.revenue, margin.value, rates.wacc, rates.terminal),
      bridge: thesis.forecast ? bridge(base, thesis, margin.value, implied, rates) : null};
  }

  const columnName = i => (i >= 26 ? columnName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26);

  // Cells beginning with `=` are written as formulas, so every externally sourced string goes through `text`.
  const text = value => /^[=+\-@\t\r]/.test(String(value)) ? "'" + value : String(value);

  function workbookRows(state) {
    const {base, parts, rates, selected, implied, company, ticker} = state;
    const scenario = state.scenarios[selected], result = state.results[selected];
    const rows = [], add = (...cells) => rows.push(cells) && rows.length;
    add(text(company) + ' (' + text(ticker) + ') · Quartermark model', scenarioNames[selected] + ' scenario', 'USD');
    add('Price: IEX last eligible trade, not a consolidated close', base.priceDate);
    add('SEC HISTORICALS');
    add('line_item', 'period_end', 'value', 'unit', 'basis', 'concept', 'source_url');
    const cells = {};
    for (const source of base.sources) {
      const row = add(text(source.label), source.period, source.value, source.unit, source.basis, text(source.concept), source.url);
      (cells[source.key] ||= []).push({...source, ref: 'C' + row});
    }
    const trailing = key => {
      const quarters = (cells[key] || []).filter(cell => cell.frequency === 'quarter').sort((a, b) => b.period.localeCompare(a.period)).slice(0, 4);
      return quarters.length === 4 ? '=SUM(' + quarters.map(cell => cell.ref).join(',') + ')' : '';
    };
    const latest = key => (cells[key] || []).find(cell => cell.frequency === 'quarter' && cell.period === base.asOf)?.ref;
    for (const [i, part] of parts.rows.entries()) {
      part.ref = 'C' + add(text('Segment revenue: ' + part.name), part.end, part.value, 'USD', 'reported', part.concept, part.url);
      if (part.prior !== null) add(text('Segment revenue, prior year: ' + part.name), '', part.prior, 'USD', 'reported', part.concept, part.url);
    }
    add('');
    add('ASSUMPTIONS');
    const assume = (label, value) => 'B' + add(label, value ?? '');
    const wacc = assume('WACC', rates.wacc), terminal = assume('Terminal growth', rates.terminal), tax = assume('Tax rate', rates.tax);
    const revenue = assume('Trailing revenue', base.revenue === null ? '' : trailing('revenue') || base.revenue);
    const debt = latest('total_debt'), cash = latest('cash');
    const netDebt = base.netDebtInput ? assume('Net debt (your input, not from a filing)', base.netDebt) :
      assume('Net debt', base.netDebt === null ? '' : '=' + debt + '-' + cash);
    const shares = assume('Cover-page shares', base.shares);
    if (base.cover) add('Cover-page shares as of', base.cover.date, base.cover.url);
    const price = assume('Last IEX trade', base.price);
    const marketEV = assume('Market enterprise value', base.ev === null ? '' : '=' + price + '*' + shares + '+' + netDebt);

    for (const reason of base.missing) add('Missing input', text(reason));

    add('');
    add('FORECAST', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5');
    const line = (label, make) => {
      const number = rows.length + 1;
      add(label, ...years.map((_, i) => make(i, columnName(i + 1), number)));
      return i => columnName(i + 1) + number;
    };
    const inputs = (label, values) => line(label, i => values[i] ?? '');
    let total;
    if (parts.rows.length) {
      const lines = parts.rows.map((part, p) => {
        const growth = inputs(text(part.name + ' growth'), scenario.segments[p]);
        const start = '=' + revenue + '*' + part.ref + '/SUM(' + parts.rows.map(row => row.ref).join(',') + ')';
        return line(text(part.name + ' revenue'), (i, column, number) =>
          (i ? '=' + columnName(i) + number : '=(' + start.slice(1) + ')') + '*(1+' + growth(i) + ')');
      });
      total = line('Revenue', i => '=' + lines.map(part => part(i)).join('+'));
      line('Revenue growth', i => '=' + total(i) + '/' + (i ? total(i - 1) : revenue) + '-1');
    } else {
      const growth = inputs('Revenue growth', scenario.growth);
      total = line('Revenue', (i, column, number) => '=' + (i ? columnName(i) + number : revenue) + '*(1+' + growth(i) + ')');
    }
    const previous = i => i ? total(i - 1) : revenue;
    const margins = Object.fromEntries(['gross', 'ebit', 'da', 'capex', 'nwc'].map(key => [key, inputs(driverLabels[key], scenario[key])]));
    line('Gross profit', i => finite(scenario.gross[i]) ? '=' + total(i) + '*' + margins.gross(i) : '');
    if (finite(result.ev)) {
      const ebit = line('EBIT', i => '=' + total(i) + '*' + margins.ebit(i));
      const taxes = line('Taxes', i => '=MAX(' + ebit(i) + ',0)*' + tax);
      const da = line('D&A', i => '=' + total(i) + '*' + margins.da(i));
      const capex = line('CapEx', i => '=' + total(i) + '*' + margins.capex(i));
      const change = line('Change in NWC', i => '=' + margins.nwc(i) + '*(' + total(i) + '-' + previous(i) + ')');
      const ufcf = line('Unlevered FCF', i => '=' + ebit(i) + '-' + taxes(i) + '+' + da(i) + '-' + capex(i) + '-' + change(i));
      const pv = line('Present value of FCF', i => '=' + ufcf(i) + '/(1+' + wacc + ')^' + (i + 1));
      const explicit = assume('Sum of PV', '=SUM(' + pv(0) + ':' + pv(4) + ')');
      const terminalValue = assume('PV of terminal value', '=' + ufcf(4) + '*(1+' + terminal + ')/(' + wacc + '-' + terminal + ')/(1+' + wacc + ')^5');
      const ev = assume('DCF enterprise value', '=' + explicit + '+' + terminalValue);
      if (base.netDebt !== null) {
        const equity = assume('Equity value', '=' + ev + '-' + netDebt);
        if (result.target !== null) {
          const target = assume('Target price (DCF value per share)', '=' + equity + '/' + shares);
          if (result.upside !== null) assume('Upside / downside', '=' + target + '/' + price + '-1');
        }
      }
    }
    if (result.reason) add('Blank because', text(result.reason));

    add('');
    add('MARKET EXPECTATIONS (REVERSE DCF)');
    add('Cash margin basis', state.basis === 'ebit' ? 'EBIT' : 'FCF');
    if (implied.growth !== undefined) {
      const margin = assume('Trailing unlevered cash margin', state.basis === 'ebit' ?
        '=' + trailing('operating_income').slice(1) + '*(1-' + tax + ')/' + revenue :
        '=(' + trailing('free_cash_flow').slice(1) + (base.interest === null ? '' : '+' + trailing('interest_expense').slice(1) + '*(1-' + tax + ')') + ')/' + revenue);
      const growth = assume('Implied 5-year revenue CAGR (solved in Quartermark)', implied.growth);
      const flows = line('Market-implied FCF', i => '=' + revenue + '*(1+' + growth + ')^' + (i + 1) + '*' + margin);
      assume('Check: implied-path enterprise value', '=' + years.map((year, i) => flows(i) + '/(1+' + wacc + ')^' + year).join('+') +
        '+' + flows(4) + '*(1+' + terminal + ')/(' + wacc + '-' + terminal + ')/(1+' + wacc + ')^5');
      add('Market enterprise value', '=' + marketEV);
      add('Sensitivity: WACC \\ terminal growth', ...state.matrix.terminals);
      state.matrix.waccs.forEach((rate, i) => add(rate, ...state.matrix.cells[i].map(value => value ?? '')));
    } else add('Blank because', text(implied.reason));
    for (const [label, cagr] of [['3-year historical revenue CAGR', base.cagr3], ['5-year historical revenue CAGR', base.cagr5]]) {
      add(label, cagr ? cagr.value : '', cagr ? cagr.first.period + ' to ' + cagr.last.period : '', cagr?.first.url || '', cagr?.last.url || '');
    }
    add('ISSUER GUIDANCE (8-K Exhibit 99.1; not consensus)');
    for (const row of state.guidance) add(text(row.label), text(guidanceText(row)), row.filed, row.url);
    if (state.thesisText) add('Variant view', text(state.thesisText));
    return rows;
  }

  const workbookCSV = rows => '\ufeff' + rows.map(row => row.map(value => {
    const cell = String(value ?? '');
    return /[",\n\r]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell;
  }).join(',')).join('\r\n') + '\r\n';

  const escape = value => String(value ?? '').replace(/[&<>"']/g, mark => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[mark]);
  const anchor = (label, url) => url?.startsWith(secArchive) ? '<a href="' + escape(url) + '">' + escape(label) + '</a>' : escape(label);
  const htmlTable = (head, rows) => '<table><tr>' + head.map(cell => '<th>' + escape(cell) + '</th>').join('') + '</tr>' +
    rows.map(row => '<tr>' + row.map(cell => '<td>' + (cell?.html ?? escape(cell)) + '</td>').join('') + '</tr>').join('') + '</table>';

  const scenarioSummary = state => Object.entries(state.results).map(([name, result]) =>
    [scenarioNames[name], percent(result.cagr), money(result.ev), perShare(result.target), percent(result.upside)]);

  const bridgeRows = state => state.bridge.map(step => [step.label, money(step.value), perShare(step.perShare)]);

  function pitchHTML(state) {
    const {base, implied, parts, thesis, selected, rates} = state;
    const cited = keys => {
      const list = base.sources.filter(source => keys.includes(source.key));
      return '<p class="src">SEC sources: ' + list.map(source =>
        anchor(source.label + ' ' + source.period + ' ' + money(source.value) + (source.basis === 'reported' ? '' : ' (' + source.basis.replaceAll('_', ' ') + ')'), source.url)).join(' · ') + '</p>';
    };
    const history = [['3-year historical CAGR', base.cagr3], ['5-year historical CAGR', base.cagr5]].map(([label, cagr]) => [label,
      cagr ? {html: escape(percent(cagr.value)) + ' (' + anchor(cagr.first.period, cagr.first.url) + ' to ' + anchor(cagr.last.period, cagr.last.url) + ')'} : '—']);
    const guidance = state.guidance.length ? htmlTable(['Issuer guidance (8-K Exhibit 99.1), not consensus', 'Value'],
      state.guidance.map(row => [{html: anchor(row.label, row.url)}, guidanceText(row)])) : '<p>No revenue-related issuer guidance was captured.</p>';
    const inputs = base.missing.map(reason => '<p>' + escape(reason) + '</p>').join('') +
      (base.netDebtInput ? '<p>Net debt of ' + escape(money(base.netDebt)) + ' is your input, not a filed figure.</p>' : '') +
      (base.cover ? '<p class="src">Cover-page shares: ' + anchor(base.cover.value.toLocaleString('en-US') + ' at ' + base.cover.date, base.cover.url) + '</p>' : '');
    const slide = (title, body) => '<section><h1>' + escape(state.company) + ' (' + escape(state.ticker) + ') · ' + escape(title) + '</h1>' + body + '</section>';
    const expectations = slide('Market Expectations',
      (implied.growth === undefined ? '<p class="lead">Market-implied growth is blank: ' + escape(implied.reason) + '</p>' :
        '<p class="lead">The price implies ' + escape(percent(implied.growth)) + ' revenue CAGR for 5 years at ' + escape(percent(state.margin.value)) + ' unlevered cash margin.</p>') +
      htmlTable(['Measure', 'Value'], [['Last IEX trade ' + base.priceDate, perShare(base.price)], ['Enterprise value', money(base.ev)],
        ['WACC / terminal growth / tax', [rates.wacc, rates.terminal, rates.tax].map(percent).join(' / ')], ...history]) + inputs + guidance +
      (state.matrix ? '<h2>Implied CAGR: WACC (rows) × terminal growth</h2>' + htmlTable(['', ...state.matrix.terminals.map(percent)],
        state.matrix.cells.map((row, i) => [percent(state.matrix.waccs[i]), ...row.map(percent)])) : '') +
      cited(['total_debt', 'cash', 'free_cash_flow', 'operating_income', 'interest_expense']) +
      '<p class="src">Price is the IEX last eligible trade, not a consolidated close. Data provided for free by IEX.</p>');
    const forecast = thesis.forecast || [];
    const thesisSlide = slide('Thesis (' + scenarioNames[selected] + ')',
      '<p class="lead">' + (thesis.target !== null && thesis.target !== undefined ? 'DCF value ' + escape(perShare(thesis.target)) + ' per share' +
        (thesis.upside === null ? '' : ', ' + escape(percent(thesis.upside)) + ' versus the last IEX trade') + '.' : escape(thesis.reason)) + '</p>' +
      (state.thesisText ? '<p>' + escape(state.thesisText) + '</p>' : '') +
      htmlTable(['Scenario', '5-year CAGR', 'Enterprise value', 'Target price', 'Upside'], scenarioSummary(state)) +
      (forecast.length ? htmlTable(['Forecast', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5'], [['Revenue', 'revenue'], ['Gross profit', 'gross'], ['EBIT', 'ebit'],
        ['D&A', 'da'], ['CapEx', 'capex'], ['Change in NWC', 'change'], ['Unlevered FCF', 'ufcf']]
        .map(([label, key]) => [label, ...forecast.map(row => money(row[key]))])) : '') +
      (state.bridge ? '<h2>Market-implied to your thesis</h2>' + htmlTable(['Step', 'Enterprise value', 'Per share'], bridgeRows(state)) : '') +
      cited(['operating_income', 'depreciation', 'capex', 'income_tax', 'pretax_income']));
    const annual = base.annualRevenue;
    const build = slide('Revenue Build',
      htmlTable(['Fiscal year ended', ...annual.map(cell => cell.period)], [['Revenue', ...annual.map(cell => ({html: anchor(money(cell.value), cell.url)}))]]) +
      (parts.rows.length ? htmlTable([parts.axis + ' (latest fiscal year)', 'Revenue', 'Share', 'Growth', 'Year 1', 'Year 5'],
        parts.rows.map((part, i) => [{html: anchor(part.name, part.url)}, money(part.value), percent(part.share), percent(part.growth),
          money(thesis.segments?.[i]?.[0]), money(thesis.segments?.[i]?.[4])])) : '<p>' + escape(parts.reason) + '</p>') +
      (forecast.length ? htmlTable(['Forecast', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5'], [['Revenue', ...forecast.map(row => money(row.revenue))],
        ['Growth', ...forecast.map(row => percent(row.growth))]]) : '') + cited(['revenue']));
    return '<!doctype html><html lang="en"><meta charset="utf-8"><title>' + escape(state.ticker) + ' · 3-slide pitch</title><style>' +
      '@page{size:A4 landscape;margin:10mm}body{font:12px/1.4 system-ui,sans-serif;margin:0 auto;max-width:1000px;color:#111}' +
      'section{break-after:page;padding:16px 0;border-bottom:1px solid #ccc}section:last-of-type{break-after:auto;border:0}h1{font-size:18px}h2{font-size:13px}' +
      '.lead{font-size:15px;font-weight:600}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border-bottom:1px solid #ddd;padding:3px 6px;text-align:left}' +
      '.src{font-size:8px;color:#555}a{color:#1d4f91}</style>' + expectations + thesisSlide + build + '</html>';
  }

  function render(panel, context, ui) {
    const {elem, scrollTable, download} = ui;
    const {model, drivers, market} = context;
    const filed = baseline(model, market, context);
    let base = filed;
    const parts = segments(model, drivers);
    const rates = {wacc: 0.09, terminal: 0.025, tax: base.tax.value};
    let scenarios = presets(base, parts, rates.terminal), selected = 'base', basis = 'fcf', thesisText = '', state;
    const guidance = guidanceRows(drivers);
    const section = title => {
      const element = elem('section', undefined, 'driver-context');
      element.append(elem('h3', title));
      panel.append(element);
      return element;
    };
    const small = value => elem('p', value, 'small');
    const metrics = entries => {
      const list = elem('dl', undefined, 'result-metrics');
      for (const [label, value] of entries) {
        const item = elem('div'); item.append(elem('dt', label), elem('dd', value)); list.append(item);
      }
      return list;
    };
    const field = (label, value, onchange, bare) => {
      const wrap = !bare && elem('label', label, 'model-field'), input = elem('input');
      input.type = 'number'; input.step = '0.1'; input.value = finite(value) ? String(Math.round(value * 1000) / 10) : '';
      input.setAttribute('aria-label', label);
      input.addEventListener('change', () => onchange(input.value === '' ? null : Number(input.value) / 100, input));
      if (bare) return input;
      wrap.append(input);
      return wrap;
    };
    const toggles = (labels, current, onpick) => {
      const group = elem('div', undefined, 'period-controls');
      const buttons = Object.entries(labels).map(([key, label]) => {
        const button = elem('button', label); button.type = 'button';
        button.setAttribute('aria-pressed', String(key === current));
        button.addEventListener('click', () => {
          buttons.forEach(other => other.setAttribute('aria-pressed', String(other === button)));
          onpick(key);
        });
        group.append(button);
        return button;
      });
      return group;
    };

    const reverse = section('Market expectations · reverse DCF');
    const controls = elem('div', undefined, 'model-controls'), marketOutput = elem('div');
    controls.append(
      field('WACC %', rates.wacc, value => { rates.wacc = value; update(); }),
      field('Terminal growth %', rates.terminal, value => { rates.terminal = value; update(); }),
      field('Tax rate % (10–35)', rates.tax, (value, input) => {
        rates.tax = value === null ? base.tax.value : clampTax(value);
        input.value = String(Math.round(rates.tax * 1000) / 10); update();
      }));
    reverse.append(controls, small(base.tax.note + '.'), toggles({fcf: 'FCF margin', ebit: 'EBIT margin'}, basis, key => { basis = key; update(); }), marketOutput);
    if (model && filed.netDebt === null) {
      const wrap = elem('label', 'Net debt $M (your input)', 'model-field'), input = elem('input');
      input.type = 'number'; input.setAttribute('aria-label', 'Net debt in millions, your input');
      input.addEventListener('change', () => {
        base = withNetDebt(filed, input.value === '' ? null : Number(input.value) * 1e6); update();
      });
      wrap.append(input);
      controls.append(wrap);
    }

    const thesisSection = section('Variant thesis · five-year forecast');
    const gridWrap = elem('div'), thesisOutput = elem('div');
    const view = elem('textarea', undefined, 'model-view');
    view.rows = 3; view.placeholder = 'Where do you differ from the market, and why?'; view.setAttribute('aria-label', 'Your variant view');
    view.addEventListener('input', () => { thesisText = view.value; });
    const reset = elem('button', 'Reset presets', 'download'); reset.type = 'button';
    reset.addEventListener('click', () => { scenarios = presets(base, parts, rates.terminal ?? 0.025); grid(); update(); });
    thesisSection.append(toggles(scenarioNames, selected, key => { selected = key; grid(); update(); }),
      small('Presets start from trailing results and fade growth to terminal growth. Bear and Bull move growth ∓3 points and margins ∓2 points. Edit any cell.'),
      parts.rows.length ? small('Revenue rolls up from the ' + parts.axis.toLowerCase() + ' breakdown tagged in the latest 10-K.') : small(parts.reason),
      gridWrap, reset, thesisOutput, view);

    function grid() {
      const scenario = scenarios[selected];
      const inputRow = (label, values) => [label, ...values.map((value, i) => [field(label + ' Y' + (i + 1) + ' %', value, next => { values[i] = next; update(); }, true)])];
      const rows = [
        ...(parts.rows.length ? parts.rows.map((part, i) => inputRow(part.name + ' growth', scenario.segments[i])) : [inputRow(driverLabels.growth, scenario.growth)]),
        ...['gross', 'ebit', 'da', 'capex', 'nwc'].map(key => inputRow(driverLabels[key], scenario[key])),
      ];
      const table = scrollTable(scenarioNames[selected] + ' inputs (%)', ['Driver', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5'], rows);
      table.className += ' model-grid';
      gridWrap.replaceChildren(table);
      if (base.nwc === null) gridWrap.append(small('Working capital is not tagged: NWC is set to 0 (no cash effect) until you edit it.'));
    }

    function update() {
      state = evaluate({base, parts, scenarios, rates, basis, selected, guidance, thesisText,
        company: context.company, ticker: context.ticker});
      const {implied, margin, matrix, thesis} = state;
      marketOutput.replaceChildren(metrics([
        ['Market-implied 5Y revenue CAGR', percent(implied.growth)], ['3Y historical CAGR', percent(base.cagr3?.value)],
        ['5Y historical CAGR', percent(base.cagr5?.value)], ['Enterprise value', money(base.ev)],
        ['Unlevered cash margin (TTM)', percent(margin.value)], ['Trailing revenue', money(base.revenue)]]));
      if (implied.reason) marketOutput.append(small('Implied growth is blank. ' + implied.reason));
      for (const reason of base.missing) marketOutput.append(small(reason));
      if (base.netDebtInput) marketOutput.append(small('Net debt is your input, not a filed figure.'));
      if (margin.note) marketOutput.append(small(margin.note + '. EV is last IEX trade × cover-page shares + debt − cash.'));
      if (guidance.length) marketOutput.append(scrollTable('Latest issuer guidance (8-K Exhibit 99.1) · not consensus', ['Item', 'Source', 'Guidance'],
        guidance.map(row => [row.label, [ui.link('8-K ' + row.filed, row.url)], guidanceText(row)])));
      else marketOutput.append(small('No revenue-related issuer guidance was captured from the latest release.'));
      if (matrix) marketOutput.append(scrollTable('Implied 5Y CAGR · WACC (rows) × terminal growth', ['WACC', ...matrix.terminals.map(percent)],
        matrix.cells.map((row, i) => [percent(matrix.waccs[i]), ...row.map(percent)])));

      thesisOutput.replaceChildren();
      if (thesis.forecast) {
        thesisOutput.append(scrollTable(scenarioNames[selected] + ' forecast', ['USD', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5'],
          [['Revenue', 'revenue'], ['Gross profit', 'gross'], ['EBIT', 'ebit'], ['D&A', 'da'], ['CapEx', 'capex'], ['Change in NWC', 'change'], ['Unlevered FCF', 'ufcf']]
            .map(([label, key]) => [label, ...thesis.forecast.map(row => money(row[key]))])));
      }
      if (thesis.reason) thesisOutput.append(small(thesis.reason));
      thesisOutput.append(elem('h3', 'Market-implied vs your thesis'), metrics([
        ['Revenue CAGR: market', percent(implied.growth)], ['Revenue CAGR: yours', percent(thesis.cagr)],
        ['Cash margin: market', percent(margin.value)], ['Cash margin: yours', percent(thesis.margin)],
        ['Last IEX trade', perShare(base.price)], ['Target price (DCF)', perShare(thesis.target)],
        ['Upside / downside', percent(thesis.upside)], ['Your enterprise value', money(thesis.ev)]]));
      if (state.bridge) thesisOutput.append(scrollTable('Value bridge', ['Step', 'Enterprise value', 'Per share'], bridgeRows(state)));
      thesisOutput.append(scrollTable('Scenarios', ['Scenario', '5Y CAGR', 'Enterprise value', 'Target price', 'Upside'], scenarioSummary(state)));
    }

    const exports = section('Export');
    const exportButton = (label, name, type, make) => {
      const button = elem('button', label, 'download'); button.type = 'button';
      button.addEventListener('click', () => { state.thesisText = thesisText; download(name, type, make(state)); });
      return button;
    };
    const stem = context.ticker.replace(/[^\w.-]/g, '_');
    exports.append(exportButton('Download model (CSV with formulas)', stem + '-quartermark-model.csv', 'text/csv;charset=utf-8', s => workbookCSV(workbookRows(s))),
      exportButton('Download 3-slide pitch', stem + '-quartermark-pitch.html', 'text/html;charset=utf-8', pitchHTML),
      small('Open the pitch in a browser and print to PDF. Historical figures link to their SEC filings.'));
    grid();
    update();
  }

  return {baseline, cashMargin, discount, impliedGrowth, sensitivity, segments, presets, project, bridge, guidanceRows, evaluate,
    workbookRows, workbookCSV, pitchHTML, revenueCagr, trace, withNetDebt, render};
})();

if (typeof module !== 'undefined' && module.exports && typeof searchPrefix === 'undefined') module.exports = QuartermarkModel;
// Instant SEC + IEX peer comparison tables, summary statistics, and CSV export.
const QuartermarkPeers = (() => {
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const compact = new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 1});
  const money = value => !finite(value) ? '—' : (value < 0 ? '−$' : '$') + compact.format(Math.abs(value));
  const multiple = value => finite(value) ? value.toFixed(1) + '×' : '—';
  const percent = value => finite(value) ? (100 * value).toFixed(1) + '%' : '—';
  const signedPercent = value => !finite(value) ? '—' : (value > 0 ? '+' : value < 0 ? '−' : '') + (100 * Math.abs(value)).toFixed(1) + '%';
  const signedPoints = value => !finite(value) ? '—' : (value > 0 ? '+' : value < 0 ? '−' : '') + (100 * Math.abs(value)).toFixed(1) + ' pp';

  const columns = [
    {key: 'market_cap', label: 'Mkt cap', format: money, kind: 'money'},
    {key: 'ev', label: 'EV', format: money, kind: 'money'},
    {key: 'ev_rev', label: 'EV / Rev', format: multiple, kind: 'multiple'},
    {key: 'ev_ebitda', label: 'EV / EBITDA', format: multiple, kind: 'multiple'},
    {key: 'pe', label: 'P / E', format: multiple, kind: 'multiple'},
    {key: 'fcf_yield', label: 'FCF yield', format: percent, kind: 'rate'},
    {key: 'gross_margin', label: 'Gross', format: percent, kind: 'rate'},
    {key: 'ebit_margin', label: 'EBIT', format: percent, kind: 'rate'},
    {key: 'ebitda_margin', label: 'EBITDA', format: percent, kind: 'rate'},
    {key: 'rev_growth', label: 'Rev YoY', format: percent, kind: 'rate'},
    {key: 'rev_cagr_3y', label: '3Y CAGR', format: percent, kind: 'rate'},
  ];

  const statKeys = columns.map(col => col.key);

  function metricScore(row) {
    let count = 0;
    for (const key of ['ev_rev', 'ev_ebitda', 'pe', 'gross_margin', 'ebit_margin', 'rev_growth']) {
      if (finite(row[key])) count++;
    }
    return count;
  }

  function sizeDistance(target, peer) {
    if (target && finite(target.market_cap) && target.market_cap > 0 && finite(peer.market_cap) && peer.market_cap > 0) {
      return Math.abs(Math.log(peer.market_cap / target.market_cap));
    }
    if (target && finite(target.revenue) && target.revenue > 0 && finite(peer.revenue) && peer.revenue > 0) {
      return Math.abs(Math.log(peer.revenue / target.revenue)) + 0.5;
    }
    return Infinity;
  }

  // Select peers from the 2-digit SIC shard: prefer 4-digit SIC, broadening to 3-digit then 2-digit if fewer than 4 peers.
  function selectPeers(companies, targetCik, sic, descriptions = {}, limit = 10) {
    const target = companies.find(row => row.cik === targetCik) || null;
    const others = companies.filter(row => row.cik !== targetCik);
    let tier = 'sic4';
    let pool = sic ? others.filter(row => row.sic === sic) : [];
    let label = sic ? 'SIC ' + sic + (descriptions[sic] ? ' · ' + descriptions[sic] : '') : 'Custom peer set';
    if (sic && pool.length < 4) {
      const sic3 = others.filter(row => row.sic.slice(0, 3) === sic.slice(0, 3));
      if (sic3.length > pool.length) {
        pool = sic3;
        tier = 'sic3';
        label = 'SIC ' + sic.slice(0, 3) + 'x industry group (broadened from SIC ' + sic + ')';
      }
    }
    if (sic && pool.length < 4) {
      if (others.length > pool.length) {
        pool = others;
        tier = 'sic2';
        label = 'SIC ' + sic.slice(0, 2) + 'xx major group (broadened from SIC ' + sic + ')';
      }
    }

    const ranked = [...pool].sort((a, b) => {
      const aHas = metricScore(a) > 0 ? 0 : 1;
      const bHas = metricScore(b) > 0 ? 0 : 1;
      if (aHas !== bHas) return aHas - bHas;
      const da = sizeDistance(target, a), db = sizeDistance(target, b);
      if (da !== db) return da - db;
      const sa = finite(a.market_cap) ? a.market_cap : (finite(a.revenue) ? a.revenue : -1);
      const sb = finite(b.market_cap) ? b.market_cap : (finite(b.revenue) ? b.revenue : -1);
      if (sa !== sb) return sb - sa;
      return a.ticker.localeCompare(b.ticker);
    });

    return {
      target,
      allPeers: ranked,
      peers: limit > 0 ? ranked.slice(0, limit) : ranked,
      tier,
      label,
    };
  }

  function medianOf(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function meanOf(values) {
    if (!values.length) return null;
    return values.reduce((acc, v) => acc + v, 0) / values.length;
  }

  function peerStats(peers) {
    const med = {}, avg = {};
    for (const key of statKeys) {
      const values = peers.map(row => row[key]).filter(finite);
      med[key] = medianOf(values);
      avg[key] = meanOf(values);
    }
    return {median: med, mean: avg};
  }

  function targetVsMedian(target, med) {
    const spread = {};
    for (const col of columns) {
      const t = target?.[col.key], m = med?.[col.key];
      if (!finite(t) || !finite(m)) {
        spread[col.key] = null;
      } else if (col.kind === 'rate') {
        spread[col.key] = t - m;
      } else if (m > 0) {
        spread[col.key] = t / m - 1;
      } else {
        spread[col.key] = null;
      }
    }
    return spread;
  }

  function sortPeers(peers, key, dir = 'desc') {
    if (!key) return [...peers];
    const sign = dir === 'asc' ? 1 : -1;
    return [...peers].sort((a, b) => {
      const av = a[key], bv = b[key];
      const af = finite(av), bf = finite(bv);
      if (af !== bf) return af ? -1 : 1;
      if (af && bf && av !== bv) return (av - bv) * sign;
      return a.ticker.localeCompare(b.ticker);
    });
  }

  function peersCsvRows(target, peers, stats, spread, meta) {
    const headers = ['Role', 'Ticker', 'Company', 'Exchange', 'SIC', 'As of', 'Last IEX trade',
      ...columns.map(col => col.label)];
    const rowOf = (role, rec) => [
      role, rec.ticker || '', rec.name || '', rec.exchange || '', rec.sic || '', rec.as_of || '',
      finite(rec.price) ? rec.price : '',
      ...columns.map(col => finite(rec[col.key]) ? rec[col.key] : ''),
    ];
    const summaryRow = (role, values) => [
      role, '', '', '', '', '', '',
      ...columns.map(col => finite(values?.[col.key]) ? values[col.key] : ''),
    ];
    const rows = [headers];
    if (target) rows.push(rowOf('Target', target));
    for (const peer of peers) rows.push(rowOf('Peer', peer));
    rows.push(summaryRow('Peer median', stats.median));
    rows.push(summaryRow('Peer mean', stats.mean));
    if (target) rows.push(summaryRow('Target vs median', spread));
    if (meta?.label) rows.push(['Peer group', meta.label]);
    if (meta?.attribution) rows.push(['Attribution', meta.attribution]);
    return rows;
  }

  function formatSpread(col, value) {
    if (!finite(value)) return '—';
    return col.kind === 'rate' ? signedPoints(value) : signedPercent(value);
  }

  function render(panel, state, helpers) {
    const {elem, link, download, csvText, date, iexAttribution, iexTerms, iexScope, loadIndex, loadPeerShard, selectCompany, peersIndex} = helpers;
    const {cik, ticker, companyName, sic, shard} = state;

    const selected = selectPeers(shard?.companies || [], cik, sic, peersIndex?.sics || {}, 10);
    const target = selected.target;
    const defaultTop = selected.peers;
    const allDefault = selected.allPeers;

    let showAll = false;
    let added = [];
    let removed = new Set();
    let sortKey = null;
    let sortDir = 'desc';
    let noteText = '';

    const section = elem('section', undefined, 'driver-context peer-comps');
    panel.replaceChildren(section);

    function activePeers() {
      const base = showAll ? allDefault : defaultTop;
      const list = [];
      const seen = new Set(target ? [target.cik] : [cik]);
      for (const peer of [...base, ...added]) {
        if (seen.has(peer.cik) || removed.has(peer.cik)) continue;
        seen.add(peer.cik);
        list.push(peer);
      }
      return sortKey ? sortPeers(list, sortKey, sortDir) : list;
    }

    function isCustomized() {
      return added.length > 0 || removed.size > 0;
    }

    async function handleAdd(input, statusEl) {
      const raw = input.value.trim().toUpperCase();
      if (!raw) return;
      statusEl.textContent = 'Looking up ' + raw + '…';
      try {
        const indexRows = await loadIndex();
        const match = indexRows.find(row => row[0].toUpperCase() === raw);
        if (!match) {
          statusEl.textContent = raw + ' is not in the SEC company index.';
          return;
        }
        const peerCik = match[2];
        if (peerCik === cik) {
          statusEl.textContent = raw + ' is already the target company.';
          return;
        }
        const peerSic = peersIndex?.by_cik?.[peerCik];
        if (!peerSic) {
          statusEl.textContent = raw + ' has no published peer comparison metrics.';
          return;
        }
        const peerShard = await loadPeerShard(peerSic.slice(0, 2));
        const record = peerShard.companies.find(row => row.cik === peerCik);
        if (!record) {
          statusEl.textContent = raw + ' has no published peer comparison metrics.';
          return;
        }
        removed.delete(peerCik);
        if (!added.some(row => row.cik === peerCik) && !(showAll ? allDefault : defaultTop).some(row => row.cik === peerCik)) {
          added.push(record);
        }
        input.value = '';
        noteText = 'Added ' + record.ticker + ' (' + record.name + ').';
        draw();
      } catch {
        statusEl.textContent = 'Could not load data for ' + raw + '.';
      }
    }

    function draw() {
      section.replaceChildren();
      const peers = activePeers();
      const stats = peerStats(peers);
      const spread = targetVsMedian(target, stats.median);

      section.append(elem('h3', 'Peer comparison · ' + selected.label));
      const metaParts = [
        peers.length + ' peer' + (peers.length === 1 ? '' : 's') +
          (!isCustomized() && allDefault.length > peers.length ? ' (closest ' + peers.length + ' of ' + allDefault.length + ' by size)' : ''),
        peersIndex?.price_through ? 'IEX prices through ' + date(peersIndex.price_through) : '',
      ].filter(Boolean);
      section.append(elem('p', metaParts.join(' · '), 'small'));

      // Controls bar: size toggle, inline add-peer, reset, CSV export.
      const controls = elem('div', undefined, 'peer-controls');
      if (allDefault.length > 10) {
        const toggleBtn = elem('button', showAll ? 'Top 10 by size' : 'Show all ' + allDefault.length + ' peers');
        toggleBtn.type = 'button';
        toggleBtn.addEventListener('click', () => { showAll = !showAll; draw(); });
        controls.append(toggleBtn);
      }

      const addForm = elem('form', undefined, 'peer-add');
      const addInput = elem('input');
      addInput.type = 'text';
      addInput.placeholder = 'Add ticker (e.g. AMD)';
      addInput.setAttribute('aria-label', 'Add peer ticker');
      addInput.autocomplete = 'off';
      addInput.spellcheck = false;
      const addBtn = elem('button', 'Add peer');
      addBtn.type = 'submit';
      addForm.append(addInput, addBtn);
      const addStatus = elem('p', noteText, 'small peer-status');
      addStatus.setAttribute('role', 'status');
      addForm.addEventListener('submit', event => {
        event.preventDefault();
        noteText = '';
        handleAdd(addInput, addStatus);
      });
      controls.append(addForm);

      if (isCustomized()) {
        const resetBtn = elem('button', 'Reset peers');
        resetBtn.type = 'button';
        resetBtn.addEventListener('click', () => {
          added = [];
          removed = new Set();
          noteText = '';
          draw();
        });
        controls.append(resetBtn);
      }

      const csvBtn = elem('button', 'Download Comps CSV');
      csvBtn.type = 'button';
      csvBtn.addEventListener('click', () => {
        const rows = peersCsvRows(target, peers, stats, spread, {label: selected.label, attribution: iexAttribution});
        download('quartermark-' + ticker.toLowerCase() + '-peers.csv', 'text/csv;charset=utf-8', csvText(rows));
      });
      controls.append(csvBtn);
      section.append(controls, addStatus);

      if (!target && !peers.length) {
        section.append(elem('p', 'No SEC industry peers with comparable financial metrics were found for ' + companyName + '. Add tickers above to build a custom comp table.', 'small'));
      } else {
        const wrap = elem('div', undefined, 'table-scroll research-table peer-table');
        wrap.tabIndex = 0;
        wrap.setAttribute('role', 'region');
        wrap.setAttribute('aria-label', 'Peer comparison table');
        const table = elem('table');
        table.createCaption().textContent = 'Trailing 4-quarter multiples, margins, and growth · click column headers to sort';

        const headRow = table.createTHead().insertRow();
        const coHead = elem('th', 'Company');
        coHead.scope = 'col';
        headRow.append(coHead);
        for (const col of columns) {
          const th = elem('th');
          th.scope = 'col';
          const btn = elem('button', col.label + (sortKey === col.key ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''), 'peer-sort');
          btn.type = 'button';
          if (sortKey === col.key) th.setAttribute('aria-sort', sortDir === 'desc' ? 'descending' : 'ascending');
          btn.addEventListener('click', () => {
            if (sortKey === col.key) sortDir = sortDir === 'desc' ? 'asc' : 'desc';
            else { sortKey = col.key; sortDir = 'desc'; }
            draw();
          });
          th.append(btn);
          headRow.append(th);
        }

        const body = table.createTBody();

        function appendCompanyRow(rec, isTarget) {
          const tr = body.insertRow();
          if (isTarget) tr.className = 'peer-target';
          const th = elem('th');
          th.scope = 'row';
          if (isTarget) {
            th.append(elem('strong', rec.ticker), elem('small', rec.name + ' · Target'));
          } else {
            const base = typeof location !== 'undefined' ? location.pathname : '/';
            const href = base + '?' + new URLSearchParams({q: rec.ticker, cik: rec.cik, ticker: rec.ticker});
            const anchor = link(rec.ticker, href);
            anchor.addEventListener('click', event => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              selectCompany(anchor);
            });
            const removeBtn = elem('button', '×', 'peer-remove');
            removeBtn.type = 'button';
            removeBtn.title = 'Remove ' + rec.ticker + ' from peers';
            removeBtn.setAttribute('aria-label', 'Remove ' + rec.ticker + ' from peers');
            removeBtn.addEventListener('click', () => {
              removed.add(rec.cik);
              noteText = 'Removed ' + rec.ticker + '.';
              draw();
            });
            const topLine = elem('span', undefined, 'peer-name-row');
            topLine.append(anchor, removeBtn);
            th.append(topLine, elem('small', rec.name));
          }
          tr.append(th);
          for (const col of columns) {
            const td = tr.insertCell();
            td.textContent = col.format(rec[col.key]);
          }
        }

        if (target) appendCompanyRow(target, true);
        for (const peer of peers) appendCompanyRow(peer, false);

        function appendSummaryRow(label, values, formatter, cls) {
          const tr = body.insertRow();
          tr.className = cls;
          const th = elem('th', label);
          th.scope = 'row';
          tr.append(th);
          for (const col of columns) {
            const td = tr.insertCell();
            td.textContent = formatter(col, values[col.key]);
          }
        }

        if (peers.length) {
          appendSummaryRow('Peer median', stats.median, (col, v) => col.format(v), 'total-row peer-summary');
          appendSummaryRow('Peer mean', stats.mean, (col, v) => col.format(v), 'peer-summary');
          if (target) {
            appendSummaryRow('Target vs. median', spread, (col, v) => formatSpread(col, v), 'peer-summary peer-spread');
          }
        }

        wrap.append(table);
        section.append(wrap);
      }

      section.append(
        elem('p', 'Peers are matched by SEC 4-digit SIC (broadened to 3- or 2-digit SIC when fewer than 4 direct peers exist) and ranked by size proximity. Multiples use the last eligible IEX trade × cover-page shares and trailing 4-quarter USD SEC Company Facts; 20-F filers, multi-class listings, and missing inputs stay blank (—). Peer medians and means exclude the target company.', 'small'),
        elem('p', iexScope, 'small'),
      );
      const attribution = elem('p', undefined, 'small');
      attribution.append(link(iexAttribution, iexTerms));
      section.append(attribution);
    }

    draw();
  }

  const api = {columns, selectPeers, peerStats, targetVsMedian, sortPeers, peersCsvRows, render};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
// Read the existing published SEC API only when a reader searches.
(() => {
  const metrics = ['Revenue', 'Operating income', 'Net income', 'Diluted EPS'];
  const normalize = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  function rankedCompanies(rows, value) {
    const term = normalize(value);
    if (!term) return [];
    const terms = term.split(' ');
    const matches = new Map();
    for (const row of rows) {
      const [ticker, name, cik] = row;
      const symbol = normalize(ticker), title = normalize(name);
      const rank = symbol === term ? 0 : title === term ? 1 : symbol.startsWith(term) ? 2 :
        title.startsWith(term) ? 3 : terms.every(part => (title + ' ' + symbol).includes(part)) ? 4 : 5;
      if (rank < (matches.get(cik)?.rank ?? 5)) matches.set(cik, {row, rank});
    }
    const found = [...matches.values()];
    return (found.some(match => match.rank === 0) ? found.filter(match => match.rank < 4) : found)
      .sort((a, b) => a.rank - b.rank || a.row[1].localeCompare(b.row[1])).map(match => match.row);
  }

  const daysBetween = (later, earlier) => (Date.parse(later) - Date.parse(earlier)) / 86400000;

  // Some year-end filings tag the full-year figure as a quarter. When a quarterly
  // value equals the full year and earlier quarters were not zero, it is not a quarter.
  function quarterValues(data, end, values) {
    const annual = (data.history?.Annual || []).find(row => row[0] === end)?.[1];
    if (!annual) return values;
    const earlier = (data.history?.Quarter || []).filter(row => daysBetween(end, row[0]) > 0 && daysBetween(end, row[0]) < 300);
    const mislabelled = metrics.filter(metric => values[metric] && annual[metric] && values[metric][0] !== 0 &&
      values[metric][0] === annual[metric][0] && earlier.some(row => row[1][metric]?.[0]));
    return mislabelled.length ? Object.fromEntries(Object.entries(values).filter(([metric]) => !mislabelled.includes(metric))) : values;
  }

  function periods(data, kind) {
    return (data.history?.[kind] || []).map(([end, values, ...rest]) => [end, kind === 'Quarter' ? quarterValues(data, end, values) : values, ...rest])
      .filter(row => Object.keys(row[1]).length).sort((a, b) => b[0].localeCompare(a[0]));
  }

  // Year-end quarters that filers leave out of XBRL. They are named, never estimated:
  // full year minus nine months is wrong whenever the full year was restated.
  function unreportedQuarters(data) {
    const rows = periods(data, 'Quarter');
    if (!rows.length) return [];
    return periods(data, 'Annual').map(row => row[0]).filter(end => end > rows.at(-1)[0] && end < rows[0][0] &&
      !rows.some(row => Math.abs(daysBetween(row[0], end)) < 20));
  }

  // Growth needs the same accounting concept and unit a year apart, and a positive base.
  function yearOnYear(data, kind, end, metric) {
    const rows = periods(data, kind), now = rows.find(row => row[0] === end)?.[1][metric];
    // A fifth item is the year-earlier value restated in the same filing: like for like.
    if (typeof now?.[4] === 'number') return now[4] > 0 ? 100 * (now[0] / now[4] - 1) : null;
    const prior = rows.find(row => Math.abs(daysBetween(end, row[0]) - 365) <= 10)?.[1][metric];
    if (!now || !prior || now[1] !== prior[1] || now[2] !== prior[2] || !(prior[0] > 0)) return null;
    return 100 * (now[0] / prior[0] - 1);
  }

  function latestPeriod(data) {
    const candidates = [];
    for (const kind of ['Quarter', 'Annual']) {
      const latest = periods(data, kind)[0];
      if (latest) candidates.push({kind, end: latest[0], values: latest[1]});
    }
    return candidates.sort((a, b) => b.end.localeCompare(a.end))[0] || null;
  }

  function validDate(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  }

  function eventRows(payload, cik = null) {
    if (payload?.schema_version !== 1 || !validDate(payload.since) || !validDate(payload.through) || payload.since > payload.through) {
      throw new Error('Unsupported event snapshot');
    }
    const rows = cik ? payload.companies?.[cik] : payload.events;
    if (!Array.isArray(rows)) throw new Error('Missing event snapshot');
    const seen = new Set();
    return rows.filter(row => {
      if (typeof row.id !== 'string' || typeof row.title !== 'string' || !validDate(row.date) ||
          row.date < payload.since || row.date > payload.through || row.cik !== cik ||
          row.kind !== (cik ? 'sec_filing' : 'macro') ||
          !(row.time_precision === 'date' && row.timestamp === null ||
            row.time_precision === 'timestamp' && typeof row.timestamp === 'string' &&
            /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(row.timestamp) && Number.isFinite(Date.parse(row.timestamp)))) {
        throw new Error('Invalid event metadata');
      }
      const source = new URL(row.source_url);
      const expectedPath = cik ? new RegExp('^/Archives/edgar/data/' + Number(cik) + '/[0-9]{18}/[\\w.-]+\\.html?$','i') :
        /^\/news\/\d{4}\/personal-income-and-outlays-(january|february|march|april|may|june|july|august|september|october|november|december)-\d{4}$/;
      if (source.protocol !== 'https:' || source.hostname !== (cik ? 'www.sec.gov' : 'www.bea.gov') ||
          source.port || source.username || source.password || source.search || source.hash || !expectedPath.test(source.pathname)) {
        throw new Error('Unsupported event source');
      }
      if (seen.has(row.id)) return false;
      seen.add(row.id); return true;
    }).sort((a, b) => b.date.localeCompare(a.date) || (b.timestamp || '').localeCompare(a.timestamp || '') || a.id.localeCompare(b.id));
  }

  const iexAttribution = 'Data provided for free by IEX. By accessing or using IEX Historical Data, you agree to the IEX Historical Data Terms of Use.';
  const iexTerms = 'https://www.iex.io/legal/hist-data-terms';
  const iexCatalog = 'https://marketdata.iex.io/equities/pcaps/index.html';
  const awareTime = value => typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));

  function priceData(payload, cik, ticker) {
    if (payload?.schema_version !== 1 || payload.provider !== 'iex_hist' || payload.basis_id !== 'iex_last_eligible_unadjusted_v1' ||
        payload.attribution !== iexAttribution || payload.terms_url !== iexTerms || payload.catalog_url !== iexCatalog ||
        !validDate(payload.since) || !validDate(payload.through) || payload.since > payload.through || !awareTime(payload.source_snapshot_at) ||
        !Array.isArray(payload.sessions) || !payload.sessions.length || !Array.isArray(payload.captures) || payload.captures.length !== payload.sessions.length ||
        payload.sessions[0] !== payload.since || payload.sessions.at(-1) !== payload.through ||
        payload.sessions.some((day, i) => !validDate(day) || i && day <= payload.sessions[i - 1]) ||
        !Array.isArray(payload.calendar_edges) || payload.calendar_edges.some(pair => !Array.isArray(pair) || pair.length !== 2 ||
          !pair.every(validDate) || pair[0] >= pair[1])) throw new Error('Unsupported IEX price snapshot');
    payload.captures.forEach((capture, i) => {
      const source = new URL(capture.source_url), day = payload.sessions[i];
      const expected = '/equities/pcaps/' + day.slice(0, 4) + '/' + day.slice(5, 7) + '/' + day.replaceAll('-', '') + '_IEXTP1_TOPS1.6.pcap.gz';
      if (capture.date !== day || source.origin !== 'https://marketdata.iex.io' || source.pathname !== expected || source.search || source.hash || source.username || source.password ||
          !/^[0-9a-f]{64}$/.test(capture.source_sha256) || !/^[0-9a-f]{64}$/.test(capture.decoder_source_sha256) || !awareTime(capture.collected_at)) throw new Error('Invalid IEX capture provenance');
    });
    const value = payload.companies?.[cik]?.[ticker];
    if (!value || value.symbol !== ticker || !Number.isInteger(value.observations) || value.observations < 0 || value.observations > payload.sessions.length ||
        !Number.isInteger(value.candidate_count) || value.candidate_count < 0 || value.candidate_count > Math.max(0, value.observations - 1) ||
        !Array.isArray(value.moves) || value.moves.length !== Math.min(5, value.candidate_count) ||
        !(value.event_sources?.sec_snapshot_at === null || awareTime(value.event_sources?.sec_snapshot_at)) ||
        !(value.event_sources?.macro_latest_at === null || awareTime(value.event_sources?.macro_latest_at))) throw new Error('Missing IEX ticker data');
    const windows = [];
    value.moves.forEach(move => {
      const expected = 100 * (move.price / move.previous_price - 1);
      if (move.cik !== cik || !payload.sessions.includes(move.date) || !payload.sessions.includes(move.previous_date) || move.previous_date >= move.date ||
          !payload.calendar_edges.some(pair => pair[0] === move.previous_date && pair[1] === move.date) ||
          payload.sessions.indexOf(move.date) !== payload.sessions.indexOf(move.previous_date) + 1 ||
          !awareTime(move.window_start) || !awareTime(move.window_end) || Date.parse(move.window_start) >= Date.parse(move.window_end) ||
          Date.parse(move.window_end) - Date.parse(move.window_start) > 10 * 86400000 ||
          ![move.price, move.previous_price].every(n => typeof n === 'number' && Number.isFinite(n) && n > 0) ||
          typeof move.return_pct !== 'number' || !Number.isFinite(move.return_pct) || Math.abs(expected - move.return_pct) > 1e-8 * Math.max(1, Math.abs(expected)) ||
          move.association !== 'temporal_only' || !Array.isArray(move.events) || move.events.some(e => !['sec_filing', 'macro'].includes(e.kind) ||
            e.timing !== (e.time_precision === 'date' ? 'date_only_overlap' : 'within_return_window'))) throw new Error('Invalid IEX daily move');
      const context = {schema_version: 1, since: payload.since, through: payload.through};
      eventRows({...context, companies: {[cik]: move.events.filter(e => e.kind === 'sec_filing')}}, cik);
      eventRows({...context, events: move.events.filter(e => e.kind === 'macro')});
      windows.push([Date.parse(move.window_start), Date.parse(move.window_end)]);
    });
    windows.sort((a, b) => a[0] - b[0]);
    if (windows.some((w, i) => i && windows[i - 1][1] > w[0])) throw new Error('Overlapping IEX return windows');
    return {...value, moves: [...value.moves].sort((a, b) => Math.abs(b.return_pct) - Math.abs(a.return_pct))};
  }

  // "Nothing found" is only true for time the sources actually cover.
  function eventCoverage(move, sources) {
    const end = Date.parse(move.window_end), covers = stamp => stamp !== null && Date.parse(stamp) >= end;
    return {sec: covers(sources.sec_snapshot_at), macro: covers(sources.macro_latest_at)};
  }

  // Prices are unadjusted, so a one-day doubling or halving may be a share split.
  const possibleSplit = move => move.price / move.previous_price >= 2 || move.price / move.previous_price <= 0.5;

  const iexScope = 'IEX data does not reflect trading activity on markets other than IEX. Reference only, not a basis for making trading decisions.';
  const transactionNames = {P: 'Open-market buy', S: 'Open-market sale', A: 'Grant or award', M: 'Exercise or conversion',
    F: 'Tax withholding', G: 'Gift', D: 'Sale to issuer', C: 'Conversion', X: 'Option exercise', J: 'Other'};
  const frequencies = {quarter: 'Quarterly', ytd: 'Year to date', annual: 'Annual'};
  const statementNames = {income: 'Income statement', cash_flow: 'Cash flow and free cash flow', balance_sheet: 'Balance sheet', shares: 'Share counts'};
  const basisLabels = {derived_q4: 'derived Q4', derived_from_ytd: 'from YTD'};
  const secArchive = 'https://www.sec.gov/Archives/edgar/data/';
  const days = (from, to) => (Date.parse(to) - Date.parse(from)) / 86400000;

  function companyModel(payload, cik) {
    if (payload?.schema_version !== 1 || !payload.companies) throw new Error('Unsupported research snapshot');
    const model = payload.companies[cik] || null;
    if (!model?.tags) return model;
    const expand = cell => cell && [cell[0], ...model.tags[cell[1]]];
    return {...model, lines: model.lines.map(line => ({...line,
      values: Object.fromEntries(Object.entries(line.values).map(([frequency, row]) => [frequency, row.map(expand)]))}))};
  }

  // 20-F cover pages count ordinary shares, which need not match the traded depositary share.
  const foreignAnnualFiler = model => model?.filings?.[model.cover_shares?.[2]]?.[0]?.startsWith('20-F') || false;

  function filingURL(model, accession) {
    const path = model.filings?.[accession]?.[2];
    return path?.startsWith('/Archives/edgar/data/') ? 'https://www.sec.gov' + path : '';
  }

  // The cover-page count is the common stock's: unambiguous for a sole listing or the stem of its own preferred series.
  const isCommonListing = (ticker, aliases) => aliases.length === 1 || aliases.some(row => row[0].startsWith(ticker + '-P'));

  // Sum of four consecutive reported or derived quarters; any gap leaves it blank.
  function trailing(model, key) {
    const line = model.lines.find(item => item.key === key), ends = model.columns.quarter.slice(0, 4);
    const cells = line?.values.quarter.slice(0, 4);
    if (ends.length < 4 || !cells || cells.some(cell => !cell || cell[4] !== 'USD') ||
        ends.some((end, i) => i && !(days(end, ends[i - 1]) >= 75 && days(end, ends[i - 1]) <= 120))) return null;
    return cells.reduce((total, cell) => total + cell[0], 0);
  }

  function lastTrade(payload, cik, ticker) {
    const value = priceData(payload, cik, ticker);
    const [latest] = [value.last, ...value.moves]
      .filter(item => validDate(item?.date) && Number.isFinite(item.price) && item.price > 0)
      .sort((a, b) => b.date.localeCompare(a.date));
    return latest ? {price: latest.price, date: latest.date} : null;
  }

  function valuation(model, trade) {
    const balance = key => {
      const cell = model?.lines.find(item => item.key === key)?.values.quarter[0];
      return cell && cell[4] === 'USD' ? cell[0] : null;
    };
    const ratio = (top, bottom) => top !== null && bottom > 0 ? top / bottom : null;
    const shares = foreignAnnualFiler(model) ? null : model?.cover_shares?.[0] ?? null;
    const marketCap = trade && shares > 0 ? trade.price * shares : null;
    const debt = balance('total_debt'), cash = balance('cash');
    const enterpriseValue = marketCap !== null && debt !== null && cash !== null ? marketCap + debt - cash : null;
    const sum = key => model ? trailing(model, key) : null;
    const revenue = sum('revenue'), ebitda = sum('ebitda'), netIncome = sum('net_income'), freeCashFlow = sum('free_cash_flow');
    return {shares, marketCap, debt, cash, enterpriseValue, revenue, ebitda, netIncome, freeCashFlow,
      evToRevenue: ratio(enterpriseValue, revenue), evToEbitda: ratio(enterpriseValue, ebitda),
      priceToEarnings: ratio(marketCap, netIncome),
      freeCashFlowYield: freeCashFlow !== null && marketCap > 0 ? freeCashFlow / marketCap : null};
  }

  function modelRows(financials, drivers) {
    const rows = [['section', 'line_item', 'detail', 'frequency_or_column', 'period_start', 'period_end', 'value', 'unit', 'basis', 'concept', 'source_url']];
    for (const line of financials?.lines || []) {
      for (const [frequency, values] of Object.entries(line.values)) {
        values.forEach((cell, i) => {
          if (!cell) return;
          const [value, concept, accession, basis, unit] = cell;
          rows.push([statementNames[line.statement], line.label, '', frequencies[frequency], '', financials.columns[frequency][i],
            value, unit, basis, concept, filingURL(financials, accession)]);
        });
      }
    }
    for (const fact of drivers?.xbrl || []) {
      rows.push(['Revenue build and operating drivers (XBRL)', fact.label, fact.members.join(' / '), fact.form, fact.start || '', fact.end,
        fact.value, fact.unit, 'reported', fact.concept, fact.url]);
    }
    for (const table of drivers?.release?.tables || []) {
      for (const row of table.rows) {
        for (const [i, [column, value]] of row.values.entries()) {
          rows.push([table.kind === 'guidance' ? 'Issuer guidance (8-K Exhibit 99.1)' : 'Release tables (8-K Exhibit 99.1)',
            row.label, table.title, column, '', '', value, row.units?.[i] || 'as printed', 'reported', '', drivers.release.url]);
        }
      }
    }
    return rows;
  }

  // Text that a spreadsheet would evaluate as a formula is prefixed with an apostrophe.
  function csvText(rows) {
    return '\ufeff' + rows.map(row => row.map(value => {
      let text = String(value ?? '');
      if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = "'" + text;
      return /[",\n\r]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
    }).join(',')).join('\r\n') + '\r\n';
  }

  const easternDay = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'});
  const covers = (move, day) => day >= easternDay.format(new Date(move.window_start)) && day <= easternDay.format(new Date(move.window_end));

  const within = (move, stamp) => Date.parse(stamp) > Date.parse(move.window_start) && Date.parse(stamp) <= Date.parse(move.window_end);

  // Adds Exhibit 99.1, Form 4, 13F filings and BEA releases to IEX move windows. Matches without a timestamp stay date-only overlaps.
  function filingMatches(moves, {release, secEvents, macroEvents, insiders, holdings}) {
    const matches = moves.map(() => new Map());
    const add = (i, title, day, url) => matches[i].set(url, {title, date: day, source_url: url, time_precision: 'date'});
    if (secEvents && release?.url?.startsWith(secArchive) && validDate(release.filed)) {
      const folder = release.url.slice(0, release.url.lastIndexOf('/'));
      const filedWith = event => event.kind === 'sec_filing' && event.source_url.startsWith(folder + '/');
      const timed = secEvents.filter(event => filedWith(event) && event.time_precision === 'timestamp');
      moves.forEach((move, i) => {
        const filing = move.events.find(filedWith) || timed.find(event => within(move, event.timestamp));
        if (filing) matches[i].set(release.url, {...filing, title: 'Exhibit 99.1 earnings release', source_url: release.url});
        else if (!timed.length && covers(move, release.filed)) add(i, 'Exhibit 99.1 earnings release', release.filed, release.url);
      });
    }
    const filings = new Map();
    for (const row of insiders?.rows || []) {
      if (!validDate(row.filed) || !row.url?.startsWith(secArchive)) continue;
      const filing = filings.get(row.url) || {day: row.filed, owner: row.owner, codes: new Set()};
      filing.codes.add((transactionNames[row.code] || 'Code ' + row.code).toLowerCase());
      filings.set(row.url, filing);
    }
    for (const row of holdings?.top || []) {
      if (!validDate(row.filed) || !row.url?.startsWith(secArchive)) continue;
      filings.set(row.url, {day: row.filed, manager: row.manager});
    }
    for (const [url, filing] of filings) {
      const title = filing.manager ? '13F holdings · ' + filing.manager :
        'Form 4 · ' + filing.owner + ' · ' + [...filing.codes].join(', ');
      moves.forEach((move, i) => { if (covers(move, filing.day)) add(i, title, filing.day, url); });
    }
    moves.forEach((move, i) => {
      for (const event of macroEvents || []) {
        const listed = move.events.some(other => other.source_url === event.source_url || other.title === event.title && other.date === event.date);
        if (!listed && within(move, event.timestamp)) matches[i].set(event.source_url, event);
      }
    });
    return moves.map((move, i) => ({...move, events: [...move.events, ...matches[i].values()]}));
  }

  // Pure data-selection helpers are exercised by Node without a browser or network.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {normalize, rankedCompanies, latestPeriod, periods, unreportedQuarters, yearOnYear, eventCoverage, possibleSplit, eventRows, priceData, companyModel, isCommonListing, trailing, lastTrade, valuation, modelRows, csvText, filingMatches};
    return;
  }

  const query = document.querySelector('#query');
  const results = document.querySelector('#results');
  const searchStatus = document.querySelector('#search-status');
  const company = document.querySelector('#company');
  const companyStatus = document.querySelector('#company-status');
  const amount = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});
  const priceAmount = new Intl.NumberFormat('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 4});
  const sectorAmount = new Intl.NumberFormat('en-US', {maximumFractionDigits: 4});
  const sectorSources = {
    fdic_bankfind: 'https://api.fdic.gov/banks/docs/',
    usdot_airline_majors: 'https://data.transportation.gov/Aviation/Airline-Quarterly-Financial-Review-Majors/evch-7vws',
  };
  const publicSources = {
    bls: {name: 'Labor and prices', attribution: 'U.S. Bureau of Labor Statistics',
      url: 'https://www.bls.gov/data/'},
    bts: {name: 'Transportation', attribution: 'U.S. DOT, Bureau of Transportation Statistics',
      url: 'https://data.bts.gov/Research-and-Statistics/Monthly-Transportation-Statistics/crem-w557'},
  };
  const blsPrograms = {ce: 'ces', cu: 'cpi', wp: 'ppi'};
  const publicScope = 'U.S. monthly aggregate data, not company-reported results or a point-in-time archive.';
  const publicMonth = new Intl.DateTimeFormat('en-GB', {month: 'short', year: 'numeric', timeZone: 'UTC'});
  const compact = new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 2});
  const date = value => new Intl.DateTimeFormat('en-GB', {dateStyle: 'medium', timeZone: 'UTC'}).format(new Date(value + 'T00:00:00Z'));
  let indexPromise, peersIndexPromise, generation = 0;
  const peerShardPromises = new Map();

  function elem(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function link(text, href) {
    const element = elem('a', text);
    element.href = href;
    return element;
  }

  async function getJSON(path, options) {
    const response = await fetch(path, options);
    if (!response.ok) throw new Error('Data unavailable');
    return response.json();
  }

  function loadIndex() {
    if (!indexPromise) indexPromise = getJSON('/search/index.json').catch(error => {
      indexPromise = null;
      throw error;
    });
    return indexPromise;
  }

  function loadPeersIndex() {
    if (!peersIndexPromise) peersIndexPromise = getJSON('/search/peers/index.json').catch(error => {
      peersIndexPromise = null;
      throw error;
    });
    return peersIndexPromise;
  }

  function loadPeerShard(sic2) {
    if (!peerShardPromises.has(sic2)) {
      peerShardPromises.set(sic2, getJSON('/search/peers/' + sic2 + '.json').catch(error => {
        peerShardPromises.delete(sic2);
        throw error;
      }));
    }
    return peerShardPromises.get(sic2);
  }

  function reset() {
    results.replaceChildren();
    results.hidden = true;
    searchStatus.textContent = '';
    companyStatus.textContent = '';
    company.replaceChildren();
    company.hidden = true;
    document.title = 'Quartermark';
    document.body.classList.toggle('has-query', Boolean(query.value.trim()));
  }

  function renderResults(matches) {
    for (const [ticker, name, cik, exchange] of matches.slice(0, 10)) {
      const url = new URL(location.href);
      url.search = new URLSearchParams({q: query.value.trim(), cik, ticker});
      const choice = link('', url.pathname + url.search);
      choice.append(elem('span', name), elem('small', [ticker, exchange].filter(Boolean).join(' · ')));
      const item = elem('li');
      item.append(choice);
      results.append(item);
    }
    results.hidden = !matches.length;
    searchStatus.textContent = !matches.length ? 'No SEC-listed company found.' :
      matches.length > 10 ? 'First 10 matches. Keep typing to narrow the search.' :
        matches.length === 1 ? '1 match found.' : matches.length + ' matches found.';
  }

  async function search(submit = false) {
    const current = ++generation;
    const url = new URL(location.href);
    const fromCompany = url.searchParams.has('cik');
    url.search = query.value.trim() ? new URLSearchParams({q: query.value.trim()}) : '';
    // Keep the selected company in Back history when a new search starts.
    if (fromCompany) history.pushState(null, '', url.pathname + url.search);
    else history.replaceState(null, '', url.pathname + url.search);
    reset();
    if (!query.value.trim()) return;
    searchStatus.textContent = 'Searching…';
    try {
      const rows = await loadIndex();
      if (current !== generation) return;
      const matches = rankedCompanies(rows, query.value);
      searchStatus.textContent = '';
      renderResults(matches);
      const exact = matches.filter(row => normalize(row[0]) === normalize(query.value));
      if (submit && (exact.length === 1 || matches.length === 1)) {
        const selected = (exact[0] || matches[0])[2];
        selectCompany([...results.querySelectorAll('a')].find(choice => new URL(choice.href).searchParams.get('cik') === selected));
      }
    } catch {
      if (current === generation) searchStatus.textContent = 'Search unavailable. Try again.';
    }
  }

  function formatValue(value, unit, short = true) {
    const formatter = short && Math.abs(value) >= 100000 && !unit.endsWith('/shares') ? compact : amount;
    return formatter.format(value) + ' ' + unit.replace('/shares', '/share');
  }

  const revenueLabels = {
    Revenues: 'Filer’s total line', Revenue: 'Filer’s total line',
    RevenueFromContractWithCustomerExcludingAssessedTax: 'Customer contracts, excluding tax',
    RevenueFromContractWithCustomerIncludingAssessedTax: 'Customer contracts, including tax',
    RevenueFromContractsWithCustomers: 'Customer contracts', SalesRevenueNet: 'Net sales',
    RevenuesNetOfInterestExpense: 'Net of interest expense',
  };

  function appendFact(target, metric, fact) {
    if (!fact) { target.append(elem('span', '—')); return; }
    const [value, unit, concept, path] = fact;
    const source = link(formatValue(value, unit), 'https://www.sec.gov' + path);
    source.title = formatValue(value, unit, false) + ' · ' + concept + ' · Original filing';
    target.append(source);
    if (metric === 'Revenue') target.append(elem('small', revenueLabels[concept.split(':')[1]] || concept, 'revenue-concept'));
  }

  function appendGrowth(target, data, kind, end, metric) {
    const change = yearOnYear(data, kind, end, metric);
    if (change === null) return;
    // Without the same filing's prior-year figure, a fall this large is often a disposal, not lower sales.
    const restated = typeof periods(data, kind).find(row => row[0] === end)[1][metric][4] === 'number';
    if (metric === 'Revenue' && change <= -30 && !restated) {
      target.append(elem('small', 'y/y not shown: possible disposal or restatement', 'growth')); return;
    }
    const amount = Math.abs(change).toFixed(1);
    target.append(elem('small', (amount === '0.0' ? '' : change > 0 ? '+' : '−') + amount + '% y/y', 'growth'));
  }

  function historyTable(data, kind) {
    const wrap = elem('div', undefined, 'table-scroll');
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', kind === 'Quarter' ? 'Quarterly results' : 'Annual results');
    const table = elem('table');
    const head = table.createTHead().insertRow();
    table.createCaption().textContent = kind === 'Quarter' ? 'Quarterly results' : 'Annual results';
    for (const label of ['Period ended', ...metrics]) {
      const cell = elem('th', label); cell.scope = 'col'; head.append(cell);
    }
    const body = table.createTBody();
    const gaps = kind === 'Quarter' ? unreportedQuarters(data).map(end => [end, null]) : [];
    for (const [end, values] of [...periods(data, kind), ...gaps].sort((a, b) => b[0].localeCompare(a[0]))) {
      const row = body.insertRow(), label = elem('th', date(end));
      label.scope = 'row'; row.append(label);
      if (!values) {
        const cell = row.insertCell(); cell.colSpan = metrics.length;
        cell.append(elem('small', 'Q4 not tagged separately. See Annual.'));
        continue;
      }
      for (const metric of metrics) {
        const cell = row.insertCell();
        appendFact(cell, metric, values[metric]); appendGrowth(cell, data, kind, end, metric);
      }
    }
    wrap.append(table);
    return wrap;
  }

  function operatingData(data, estimates, cik) {
    const coverage = operatingCoverage[data.tracker] || operatingCoverage['sec:' + cik];
    const panel = elem('section', undefined, 'result-operating');
    if (!coverage && !estimates.length) {
      panel.append(elem('p', 'Operating signal: not available.', 'small'));
      return panel;
    }
    if (coverage?.supplier) panel.append(link('Monthly supplier revenue →', '/components/data.json'),
      elem('span', 'Forward captures only · not backtested', 'small'), link('Source and licence', searchPrefix + '/taiwan/'));
    else if (coverage) panel.append(link(coverage.measure + ' →', searchPrefix + data.tracker));
    for (const estimate of estimates) {
      const label = estimate.receipt.includes('humana-ma') ? 'CMS-based estimate' :
        estimate.receipt.includes('draftkings-nj') ? 'NJ gross-revenue estimate' : 'Estimate';
      panel.append(link(label + ': ' + formatValue(estimate.value, estimate.unit, false) + ' · pending →', searchPrefix + estimate.receipt));
    }
    return panel;
  }

  function sectorTable(payload) {
    const wrap = elem('div', undefined, 'table-scroll');
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', 'Quarterly sector metrics');
    const table = elem('table');
    table.createCaption().textContent = 'Latest quarterly sector metrics';
    const head = table.createTHead().insertRow();
    for (const label of ['Period ended', ...payload.metrics.map(({label, unit}) => label + ' (' + unit + ')')]) {
      const cell = elem('th', label); cell.scope = 'col'; head.append(cell);
    }
    const body = table.createTBody();
    for (const quarter of payload.quarters.slice(0, 8)) {
      const row = body.insertRow(), label = elem('th', date(quarter.period));
      label.scope = 'row'; row.append(label);
      for (const {key} of payload.metrics) {
        const value = quarter.values[key];
        row.insertCell().textContent = Number.isFinite(value) ? sectorAmount.format(value) : '—';
      }
    }
    wrap.append(table);
    return wrap;
  }

  // One dashboard card: loads with the page and retries on its own.
  function altCard(title, current, load) {
    const card = elem('section', undefined, 'driver-context alt-card');
    const run = async () => {
      const status = elem('p', 'Loading…', 'small'); status.setAttribute('role', 'status');
      card.replaceChildren(elem('h4', title), status);
      try {
        const content = await load();
        if (current === generation) card.replaceChildren(elem('h4', title), ...content);
      } catch {
        if (current !== generation) return;
        status.textContent = title + ' unavailable.';
        const retry = elem('button', 'Retry ' + title); retry.type = 'button';
        retry.addEventListener('click', run);
        card.append(retry);
      }
    };
    run();
    return card;
  }

  async function sectorContent(cik, feed) {
    const payload = await getJSON('/search/sector/' + cik + '.json');
    if (payload.cik !== cik || payload.feed !== feed || payload.source_url !== sectorSources[feed] ||
        !payload.quarters?.length || !payload.metrics?.length) throw new Error('Sector data unavailable');
    const entity = payload.entity;
    const ids = feed === 'fdic_bankfind' ? 'CERT ' + entity.cert + ' · RSSD ' + entity.rssd :
      entity.carrier_code + ' · airline ID ' + entity.airlineid;
    const credit = elem('p', undefined, 'small');
    credit.append(link(payload.attribution, payload.source_url));
    return [elem('p', entity.name + ' · ' + ids + ' · Mapping effective from ' + date(entity.effective_from), 'small'),
      sectorTable(payload), credit,
      elem('p', 'Source as of ' + (payload.as_of ? date(payload.as_of) : 'unavailable') +
        ' · Snapshot ' + date(payload.snapshot_at.slice(0, 10)) + ' UTC', 'small'),
      elem('p', payload.scope_notice, 'small')];
  }

  const njScope = 'State-level gross revenue for NJ only. Not company-reported net revenue.';

  // CMS enrollment, New Jersey gaming and Taiwan supplier observations from the archived tracker data.
  async function trackerContent(keys) {
    const payload = await getJSON('/components/data.json');
    return keys.flatMap(([key, label, unit]) => {
      const points = [...(payload.series?.[key] || [])].sort((a, b) => b.period.localeCompare(a.period)).slice(0, 6);
      if (!points.length) return [];
      return [scrollTable(label + ' · latest ' + points.length + ' months', ['Month', unit], points.map(point => {
        if (!Number.isFinite(point.value) || !point.url?.startsWith('https://')) throw new Error('Invalid tracker observation');
        return [publicMonth.format(new Date(point.period + '-01T00:00:00Z')), [link(amount.format(point.value), point.url)]];
      })), elem('p', 'Latest capture ' + date(points[0].first_seen_at.slice(0, 10)) + ' UTC. Each value links to its original source file.', 'small')];
    });
  }

  async function releaseContent(cik) {
    const shard = (Number(cik) % 256).toString(16).padStart(2, '0');
    const release = companyModel(await getJSON('/search/drivers/' + shard + '.json'), cik)?.release;
    if (!release?.url?.startsWith(secArchive)) {
      return [elem('p', 'No Exhibit 99.1 earnings release was captured for this issuer.', 'small')];
    }
    const [first, ...rest] = release.tables.filter(table => table.kind === 'operating');
    const content = first ? [releaseTable(first)] : [elem('p', 'No operating-KPI table was captured from the latest release.', 'small')];
    if (rest.length) content.push(disclosure('More operating tables', rest.map(releaseTable)));
    const source = elem('p', 'Issuer Exhibit 99.1 filed ' + date(release.filed) + '. ', 'small');
    source.append(link('Read the release on SEC →', release.url));
    return [...content, source];
  }

  function altData(data, cik, estimates, current) {
    const panel = elem('section', undefined, 'driver-context'); panel.id = 'result-alt';
    panel.append(elem('h3', 'Alt data'), operatingData(data, estimates, cik));
    const unmapped = [];
    const coverage = operatingCoverage[data.tracker] || operatingCoverage['sec:' + cik];
    const slug = data.tracker?.split('/').filter(Boolean).at(-1)?.toUpperCase();
    const venture = slug === 'BETMGM' ? 'BetMGM joint venture' : coverage?.name;
    if (coverage?.measure === 'monthly enrollment') {
      panel.append(altCard('CMS Medicare Advantage', current, async () => [
        ...await trackerContent([['cms:' + slug, venture + ' enrollment', 'Members']]),
        elem('p', 'Source: Centers for Medicare & Medicaid Services; contracts grouped by parent by this site.', 'small'),
        link('Method and limits →', '/components/methodology/')]));
    } else unmapped.push('CMS');
    if (coverage?.measure === 'New Jersey gaming revenue') {
      panel.append(altCard('NJ gaming', current, async () => [
        ...await trackerContent([['igaming:' + slug, venture + ' online casino', 'USD'], ['sports:' + slug, venture + ' online sports', 'USD']]),
        elem('p', 'Source: New Jersey Division of Gaming Enforcement. ' + njScope, 'small')]));
    } else unmapped.push('NJ gaming');
    const feed = sectorCoverage[cik];
    for (const [key, title, short] of [['fdic_bankfind', 'FDIC bank data', 'FDIC'], ['usdot_airline_majors', 'USDOT airline data', 'USDOT']]) {
      if (feed === key) panel.append(altCard(title, current, () => sectorContent(cik, key)));
      else unmapped.push(short);
    }
    panel.append(altCard('SEC 8-K 99.1 operating KPIs', current, () => releaseContent(cik)));
    const monthly = elem('div'); monthly.id = 'result-public'; panel.append(monthly);
    loadPublicContext(monthly, cik, current);
    if (!(publicCoverage[cik] || []).some(group => group !== 'retail')) unmapped.push('BTS');
    panel.append(elem('p', 'Not mapped to this company: ' + unmapped.join(', ') + '.', 'small'));
    return panel;
  }

  function publicSeries(source, payload, groups) {
    const {name, attribution, url} = publicSources[source];
    if (payload?.schema_version !== 1 || payload.attribution !== attribution || payload.scope_notice !== publicScope ||
        !awareTime(payload.snapshot_at) || !payload.series || typeof payload.series !== 'object' ||
        Array.isArray(payload.series)) throw new Error('Unsupported monthly snapshot');
    const rows = [];
    const seen = new Set();
    for (const group of groups) {
      for (const [key, series] of Object.entries(payload.series)) {
        if (!Array.isArray(series?.groups)) throw new Error('Invalid monthly series groups');
        if (seen.has(key) || !series.groups.includes(group)) continue;
        const latest = series.observations?.[0];
        const blsFamily = source === 'bls' &&
          /^https:\/\/download\.bls\.gov\/pub\/time\.series\/(ce|cu|wp)\/[\w.-]+$/.exec(series.source_url)?.[1];
        if (typeof series.label !== 'string' || typeof series.unit !== 'string' ||
            !validDate(latest?.month) || !latest.month.endsWith('-01') ||
            latest.month !== series.latest_month || !Number.isFinite(latest.value) ||
            (source === 'bls' ? !blsFamily : series.source_url !== url)) throw new Error('Invalid monthly observation');
        const value = sectorAmount.format(latest.value);
        rows.push([series.label, [
          blsFamily ? link(value, 'https://www.bls.gov/' + blsPrograms[blsFamily] + '/') : elem('span', value),
          elem('small', series.unit),
          elem('small', publicMonth.format(new Date(latest.month + 'T00:00:00Z'))),
        ]]);
        seen.add(key);
      }
    }
    const fragment = elem('div');
    if (!rows.length) {
      fragment.append(elem('p', 'No matching monthly observations in this snapshot.', 'small'));
      return fragment;
    }
    const credit = elem('p', undefined, 'small');
    credit.append(link(attribution, url), elem('span', ' · Snapshot ' +
      date(new Date(payload.snapshot_at).toISOString().slice(0, 10)) + ' UTC'));
    fragment.append(scrollTable(name + ' · latest reported month by series', ['Series', 'Latest observation'], rows), credit);
    return fragment;
  }

  function loadPublicContext(panel, cik, current) {
    const groups = publicCoverage[cik] || [];
    panel.append(elem('h4', 'BLS and BTS monthly context'), elem('p', publicScope, 'small'));
    const sources = [['bls', groups.includes('retail') ? ['retail', 'macro'] : ['macro']]];
    const transport = groups.filter(group => group !== 'retail');
    if (transport.length) sources.push(['bts', transport]);
    for (const [source, selected] of sources) {
      const section = elem('section', undefined, 'driver-context'), status = elem('p', undefined, 'small');
      status.setAttribute('role', 'status');
      section.append(status);
      panel.append(section);
      const load = async () => {
        status.textContent = 'Loading ' + publicSources[source].name.toLowerCase() + '…';
        section.replaceChildren(status);
        try {
          const payload = await getJSON('/search/public/' + source + '.json');
          if (current === generation) section.replaceChildren(publicSeries(source, payload, selected));
        } catch {
          if (current !== generation) return;
          status.textContent = publicSources[source].name + ' monthly data unavailable.';
          const retry = elem('button', 'Retry ' + publicSources[source].name.toLowerCase());
          retry.type = 'button';
          retry.addEventListener('click', load);
          section.append(retry);
        }
      };
      load();
    }
  }

  function eventSection(label, payload, cik, limit) {
    const section = elem('section', undefined, 'driver-context');
    section.append(elem('h3', label));
    const rows = eventRows(payload, cik);
    if (!rows.length) {
      section.append(elem('p', cik ? 'No supported filings in this snapshot.' : 'No verified macro releases in this snapshot.', 'small'));
    }
    const list = elem('ul', undefined, 'driver-events');
    const clock = new Intl.DateTimeFormat('en-US', {hour: '2-digit', minute: '2-digit', hour12: false,
      timeZone: 'America/New_York', timeZoneName: 'short'});
    for (const row of rows.slice(0, limit)) {
      const item = elem('li'), day = elem('time', date(row.date)), detail = elem('div');
      day.dateTime = row.timestamp || row.date;
      const timing = row.timestamp ? clock.format(new Date(row.timestamp)) : 'time unavailable';
      detail.append(link(row.title, row.source_url), elem('small', (cik ? 'SEC' : 'BEA') + ' · ' + timing));
      item.append(day, detail); list.append(item);
    }
    if (rows.length) section.append(list);
    if (cik) {
      const stamp = payload.source_snapshot_at;
      if (typeof stamp === 'string' && Number.isFinite(Date.parse(stamp))) {
        section.append(elem('p', 'SEC snapshot · ' + date(new Date(stamp).toISOString().slice(0, 10)), 'small'));
      }
      section.append(link('All SEC filings →', 'https://www.sec.gov/edgar/browse/?CIK=' + Number(cik)));
    } else if (rows.length) section.append(elem('p', 'Latest stored release · ' + date(rows[0].date), 'small'));
    return section;
  }

  function priceSection(payload, value, ticker) {
    const section = elem('section', undefined, 'driver-context');
    section.append(elem('h4', 'Largest IEX-only moves'), elem('p', date(payload.since) + '–' + date(payload.through) +
      ' · ' + value.candidate_count + ' comparable daily change' + (value.candidate_count === 1 ? '' : 's'), 'small'));
    const list = elem('ul', undefined, 'driver-events');
    for (const move of value.moves) {
      const item = elem('li'), day = elem('time', date(move.date)), detail = elem('div'); day.dateTime = move.date;
      detail.append(elem('strong', (move.return_pct > 0 ? '+' : '') + move.return_pct.toFixed(2) + '%'));
      detail.append(elem('small', '$' + priceAmount.format(move.previous_price) + ' → $' + priceAmount.format(move.price)));
      if (move.events.length) {
        const matches = elem('details'); matches.open = true;
        const summary = elem('summary', move.events.length + ' event match' + (move.events.length === 1 ? '' : 'es'));
        matches.append(summary);
        const links = elem('ul', undefined, 'driver-matches');
        for (const event of move.events) {
          const row = elem('li'); row.append(link(event.title + ' · ' + date(event.date), event.source_url));
          if (event.time_precision === 'date') row.append(elem('small', 'Date-only overlap · time unavailable'));
          links.append(row);
        }
        matches.append(links); detail.append(matches);
      }
      const covered = eventCoverage(move, value.event_sources);
      if (!covered.sec) detail.append(elem('small', 'SEC filings not fully checked for this window' + (move.events.length ? '; matches may be missing.' : '.')));
      else if (!move.events.length) detail.append(elem('small', 'No SEC filing found in this window.' + (covered.macro ? ' No BEA release found.' : '')));
      if (possibleSplit(move)) detail.append(elem('small', 'Possible share split or other corporate action. Check before reading this as a gain or loss.'));
      item.append(day, detail); list.append(item);
    }
    if (value.moves.length) section.append(list);
    else section.append(elem('p', 'No comparable consecutive IEX sessions for ' + ticker + '.', 'small'));
    const sources = value.event_sources;
    section.append(elem('p', 'Matching snapshots · SEC ' + (sources.sec_snapshot_at ? date(new Date(sources.sec_snapshot_at).toISOString().slice(0, 10)) : 'unavailable') +
      ' · BEA latest stored release ' + (sources.macro_latest_at ? date(new Date(sources.macro_latest_at).toISOString().slice(0, 10)) : 'unavailable'), 'small'));
    section.append(elem('p', 'Last eligible IEX trades, not official or consolidated closes. Unadjusted: splits, dividends and other corporate actions can dominate these changes.', 'small'));
    section.append(elem('p', iexScope, 'small'));
    const attribution = elem('p', undefined, 'small'); attribution.append(link(iexAttribution, iexTerms));
    section.append(attribution, link('IEX source captures →', iexCatalog));
    return section;
  }

  function scrollTable(caption, columns, rows) {
    const wrap = elem('div', undefined, 'table-scroll research-table');
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', caption);
    const table = elem('table');
    table.createCaption().textContent = caption;
    const head = table.createTHead().insertRow();
    for (const label of columns) {
      const cell = elem('th', label); cell.scope = 'col'; head.append(cell);
    }
    const body = table.createTBody();
    for (const [label, ...values] of rows) {
      const row = body.insertRow(), name = elem('th');
      name.scope = 'row';
      if (typeof label === 'string') name.textContent = label;
      else name.append(...label);
      row.append(name);
      for (const value of values) {
        const cell = row.insertCell();
        if (typeof value === 'string') cell.textContent = value;
        else cell.append(...value);
      }
    }
    wrap.append(table);
    return wrap;
  }

  function scaled(value, unit) {
    if (unit === 'shares' || /^[A-Z]{3}$/.test(unit)) return amount.format(value / 1e6);
    return sectorAmount.format(value);
  }

  function statementTables(model, frequency) {
    const ends = model.columns[frequency], content = elem('div');
    for (const [statement, name] of Object.entries(statementNames)) {
      const rows = model.lines.filter(line => line.statement === statement && line.values[frequency].some(Boolean))
        .map(line => [line.label, ...line.values[frequency].map(cell => {
          if (!cell) return '—';
          const [value, concept, accession, basis, unit] = cell, url = filingURL(model, accession);
          const source = url ? link(scaled(value, unit), url) : elem('span', scaled(value, unit));
          source.title = concept + ' · ' + accession + ' · ' + basis;
          return basisLabels[basis] ? [source, elem('small', basisLabels[basis])] : [source];
        })]);
      if (rows.length) rows.push(['SEC filing', ...ends.map((_, i) => sourceFiling(model, frequency, i))]);
      const currencies = [...new Set(model.lines.filter(line => line.statement === statement)
        .flatMap(line => line.values[frequency].map(cell => cell?.[4].split('/')[0])))].filter(unit => /^[A-Z]{3}$/.test(unit));
      if (rows.length) content.append(scrollTable([name, ...(currencies.join() === 'USD' ? [] : [currencies.join(', ')]),
        'millions except per share'].filter(Boolean).join(' · '), ['Period ended', ...ends.map(date)], rows));
    }
    return content;
  }

  // The filing that supplied most of a column's figures, preferring figures taken as reported.
  function sourceFiling(model, frequency, i) {
    const counts = new Map();
    for (const line of model.lines) {
      const cell = line.values[frequency][i];
      if (cell && filingURL(model, cell[2])) counts.set(cell[2], (counts.get(cell[2]) || 0) + (cell[3] === 'reported' ? 1000 : 1));
    }
    const [accession] = [...counts].sort((a, b) => b[1] - a[1])[0] || [];
    if (!accession) return '—';
    const [form, filed] = model.filings[accession];
    return [link(form + ' · filed ' + date(filed), filingURL(model, accession))];
  }

  function ownershipData(payload, cik) {
    if (!payload || payload.schema_version !== 1) throw new Error('Unsupported ownership data');
    return payload.companies[cik] || {};
  }

  function renderOwnership(panel, company, cik, ticker) {
    const shares = value => value == null ? '—' : amount.format(value);
    const filing = url => url?.startsWith(secArchive) ? [link('Filing', url)] : '—';
    const insiders = company.insiders, holdings = company.institutions?.[ticker];

    const insiderSection = elem('section', undefined, 'driver-context');
    insiderSection.append(elem('h3', 'Insider transactions · Form 4'));
    if (insiders) {
      const list = elem('dl', undefined, 'result-metrics');
      for (const [label, total] of [['Open-market buys, 12 months', insiders.buys], ['Open-market sales, 12 months', insiders.sells]]) {
        const item = elem('div');
        item.append(elem('dt', label), elem('dd', '$' + compact.format(total.value) + ' · ' + compact.format(total.shares) + ' shares · ' +
          total.trades + (total.trades === 1 ? ' trade' : ' trades')));
        list.append(item);
      }
      insiderSection.append(list, scrollTable('Latest ' + insiders.rows.length + ' of ' + insiders.transactions + ' transactions, ' +
        date(insiders.since) + '–' + date(insiders.through), ['Insider', 'Date', 'Transaction', 'Security', 'Qty', 'Price', 'Held after', 'SEC'],
      insiders.rows.map(row => [row.owner + (row.role ? ' · ' + row.role : ''), date(row.date),
        (transactionNames[row.code] || 'Code ' + row.code) + (row.indirect ? ' (indirect)' : ''), row.security,
        (row.acquired === 'D' ? '−' : '+') + shares(row.shares), row.price ? '$' + priceAmount.format(row.price) : '—',
        shares(row.after), filing(row.url)])));
    } else insiderSection.append(elem('p', 'No Form 4 share transactions were captured for this issuer in the last 12 months.', 'small'));

    const holderSection = elem('section', undefined, 'driver-context');
    holderSection.append(elem('h3', 'Institutional holders · Form 13F'));
    if (holdings) {
      const change = row => row.prior_shares == null ? 'No prior filing' : row.prior_shares === 0 ? 'New' :
        (row.shares > row.prior_shares ? '+' : row.shares < row.prior_shares ? '−' : '') + shares(Math.abs(row.shares - row.prior_shares));
      holderSection.append(elem('p', compact.format(holdings.holders) + ' managers reported ' + compact.format(holdings.shares) + ' ' + ticker +
        ' shares at ' + date(holdings.period) + ' (' + compact.format(holdings.prior_holders) + ' managers and ' +
        compact.format(holdings.prior_shares) + ' shares at ' + date(holdings.prior_period) + ').', 'small'),
      scrollTable('Largest ' + holdings.top.length + ' positions at ' + date(holdings.period),
        ['Manager', 'Shares', 'Change in shares', 'Value', 'SEC'],
        holdings.top.map(row => [row.manager, shares(row.shares), change(row), '$' + compact.format(row.value), filing(row.url)])));
    } else holderSection.append(elem('p', 'No 13F share positions were matched to ' + ticker + '.', 'small'));

    const note = elem('p', 'Source: SEC EDGAR (Form 4 / Form 13F filings). Data is as filed by filers and its accuracy is not guaranteed; ' +
      'this site is not affiliated with or endorsed by the SEC. 13F covers only managers required to file, excludes options and short positions, ' +
      'and is reported up to 45 days after quarter end. ', 'small');
    note.append(link('Report a takedown', 'https://github.com/UFNM-Xenon/ufnm-xenon.github.io/issues'));
    panel.append(insiderSection, holderSection, note, filingsLink(cik));
  }

  async function loadOwnership(panel, cik, current, ticker) {
    panel.replaceChildren();
    const status = elem('p', 'Loading…', 'small'); status.setAttribute('role', 'status'); panel.append(status);
    const shard = (Number(cik) % 256).toString(16).padStart(2, '0');
    try {
      const company = ownershipData(await getJSON('/search/ownership/' + shard + '.json'), cik);
      if (current !== generation) return;
      panel.replaceChildren();
      renderOwnership(panel, company, cik, ticker);
    } catch {
      if (current !== generation) return;
      const retry = elem('button', 'Retry data'); retry.type = 'button';
      retry.addEventListener('click', () => loadOwnership(panel, cik, current, ticker));
      status.textContent = 'Ownership data could not be loaded.';
      panel.append(retry);
    }
  }

  function lettersData(payload, cik) {
    if (!payload || payload.schema_version !== 1) throw new Error('Unsupported letter scanner data');
    return payload.companies?.[cik] || {filings: []};
  }

  function renderLetters(panel, companyData, summaryData, cik, ticker) {
    const filingLink = url => url?.startsWith(secArchive) ? [link('Filing', url)] : '—';
    const stake = value => value == null ? '—' : value + '%';
    const filings = companyData?.filings || [];

    const companySection = elem('section', undefined, 'driver-context');
    companySection.append(elem('h3', ticker + ' activist filings · Schedule 13D / 13D-A'));
    if (filings.length) {
      const latest = filings[0];
      const uniqueThemes = [...new Set(filings.flatMap(row => row.theme_labels || []))];
      const metricsList = elem('dl', undefined, 'result-metrics');
      for (const [label, value] of [
        ['13D filings captured', String(filings.length)],
        ['Latest reported stake', stake(latest.stake_pct)],
        ['Identified themes', uniqueThemes.length ? String(uniqueThemes.length) : '0'],
        ['Analysis mode', latest.analysis_mode === 'llm' ? 'LLM-enriched' : 'Non-LLM heuristic'],
      ]) {
        const item = elem('div');
        item.append(elem('dt', label), elem('dd', value));
        metricsList.append(item);
      }
      const wrapCell = text => [elem('span', text, 'letter-wrap')];
      companySection.append(metricsList, scrollTable(
        'Schedule 13D / 13D-A filings for ' + ticker,
        ['Filed', 'Form', 'Filer', 'Stake', 'SEC', 'Themes & debates', 'Summary & short excerpt'],
        filings.map(row => [
          date(row.filed),
          row.form + (row.has_exhibit_99 ? ' · Ex. 99' : ''),
          wrapCell((row.filers || []).join('; ') || '—'),
          stake(row.stake_pct),
          filingLink(row.url),
          wrapCell([...(row.theme_labels || []), ...(row.debates || [])].join(' · ') || 'General ownership update'),
          wrapCell(row.summary + (row.short_quote ? ' — “' + row.short_quote + '”' : '')),
        ]),
      ));
    } else {
      companySection.append(elem('p', 'No Schedule 13D / 13D-A activist filings were captured for ' + ticker + ' in the scanned SEC EDGAR window.', 'small'));
    }
    panel.append(companySection);

    if (summaryData && summaryData.schema_version === 1) {
      const marketSection = elem('section', undefined, 'driver-context');
      marketSection.append(elem('h3', 'Market-wide Letter Scanner · Recurring themes & debates'));
      marketSection.append(elem('p',
        compact.format(summaryData.total_filings || 0) + ' Schedule 13D / 13D-A filings across ' +
        compact.format(summaryData.total_companies || 0) + ' listed issuers (' +
        compact.format(summaryData.activist_filings || 0) + ' with activist themes or letters; ' +
        (summaryData.quarters_scanned || []).join(', ') + '). ' +
        (summaryData.analysis_mode === 'llm' ? 'LLM-enriched summaries.' : 'Found by keyword matching.'),
        'small'));

      if ((summaryData.debates || []).length) {
        marketSection.append(scrollTable(
          'Recurring activist market debates',
          ['Market debate', 'Filings', 'Tickers'],
          summaryData.debates.slice(0, 8).map(row => [row.label, String(row.count), (row.tickers || []).join(', ') || '—']),
        ));
      }

      const recent = summaryData.recent || [];
      if (recent.length) {
        const filterBar = elem('div', undefined, 'period-controls');
        filterBar.setAttribute('role', 'group');
        filterBar.setAttribute('aria-label', 'Filter activist letters by theme');
        const tableWrap = elem('div');
        const themeChoices = [['all', 'All (' + recent.length + ')'],
          ...(summaryData.themes || []).slice(0, 6).map(t => [t.slug, t.label + ' (' + t.count + ')'])];

        const wrapSummary = text => [elem('span', text, 'letter-wrap')];

        const drawRecent = selected => {
          const rows = selected === 'all' ? recent : recent.filter(r => (r.themes || []).includes(selected));
          tableWrap.replaceChildren(scrollTable(
            'Recent activist 13D / 13D-A letters (' + rows.length + ')',
            ['Ticker', 'Filed', 'Form', 'Filer', 'Stake', 'SEC', 'Themes', 'Summary'],
            rows.map(row => {
              const tickerAnchor = elem('a', row.ticker || '—');
              if (row.cik && row.ticker) {
                tickerAnchor.href = '/?cik=' + encodeURIComponent(row.cik) + '&ticker=' + encodeURIComponent(row.ticker);
                tickerAnchor.addEventListener('click', event => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button) return;
                  event.preventDefault();
                  selectCompany(tickerAnchor);
                });
              }
              return [
                row.cik && row.ticker ? [tickerAnchor] : (row.ticker || '—'),
                date(row.filed),
                row.form,
                (row.filers || [])[0] || '—',
                stake(row.stake_pct),
                filingLink(row.url),
                wrapSummary((row.theme_labels || []).slice(0, 2).join(', ') || '—'),
                wrapSummary(row.summary || '—'),
              ];
            }),
          ));
        };

        const filterButtons = themeChoices.map(([slug, label], index) => {
          const btn = elem('button', label); btn.type = 'button';
          btn.setAttribute('aria-pressed', String(index === 0));
          btn.addEventListener('click', () => {
            filterButtons.forEach(other => other.setAttribute('aria-pressed', String(other === btn)));
            drawRecent(slug);
          });
          filterBar.append(btn);
          return btn;
        });
        drawRecent('all');
        marketSection.append(filterBar, tableWrap);
      }
      panel.append(marketSection);
    }

    const note = elem('p', 'Source: SEC EDGAR (Schedule 13D / 13D-A filings). Displays public SEC metadata, deterministic theme tags, ' +
      'brief summaries, and short excerpts (<50 words) only — no verbatim exhibit mirroring; not affiliated with or endorsed by the SEC. ', 'small');
    note.append(link('Report a takedown', 'https://github.com/UFNM-Xenon/ufnm-xenon.github.io/issues'));
    panel.append(note, filingsLink(cik));
  }

  async function loadLetters(panel, cik, current, ticker) {
    panel.replaceChildren();
    const status = elem('p', 'Loading…', 'small'); status.setAttribute('role', 'status'); panel.append(status);
    const shard = (Number(cik) % 256).toString(16).padStart(2, '0');
    try {
      const [companyRes, summaryRes] = await Promise.allSettled([
        getJSON('/search/letters/' + shard + '.json'),
        getJSON('/search/letters/summary.json'),
      ]);
      if (current !== generation) return;
      if (companyRes.status === 'rejected' && summaryRes.status === 'rejected') throw new Error('Letter scanner unavailable');
      const companyData = companyRes.status === 'fulfilled' ? lettersData(companyRes.value, cik) : {filings: []};
      const summaryData = summaryRes.status === 'fulfilled' ? summaryRes.value : null;
      panel.replaceChildren();
      renderLetters(panel, companyData, summaryData, cik, ticker);
    } catch {
      if (current !== generation) return;
      const retry = elem('button', 'Retry data'); retry.type = 'button';
      retry.addEventListener('click', () => loadLetters(panel, cik, current, ticker));
      status.textContent = 'Letter Scanner data could not be loaded.';
      panel.append(retry);
    }
  }

  function downloadButton(ticker, financials, drivers) {
    const button = elem('button', 'Download CSV for Excel', 'download'); button.type = 'button';
    button.addEventListener('click', () => download('quartermark-' + ticker.toLowerCase() + '.csv', 'text/csv;charset=utf-8',
      csvText(modelRows(financials, drivers))));
    return button;
  }

  function download(name, type, content) {
    const anchor = link('', URL.createObjectURL(new Blob([content], {type})));
    anchor.download = name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 0);
  }

  const filingsLink = cik => link('All SEC filings →', 'https://www.sec.gov/edgar/browse/?CIK=' + Number(cik));

  function renderFinancials(panel, model, drivers, cik, ticker) {
    if (!model) {
      panel.append(elem('p', 'Financial statements are not collected for this company.', 'small'), filingsLink(cik));
      return;
    }
    const switcher = elem('div', undefined, 'period-controls'), content = elem('div');
    const kinds = Object.keys(frequencies).filter(kind => model.columns[kind].length);
    const buttons = kinds.map(kind => {
      const option = elem('button', frequencies[kind]); option.type = 'button';
      option.addEventListener('click', () => {
        buttons.forEach(other => other.setAttribute('aria-pressed', String(other === option)));
        content.replaceChildren(statementTables(model, kind));
      });
      switcher.append(option);
      return option;
    });
    const first = kinds.find(kind => model.lines.some(line => line.statement === 'income' && line.values[kind].some(Boolean))) || kinds[0];
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(kinds[i] === first)));
    content.append(statementTables(model, first));
    panel.append(downloadButton(ticker, model, drivers), switcher, content,
      elem('p', 'SEC Company Facts, as first filed; each figure links to its filing. “Derived Q4” and “from YTD” quarters subtract one year-to-date figure from a later one and can differ from company-reported quarters. A dash means no matching tag.', 'small'),
      filingsLink(cik));
  }

  function valuationSection(model, trade, common) {
    const section = elem('section', undefined, 'driver-context');
    section.append(elem('h3', 'Valuation'));
    const result = valuation(model, common ? trade : null);
    const money = value => value === null ? '—' : '$' + compact.format(value);
    const multiple = value => value === null ? '—' : value.toFixed(1) + '×';
    const list = elem('dl', undefined, 'result-metrics');
    for (const [label, value] of [
      ['Last IEX trade', trade ? '$' + priceAmount.format(trade.price) : '—'],
      ['Market cap', money(result.marketCap)], ['Enterprise value', money(result.enterpriseValue)],
      ['EV / revenue (TTM)', multiple(result.evToRevenue)], ['EV / EBITDA (TTM)', multiple(result.evToEbitda)],
      ['P / E (TTM)', multiple(result.priceToEarnings)],
      ['FCF yield (TTM)', result.freeCashFlowYield === null ? '—' : (100 * result.freeCashFlowYield).toFixed(1) + '%'],
      ['Cover-page shares', result.shares === null ? '—' : compact.format(result.shares)],
    ]) {
      const item = elem('div'); item.append(elem('dt', label), elem('dd', value)); list.append(item);
    }
    section.append(list);
    const inputs = [trade && 'Price ' + date(trade.date), model?.cover_shares && 'shares ' + date(model.cover_shares[1]),
      model?.columns.quarter[0] && 'balance sheet ' + date(model.columns.quarter[0])].filter(Boolean);
    if (inputs.length) section.append(elem('p', inputs.join(' · '), 'small'));
    if (foreignAnnualFiler(model)) section.append(elem('p', 'Multiples are blank for 20-F filers: the cover-page share count may not match the traded depositary share.', 'small'));
    if (!common) section.append(elem('p', 'Multiples are blank because the cover-page shares cannot be tied to this ticker among the issuer’s listings.', 'small'));
    section.append(elem('p', 'Market cap is the last eligible IEX trade, not a consolidated close, times cover-page shares. Enterprise value adds debt and subtracts cash; leases and noncontrolling interests are excluded. Blank means an input is missing.', 'small'),
      elem('p', iexScope, 'small'));
    const attribution = elem('p', undefined, 'small'); attribution.append(link(iexAttribution, iexTerms));
    section.append(attribution);
    return section;
  }

  function releaseTable(table) {
    const columns = [];
    const keyed = table.rows.map(row => {
      const seen = new Map();
      return [row.label, new Map(row.values.map(([name, value]) => {
        const count = seen.get(name) || 0, key = JSON.stringify([name, count]);
        seen.set(name, count + 1);
        if (!columns.includes(key)) columns.push(key);
        return [key, value];
      }))];
    });
    return scrollTable((table.title || 'Release table') + (table.scale ? ' · amounts in ' + table.scale + ' unless labelled' : ''), ['Item', ...columns.map(key => JSON.parse(key)[0] || 'Value')],
      keyed.map(([label, values]) => [label, ...columns.map(key => values.get(key) || '—')]));
  }

  function xbrlTable(facts, form) {
    const periodLabel = fact => (fact.start ? Math.round(days(fact.start, fact.end) / 30.4) + 'M to ' : 'At ') + date(fact.end);
    const sorted = [...facts].sort((a, b) => b.end.localeCompare(a.end) || (b.start || '').localeCompare(a.start || ''));
    const periods = [...new Set(sorted.map(periodLabel))].slice(0, 4);
    const rows = new Map();
    for (const fact of facts) {
      const unit = fact.unit === 'USD' ? '' : ' (' + fact.unit + ')';
      const label = [fact.label, ...fact.members].join(' · ') + unit;
      if (!rows.has(label)) rows.set(label, new Map());
      rows.get(label).set(periodLabel(fact), fact);
    }
    return scrollTable(form + ' · millions for currency and share figures', ['Driver', ...periods],
      [...rows].filter(([, values]) => periods.some(period => values.get(period)?.value != null))
        .map(([label, values]) => [label, ...periods.map(period => {
          const fact = values.get(period);
          return fact ? [link(scaled(fact.value, fact.unit), fact.url)] : '—';
        })]));
  }

  function disclosure(label, children) {
    const details = elem('details', undefined, 'driver-context');
    details.append(elem('summary', label), ...children);
    return details;
  }

  function renderResearch(panel, model, drivers, trade, cik, ticker, common) {
    panel.append(valuationSection(model, trade, common));
    const expectations = elem('section', undefined, 'driver-context');
    expectations.append(elem('h3', 'Market expectations · issuer guidance only'));
    panel.append(expectations);
    if (!drivers) {
      expectations.append(elem('p', 'Guidance and operating drivers are not collected for this company.', 'small'), filingsLink(cik));
      return;
    }
    const release = drivers.release?.url.startsWith(secArchive) ? drivers.release : null;
    const tables = release?.tables || [];
    const guidance = tables.filter(table => table.kind === 'guidance');
    expectations.append(...guidance.map(releaseTable));
    if (!guidance.length) expectations.append(elem('p', 'No guidance table was captured from the latest earnings release.', 'small'));
    expectations.append(elem('p', 'No analyst consensus or third-party estimates are used.', 'small'));
    const operating = tables.filter(table => table.kind === 'operating');
    if (operating.length) panel.append(disclosure('Operating statistics and reconciliations', operating.map(releaseTable)));
    const statements = tables.filter(table => table.kind === 'financial');
    if (statements.length) panel.append(disclosure('Release financial tables', statements.map(releaseTable)));
    for (const form of ['10-Q', '10-K']) {
      const facts = drivers.xbrl.filter(fact => fact.form === form && fact.url.startsWith(secArchive));
      if (facts.length) panel.append(disclosure('Revenue build and operating drivers · ' + form, [xbrlTable(facts, form)]));
    }
    if (release) {
      const source = elem('p', 'Figures only from the issuer’s Exhibit 99.1, filed ' + date(release.filed) + '. ', 'small');
      source.append(link('Read the release on SEC →', release.url));
      panel.append(source);
    }
    panel.append(downloadButton(ticker, model, drivers), filingsLink(cik));
  }

  async function loadPeers(panel, cik, current, ticker, companyName) {
    panel.replaceChildren();
    const status = elem('p', 'Loading peer comparison…', 'small');
    status.setAttribute('role', 'status');
    panel.append(status);
    try {
      const peersIndex = await loadPeersIndex();
      if (current !== generation) return;
      if (peersIndex?.schema_version !== 1 || !peersIndex.by_cik) throw new Error('Unsupported peer snapshot');
      const sic = peersIndex.by_cik[cik] || null;
      const shard = sic ? await loadPeerShard(sic.slice(0, 2)) : null;
      if (current !== generation) return;
      if (shard && (shard.schema_version !== 1 || !Array.isArray(shard.companies))) throw new Error('Unsupported peer shard');
      QuartermarkPeers.render(panel, {cik, ticker, companyName, sic, shard}, {
        elem, link, download, csvText, date, iexAttribution, iexTerms, iexScope,
        loadIndex, loadPeerShard, selectCompany, peersIndex,
      });
    } catch {
      if (current !== generation) return;
      const retry = elem('button', 'Retry data');
      retry.type = 'button';
      retry.addEventListener('click', () => loadPeers(panel, cik, current, ticker, companyName));
      status.textContent = 'Peer comparison data could not be loaded.';
      panel.append(retry);
    }
  }

  async function loadResearch(panel, view, cik, current, ticker, common, companyName) {
    panel.replaceChildren();
    const status = elem('p', 'Loading…', 'small'); status.setAttribute('role', 'status'); panel.append(status);
    const shard = (Number(cik) % 256).toString(16).padStart(2, '0');
    const snapshots = await Promise.allSettled(['financials', 'drivers', 'prices']
      .slice(0, view === 'financials' ? 2 : 3).map(name => getJSON('/search/' + name + '/' + shard + '.json')));
    if (current !== generation) return;
    try {
      const [model, drivers] = snapshots.slice(0, 2).map(result => {
        if (result.status !== 'fulfilled') throw new Error('Research data unavailable');
        return companyModel(result.value, cik);
      });
      let trade = null;
      if (snapshots[2]?.status === 'fulfilled') {
        try { trade = lastTrade(snapshots[2].value, cik, ticker); } catch { /* valuation stays blank */ }
      }
      panel.replaceChildren();
      if (view === 'model') QuartermarkModel.render(panel, {model, drivers, trade, common, company: companyName, ticker,
        foreign: foreignAnnualFiler(model), market: valuation(model, common ? trade : null)}, {elem, link, scrollTable, download});
      else if (view === 'drivers') renderResearch(panel, model, drivers, trade, cik, ticker, common);
      else renderFinancials(panel, model, drivers, cik, ticker);
    } catch {
      const retry = elem('button', 'Retry data'); retry.type = 'button';
      retry.addEventListener('click', () => loadResearch(panel, view, cik, current, ticker, common, companyName));
      status.textContent = 'Research data could not be loaded.';
      panel.append(retry);
    }
  }

  async function loadDriverEvents(panel, cik, current, ticker) {
    panel.replaceChildren(elem('h3', 'Price drivers'));
    const status = elem('p', 'Loading prices and events…', 'small driver-status'); status.setAttribute('role', 'status'); panel.append(status);
    const shard = (Number(cik) % 256).toString(16).padStart(2, '0');
    const snapshots = await Promise.allSettled([
      getJSON('/search/prices/' + shard + '.json'), getJSON('/search/events/' + shard + '.json'), getJSON('/search/events/macro.json'),
      getJSON('/search/drivers/' + shard + '.json'), getJSON('/search/ownership/' + shard + '.json'),
    ]);
    if (current !== generation) return;
    status.textContent = '';
    let failed = false, priced = false;
    let release, secEvents, macroEvents, owned = {};
    try {
      if (snapshots[2].status !== 'fulfilled') throw new Error('Events unavailable');
      macroEvents = eventRows(snapshots[2].value);
    } catch { failed = true; }
    try {
      if (snapshots[1].status !== 'fulfilled') throw new Error('Events unavailable');
      secEvents = eventRows(snapshots[1].value, cik);
    } catch { failed = true; }
    try {
      if (snapshots[3].status !== 'fulfilled') throw new Error('Filing drivers unavailable');
      release = companyModel(snapshots[3].value, cik)?.release;
    } catch { failed = true; }
    try {
      if (snapshots[4].status !== 'fulfilled') throw new Error('Ownership unavailable');
      owned = ownershipData(snapshots[4].value, cik);
    } catch { failed = true; }
    try {
      if (snapshots[0].status !== 'fulfilled') throw new Error('IEX prices unavailable');
      const value = priceData(snapshots[0].value, cik, ticker);
      const moves = filingMatches(value.moves, {release, secEvents, macroEvents, insiders: owned.insiders, holdings: owned.institutions?.[ticker]});
      const latest = [value.event_sources.macro_latest_at, ...(macroEvents || []).map(event => event.timestamp)]
        .filter(Boolean).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
      panel.append(priceSection(snapshots[0].value, {...value, moves, event_sources: {...value.event_sources, macro_latest_at: latest}}, ticker));
      priced = true;
    } catch {
      failed = true;
      panel.append(elem('p', 'IEX price data is unavailable for this ticker. No price moves are shown.', 'small'));
    }
    const context = elem('details', undefined, 'driver-context'); context.append(elem('summary', 'SEC and macro context'));
    context.open = !priced;
    snapshots.slice(1, 3).forEach((result, index) => {
      const isSEC = index === 0;
      try {
        if (result.status !== 'fulfilled') throw new Error('Events unavailable');
        context.append(eventSection(isSEC ? 'SEC filings' : 'Macro · Personal Income and Outlays', result.value, isSEC ? cik : null, isSEC ? 5 : 3));
      } catch {
        failed = true;
        context.append(elem('p', (isSEC ? 'SEC filing events' : 'Macro releases') + ' are unavailable. Try again.', 'small'));
      }
    });
    panel.append(context);
    if (failed) {
      const retry = elem('button', 'Retry data'); retry.type = 'button';
      retry.addEventListener('click', () => loadDriverEvents(panel, cik, current, ticker)); panel.append(retry);
      status.textContent = 'Some price or event data could not be loaded.';
    } else { status.textContent = 'Prices and event context loaded.'; status.setAttribute('data-complete', ''); }
    panel.append(elem('p', 'Events are temporal context, not proof of a price cause. Windows run between observed IEX trades; SEC times are acceptance proxies. ' +
      'Exhibit 99.1 matches use the SEC acceptance time when captured, otherwise the filing date; Form 4 and 13F matches use filing dates only. ' +
      'They cover the latest release, up to 20 recent insider transactions and the largest holders. ' +
      'Macro matches cover BEA releases; BLS and BTS release times are not captured. No news feed is connected.', 'small driver-note'));
  }

  function renderHistory(data, panel) {
    const kinds = ['Quarter', 'Annual'].filter(kind => periods(data, kind).length);
    const switcher = elem('div', undefined, 'period-controls'), content = elem('div');
    const buttons = kinds.map(kind => {
      const option = elem('button', kind === 'Quarter' ? 'Quarterly' : 'Annual'); option.type = 'button';
      option.setAttribute('aria-pressed', String(kind === kinds[0]));
      option.addEventListener('click', () => {
        buttons.forEach(other => other.setAttribute('aria-pressed', String(other === option)));
        content.replaceChildren(historyTable(data, kind));
      });
      switcher.append(option); return option;
    });
    content.append(historyTable(data, kinds[0]));
    panel.append(switcher, content, elem('p', 'Values link to original SEC filings. — means unavailable. y/y uses the same filing’s prior-year figure where available. Otherwise restatements and disposals can distort it.', 'small'));
  }

  function renderCompany(data, cik, ticker, estimates) {
    const chosen = data.aliases.find(row => row[0] === ticker) || data.aliases.find(row => row[2]) || data.aliases[0];
    const title = elem('h2', chosen[1]); title.id = 'company-title'; title.tabIndex = -1;
    const latest = latestPeriod(data);
    const current = generation;
    company.append(title, elem('p', [chosen[0], chosen[2]].filter(Boolean).join(' · '), 'listing'));
    const question = elem('a', 'Research a question about this company');
    question.href = '/research/?' + new URLSearchParams({cik, ticker: chosen[0]});
    const start = elem('p'); start.append(question); company.append(start);
    const overview = elem('div'); overview.id = 'result-overview';
    const drivers = elem('section', undefined, 'driver-context'); drivers.id = 'result-drivers';
    loadDriverEvents(drivers, cik, current, chosen[0]);
    overview.append(drivers, altData(data, cik, estimates, current));
    const reported = elem('section', undefined, 'driver-context'); reported.append(elem('h3', 'Reported results'));
    if (!latest) {
      reported.append(elem('p', 'No supported financial results in the published SEC data.', 'small'));
    } else {
      reported.append(elem('p', 'Reported · ' + (latest.kind === 'Quarter' ? 'Quarter' : 'Year') + ' ended ' + date(latest.end), 'small'));
      const stats = elem('dl', undefined, 'result-metrics');
      for (const metric of metrics) {
        const group = elem('div'), value = elem('dd');
        appendFact(value, metric, latest.values[metric]); appendGrowth(value, data, latest.kind, latest.end, metric);
        group.append(elem('dt', metric), value); stats.append(group);
      }
      reported.append(stats);
      if (metrics.some(metric => yearOnYear(data, latest.kind, latest.end, metric) !== null)) {
        reported.append(elem('p', 'y/y uses the same filing’s prior-year figure where available. Otherwise restatements and disposals can distort it.', 'small'));
      }
    }
    overview.append(reported);
    const historyPanel = elem('div'); historyPanel.id = 'result-history'; historyPanel.hidden = true;
    const financialsPanel = elem('div'); financialsPanel.id = 'result-financials'; financialsPanel.hidden = true;
    const peersPanel = elem('div'); peersPanel.id = 'result-peers'; peersPanel.hidden = true;
    const researchPanel = elem('div'); researchPanel.id = 'result-research'; researchPanel.hidden = true;
    const modelPanel = elem('div'); modelPanel.id = 'result-model'; modelPanel.hidden = true;
    const ownership = elem('div'); ownership.id = 'result-ownership'; ownership.hidden = true;
    const lettersPanel = elem('div'); lettersPanel.id = 'result-letters'; lettersPanel.hidden = true;
    const panels = [['Overview', overview], ...(latest ? [['History', historyPanel]] : []),
      ['Financials', financialsPanel], ['Peer Comps', peersPanel], ['Drivers & Guidance', researchPanel],
      ['Model & Pitch', modelPanel], ['Ownership', ownership], ['Letter Scanner', lettersPanel]];
    const controls = elem('div', undefined, 'result-controls');
    controls.setAttribute('role', 'group'); controls.setAttribute('aria-label', 'Company views');
    const buttons = panels.map(([label, panel]) => {
      const button = elem('button', label); button.type = 'button';
      button.setAttribute('aria-controls', panel.id); button.setAttribute('aria-pressed', String(panel === overview));
      controls.append(button);
      button.addEventListener('click', () => {
        if (panel === modelPanel && !panel.hasChildNodes()) loadResearch(panel, 'model', cik, current, chosen[0], isCommonListing(chosen[0], data.aliases), chosen[1]);
        panels.forEach(([, other]) => { other.hidden = other !== panel; });
        buttons.forEach(other => other.setAttribute('aria-pressed', String(other === button)));
        if (panel === historyPanel && !panel.hasChildNodes()) renderHistory(data, panel);
        if (panel === ownership && !panel.hasChildNodes()) loadOwnership(panel, cik, current, chosen[0]);
        if (panel === lettersPanel && !panel.hasChildNodes()) loadLetters(panel, cik, current, chosen[0]);
        if (panel === financialsPanel && !panel.hasChildNodes()) loadResearch(panel, 'financials', cik, current, chosen[0], isCommonListing(chosen[0], data.aliases));
        if (panel === peersPanel && !panel.hasChildNodes()) loadPeers(panel, cik, current, chosen[0], chosen[1]);
        if (panel === researchPanel && !panel.hasChildNodes()) loadResearch(panel, 'drivers', cik, current, chosen[0], isCommonListing(chosen[0], data.aliases));
      });
      return button;
    });
    company.append(controls, ...panels.map(([, panel]) => panel));
    company.hidden = false;
    document.title = chosen[1] + ' · Quartermark';
    title.focus({preventScroll: true});
  }

  async function activeEstimates(estimates) {
    if (!estimates?.length) return [];
    try {
      const scoreboard = await getJSON('/api/v1/scoreboard.json', {cache: 'no-cache'});
      const active = new Set(scoreboard.receipts.filter(row => row.headline && row.status === 'Pending' && row.estimate)
        .map(row => '/components/receipts/' + row.id + '/'));
      return estimates.filter(estimate => active.has(estimate.receipt));
    } catch { return []; }
  }

  async function loadCompany() {
    const current = ++generation;
    reset();
    const params = new URLSearchParams(location.search), cik = params.get('cik');
    document.body.classList.add('has-query');
    if (!/^\d{10}$/.test(cik || '')) { companyStatus.textContent = 'Company not found. Search above.'; return; }
    companyStatus.textContent = 'Loading company…';
    try {
      const shard = (Number(cik) % 256).toString(16).padStart(2, '0');
      const data = (await getJSON('/search/data/' + shard + '.json'))[cik];
      const estimates = await activeEstimates(data?.estimates);
      if (current !== generation) return;
      companyStatus.textContent = '';
      if (data) renderCompany(data, cik, params.get('ticker'), estimates);
      else companyStatus.textContent = 'Company not found. Search above.';
    } catch {
      if (current === generation) companyStatus.textContent = 'Company data unavailable. Search again to retry.';
    }
  }

  function selectCompany(selected) {
    const next = new URL(selected.href, location.origin).searchParams.get('ticker');
    if (next) query.value = next;
    history.pushState(null, '', selected.href);
    loadCompany();
  }

  function restore() {
    const params = new URLSearchParams(location.search);
    query.value = params.get('q') || params.get('ticker') || '';
    if (params.has('cik')) loadCompany();
    else search();
  }

  document.querySelector('#search-form').addEventListener('submit', event => { event.preventDefault(); search(true); });
  query.addEventListener('input', () => search());
  // Chromium also fires `search` after Enter/submit. Only use it for clearing;
  // otherwise it erases the company just selected by the submit handler.
  query.addEventListener('search', () => { if (!query.value.trim()) search(); });
  results.addEventListener('click', event => {
    const selected = event.target.closest('a');
    if (!selected || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); selectCompany(selected);
  });
  window.addEventListener('popstate', restore);
  restore();
})();
