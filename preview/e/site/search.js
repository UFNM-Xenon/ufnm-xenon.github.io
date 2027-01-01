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
