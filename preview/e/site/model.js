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
