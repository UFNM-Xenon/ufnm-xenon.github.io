const searchPrefix = "";
const operatingCoverage = {"/components/company/alhc/": {"name": "Alignment", "measure": "monthly enrollment"}, "/components/company/cnc/": {"name": "Centene", "measure": "monthly enrollment"}, "/components/company/cvs/": {"name": "CVS / Aetna", "measure": "monthly enrollment"}, "/components/company/elv/": {"name": "Elevance", "measure": "monthly enrollment"}, "/components/company/hum/": {"name": "Humana", "measure": "monthly enrollment"}, "/components/company/unh/": {"name": "UnitedHealth", "measure": "monthly enrollment"}, "/components/company/czr/": {"name": "Caesars", "measure": "New Jersey gaming revenue"}, "/components/company/dkng/": {"name": "DraftKings", "measure": "New Jersey gaming revenue"}, "/components/company/flut/": {"name": "Flutter / FanDuel", "measure": "New Jersey gaming revenue"}, "/components/company/betmgm/": {"name": "BetMGM joint venture", "measure": "New Jersey gaming revenue"}, "sec:0001046179": {"name": "TSMC", "supplier": true}};
const sectorCoverage = {"0000019617": "fdic_bankfind", "0000070858": "fdic_bankfind", "0000072971": "fdic_bankfind", "0000831001": "fdic_bankfind", "0000036104": "fdic_bankfind", "0000713676": "fdic_bankfind", "0000092230": "fdic_bankfind", "0000927628": "fdic_bankfind", "0000027904": "usdot_airline_majors", "0000006201": "usdot_airline_majors", "0000100517": "usdot_airline_majors", "0000092380": "usdot_airline_majors", "0000766421": "usdot_airline_majors", "0001158463": "usdot_airline_majors", "0001670076": "usdot_airline_majors"};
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

  // Pure data-selection helpers are exercised by Node without a browser or network.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {normalize, rankedCompanies, latestPeriod, periods, unreportedQuarters, yearOnYear, eventRows, priceData, eventCoverage, possibleSplit};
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
  const compact = new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 2});
  const date = value => new Intl.DateTimeFormat('en-GB', {dateStyle: 'medium', timeZone: 'UTC'}).format(new Date(value + 'T00:00:00Z'));
  let indexPromise, generation = 0;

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
    const amount = Math.abs(change).toFixed(1);
    target.append(elem('small', (amount === '0.0' ? '' : change > 0 ? '+' : '−') + amount + '% y/y' +
      (metric === 'Revenue' && change <= -30 ? ' · possible disposal or restatement' : ''), 'growth'));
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
    const wrap = elem('div', undefined, 'table-scroll sector-table');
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

  function sectorDisclosure(cik, feed, current) {
    const details = elem('details', undefined, 'driver-context');
    const summary = elem('summary', 'Regulator reference data');
    const content = elem('div'), status = elem('p', undefined, 'small');
    status.setAttribute('role', 'status');
    details.append(summary, status, content);
    details.append(elem('p', 'Background, not a leading signal: regulators can publish this after the company reports.', 'small'));
    let loading = false, loaded = false;
    details.addEventListener('toggle', async () => {
      if (!details.open || loading || loaded || current !== generation) return;
      loading = true;
      status.textContent = 'Loading sector data…';
      try {
        const payload = await getJSON('/search/sector/' + cik + '.json');
        if (current !== generation) return;
        if (payload.cik !== cik || payload.feed !== feed || payload.source_url !== sectorSources[feed] ||
            !payload.quarters?.length || !payload.metrics?.length) throw new Error('Sector data unavailable');
        const entity = payload.entity;
        const ids = feed === 'fdic_bankfind' ? 'CERT ' + entity.cert + ' · RSSD ' + entity.rssd :
          entity.carrier_code + ' · airline ID ' + entity.airlineid;
        const credit = elem('p', undefined, 'small');
        credit.append(link(payload.attribution, payload.source_url));
        content.append(elem('p', entity.name + ' · ' + ids + ' · Mapping effective from ' + date(entity.effective_from), 'small'),
          sectorTable(payload), credit,
          elem('p', 'Source as of ' + (payload.as_of ? date(payload.as_of) : 'unavailable') +
            ' · Snapshot ' + date(payload.snapshot_at.slice(0, 10)) + ' UTC', 'small'),
          elem('p', payload.scope_notice, 'small'));
        status.textContent = '';
        loaded = true;
      } catch {
        if (current === generation) status.textContent = 'Sector data unavailable. Close and reopen to retry.';
      } finally {
        loading = false;
      }
    });
    return details;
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

  function priceSection(payload, cik, ticker) {
    const value = priceData(payload, cik, ticker), section = elem('section', undefined, 'driver-context');
    section.append(elem('h3', 'Largest IEX-only moves'), elem('p', date(payload.since) + '–' + date(payload.through) +
      ' · ' + value.candidate_count + ' comparable daily change' + (value.candidate_count === 1 ? '' : 's'), 'small'));
    const list = elem('ul', undefined, 'driver-events');
    for (const move of value.moves) {
      const item = elem('li'), day = elem('time', date(move.date)), detail = elem('div'); day.dateTime = move.date;
      detail.append(elem('strong', (move.return_pct > 0 ? '+' : '') + move.return_pct.toFixed(2) + '%'));
      detail.append(elem('small', '$' + priceAmount.format(move.previous_price) + ' → $' + priceAmount.format(move.price)));
      if (move.events.length) {
        const matches = elem('details'), summary = elem('summary', move.events.length + ' event match' + (move.events.length === 1 ? '' : 'es'));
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
      ' · BEA latest stored release ' + (sources.macro_latest_at ? date(new Date(sources.macro_latest_at).toISOString().slice(0, 10)) : 'unavailable') +
      '. Later BEA releases are not checked.', 'small'));
    section.append(elem('p', 'Last eligible IEX trades, not official or consolidated closes. Unadjusted: splits, dividends and other corporate actions can dominate these changes.', 'small'));
    section.append(elem('p', 'IEX data does not reflect trading activity on markets other than IEX. Reference only, not a basis for making trading decisions.', 'small'));
    const attribution = elem('p', undefined, 'small'); attribution.append(link(iexAttribution, iexTerms));
    section.append(attribution, link('IEX source captures →', iexCatalog));
    return section;
  }

  async function loadDriverEvents(panel, cik, current, ticker) {
    panel.replaceChildren();
    const status = elem('p', 'Loading prices and events…', 'small driver-status'); status.setAttribute('role', 'status'); panel.append(status);
    const shard = (Number(cik) % 256).toString(16).padStart(2, '0');
    const snapshots = await Promise.allSettled([
      getJSON('/search/prices/' + shard + '.json'), getJSON('/search/events/' + shard + '.json'), getJSON('/search/events/macro.json'),
    ]);
    if (current !== generation) return;
    status.textContent = '';
    let failed = false;
    try {
      if (snapshots[0].status !== 'fulfilled') throw new Error('IEX prices unavailable');
      panel.append(priceSection(snapshots[0].value, cik, ticker));
    } catch {
      failed = true;
      panel.append(elem('p', 'IEX price data is unavailable for this ticker. No price moves are shown.', 'small'));
    }
    const context = elem('details', undefined, 'driver-context'); context.append(elem('summary', 'SEC and macro context'));
    snapshots.slice(1).forEach((result, index) => {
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
    panel.append(elem('p', 'Events are temporal context, not proof of a price cause. Windows run between observed IEX trades; SEC times are acceptance proxies. No news feed is connected.', 'small driver-note'));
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
    const overview = elem('div'); overview.id = 'result-overview';
    if (!latest) {
      overview.append(elem('p', 'No supported financial results in the published SEC data.', 'small'), operatingData(data, estimates, cik));
    } else {
      overview.append(elem('p', 'Reported · ' + (latest.kind === 'Quarter' ? 'Quarter' : 'Year') + ' ended ' + date(latest.end), 'small'));
      const stats = elem('dl', undefined, 'result-metrics');
      for (const metric of metrics) {
        const group = elem('div'), value = elem('dd');
        appendFact(value, metric, latest.values[metric]); appendGrowth(value, data, latest.kind, latest.end, metric);
        group.append(elem('dt', metric), value); stats.append(group);
      }
      overview.append(stats);
      if (metrics.some(metric => yearOnYear(data, latest.kind, latest.end, metric) !== null)) {
        overview.append(elem('p', 'y/y uses the same filing’s prior-year figure where available. Otherwise restatements and disposals can distort it.', 'small'));
      }
      overview.append(operatingData(data, estimates, cik));
    }
    const sectorFeed = sectorCoverage[cik];
    if (Object.prototype.hasOwnProperty.call(sectorSources, sectorFeed)) {
      overview.append(sectorDisclosure(cik, sectorFeed, current));
    }
    const historyPanel = elem('div'); historyPanel.id = 'result-history'; historyPanel.hidden = true;
    const drivers = elem('div'); drivers.id = 'result-drivers'; drivers.hidden = true;
    const panels = [['Overview', overview], ...(latest ? [['History', historyPanel]] : []), ['Price drivers', drivers]];
    const controls = elem('div', undefined, 'result-controls');
    controls.setAttribute('role', 'group'); controls.setAttribute('aria-label', 'Company views');
    const buttons = panels.map(([label, panel]) => {
      const button = elem('button', label); button.type = 'button';
      button.setAttribute('aria-controls', panel.id); button.setAttribute('aria-pressed', String(panel === overview));
      controls.append(button);
      button.addEventListener('click', () => {
        panels.forEach(([, other]) => { other.hidden = other !== panel; });
        buttons.forEach(other => other.setAttribute('aria-pressed', String(other === button)));
        if (panel === historyPanel && !panel.hasChildNodes()) renderHistory(data, panel);
        if (panel === drivers && !panel.hasChildNodes()) loadDriverEvents(panel, cik, current, chosen[0]);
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
