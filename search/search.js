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

  // --- Price driver workflow. The reader's price file is parsed here and never sent anywhere. ---
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const isoDay = (year, month, day) => {
    const value = String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
    return validDate(value) ? value : null;
  };

  function splitRow(line, delimiter) {
    const cells = []; let cell = '', quoted = false;
    for (const char of line) {
      if (char === '"') quoted = !quoted;
      else if (char === delimiter && !quoted) { cells.push(cell.trim()); cell = ''; }
      else cell += char;
    }
    return [...cells, cell.trim()];
  }

  // Returns the readings a date allows; numeric dates may be month-first or day-first.
  function readDate(text) {
    const value = text.trim();
    let match = /^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})(?:$|[T ])/.exec(value);
    if (match) { const day = isoDay(match[1], match[2], match[3]); return {monthFirst: day, dayFirst: day}; }
    match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:$|[ ,])/.exec(value);
    if (match) {
      const year = match[3].length === 2 ? '20' + match[3] : match[3];
      return {monthFirst: isoDay(year, match[1], match[2]), dayFirst: isoDay(year, match[2], match[1])};
    }
    match = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/.exec(value) || /^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ,]+(\d{4}|\d{2})/.exec(value);
    if (!match) return {monthFirst: null, dayFirst: null};
    const named = /^[A-Za-z]/.test(match[1]), month = months.indexOf((named ? match[1] : match[2]).toLowerCase()) + 1;
    const day = month ? isoDay(match[3].length === 2 ? '20' + match[3] : match[3], month, named ? match[2] : match[1]) : null;
    return {monthFirst: day, dayFirst: day};
  }

  function readPrice(text, delimiter) {
    let value = text.replace(/[$€£\s]/g, '');
    if (delimiter !== ',' && /^\d{1,3}(?:\.\d{3})*,\d+$|^\d+,\d+$/.test(value)) value = value.replaceAll('.', '').replace(',', '.');
    value = value.replaceAll(',', '');
    return /^\d+(?:\.\d+)?$/.test(value) && Number(value) > 0 ? Number(value) : null;
  }

  function parsePrices(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim());
    const wanted = ['adj close', 'adj. close', 'adjusted close', 'close/last', 'close', 'last price', 'px_last', 'price', 'last'];
    let header, delimiter, dateColumn, priceColumn, start;
    for (let i = 0; i < Math.min(lines.length, 20) && !header; i++) {
      for (const candidate of [',', ';', '\t']) {
        const names = splitRow(lines[i], candidate).map(name => name.toLowerCase().replace(/[*"]+/g, '').trim());
        const dates = names.findIndex(name => ['date', 'dates', 'datetime', 'trade date', 'pricing date'].includes(name));
        const price = wanted.map(name => names.indexOf(name)).find(index => index >= 0);
        if (dates >= 0 && price !== undefined) { header = names; delimiter = candidate; dateColumn = dates; priceColumn = price; start = i + 1; break; }
      }
    }
    if (!header) throw new Error('Could not find a Date column and a Close or Price column.');
    const raw = [];
    for (const line of lines.slice(start)) {
      const cells = splitRow(line, delimiter), day = readDate(cells[dateColumn] || ''), price = readPrice(cells[priceColumn] || '', delimiter);
      if ((day.monthFirst || day.dayFirst) && price) raw.push({day, price});
    }
    const usable = ['monthFirst', 'dayFirst'].filter(order => raw.length && raw.every(row => row.day[order]));
    if (!usable.length) throw new Error('Could not read the dates. Use one date format, such as 2026-12-24.');
    const weekends = order => raw.filter(row => [0, 6].includes(new Date(row.day[order]).getUTCDay())).length;
    const same = raw.every(row => row.day.monthFirst === row.day.dayFirst);
    if (usable.length === 2 && !same && weekends('monthFirst') === weekends('dayFirst')) throw new Error('Could not tell day from month in the dates. Use a format such as 2026-12-24.');
    const order = usable.sort((a, b) => weekends(a) - weekends(b))[0], byDay = new Map();
    for (const row of raw) {
      const day = row.day[order];
      if (byDay.has(day) && byDay.get(day) !== row.price) throw new Error('The file has two different prices for ' + day + '. Use one stock per file.');
      byDay.set(day, row.price);
    }
    const rows = [...byDay].map(([day, price]) => ({date: day, price})).sort((a, b) => a.date.localeCompare(b.date));
    if (rows.length < 30) throw new Error('Load at least 30 daily prices.');
    const gaps = rows.slice(1).map((row, i) => daysBetween(row.date, rows[i].date)).sort((a, b) => a - b);
    if (gaps[Math.floor(gaps.length / 2)] > 1) throw new Error('This looks like weekly or monthly data. Load daily prices.');
    return {rows, column: header[priceColumn], adjusted: header[priceColumn].startsWith('adj')};
  }

  // 16:00 in New York for that date, in either daylight-saving state.
  const newYorkHour = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23'});
  function sessionClose(day) {
    const guess = Date.parse(day + 'T20:00:00Z'), hour = Number(newYorkHour.format(guess));
    return guess + (16 - hour) * 3600000;
  }

  // Filing time against the regular 9:30 to 16:00 New York session. Weekends count as closed.
  const newYorkClock = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23'});
  function filedWhen(timestamp) {
    if (!timestamp) return 'time unavailable';
    const part = Object.fromEntries(newYorkClock.formatToParts(new Date(timestamp)).map(piece => [piece.type, piece.value]));
    const minutes = Number(part.hour) * 60 + Number(part.minute);
    if (['Sat', 'Sun'].includes(part.weekday)) return 'filed at the weekend';
    return minutes < 570 ? 'filed before the open' : minutes < 960 ? 'filed during trading' : 'filed after the close';
  }

  const median = values => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };

  // Matches are about timing only. A window runs from one close to the next.
  // Relative moves subtract the index or peer move. They are not adjusted for beta.
  function explainMoves(rows, events, coverage, benchmark = null, limit = 10, relative = false) {
    const market = new Map((benchmark || []).map(row => [row.date, row.price]));
    const from = Date.parse(coverage.since), through = Date.parse(coverage.through);
    const timed = events.map(event => ({...event, at: event.timestamp ? Date.parse(event.timestamp) : null}));
    const windows = [];
    for (let i = 1; i < rows.length; i++) {
      const before = rows[i - 1], now = rows[i];
      if (daysBetween(now.date, before.date) > 6) continue;
      const start = sessionClose(before.date), end = sessionClose(now.date);
      const matches = timed.filter(event => event.at !== null ? event.at > start && event.at <= end : event.date > before.date && event.date <= now.date);
      const return_pct = 100 * (now.price / before.price - 1);
      const market_pct = market.has(now.date) && market.has(before.date) ? 100 * (market.get(now.date) / market.get(before.date) - 1) : null;
      windows.push({date: now.date, previous_date: before.date, previous_price: before.price, price: now.price,
        return_pct, market_pct, relative_pct: market_pct === null ? null : return_pct - market_pct,
        covered: start >= from && end <= through, events: matches, earnings: matches.some(event => event.earnings)});
    }
    const inHistory = windows.filter(row => row.covered), covered = relative ? inHistory.filter(row => row.relative_pct !== null) : inHistory;
    const size = row => Math.abs(relative ? row.relative_pct : row.return_pct);
    const top = [...covered].sort((a, b) => size(b) - size(a) || b.date.localeCompare(a.date)).slice(0, limit);
    // A large move must not vanish just because the index file has a gap.
    const missedTop = relative ? [...inHistory].sort((a, b) => Math.abs(b.return_pct) - Math.abs(a.return_pct)).slice(0, limit).filter(row => row.relative_pct === null) : [];
    // Every earnings window in the filing history, even one the comparison file lacks.
    const reactions = inHistory.filter(row => row.earnings).reverse();
    return {top, missedTop, reactions, relative, windows: covered.length, uncovered: windows.length - inHistory.length, unpriced: inHistory.length - covered.length,
      first: covered[0]?.date || null, last: covered.at(-1)?.date || null,
      earningsWindows: covered.filter(row => row.earnings).length, topEarnings: top.filter(row => row.earnings).length,
      topUnmatched: top.filter(row => !row.events.length).length,
      earningsMedian: median(covered.filter(row => row.earnings).map(size)), otherMedian: median(covered.filter(row => !row.earnings).map(size))};
  }

  // Pure data-selection helpers are exercised by Node without a browser or network.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {normalize, rankedCompanies, latestPeriod, periods, unreportedQuarters, yearOnYear, eventRows, priceData, eventCoverage, possibleSplit, parsePrices, sessionClose, filedWhen, explainMoves};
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

  const signed = (value, unit = '%') => (value > 0 ? '+' : value < 0 ? '−' : '') + Math.abs(value).toFixed(1) + unit;

  function moveChart(rows, result) {
    const space = 'http://www.w3.org/2000/svg', shape = (tag, attributes) => {
      const element = document.createElementNS(space, tag);
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
      return element;
    };
    const shown = rows.filter(row => row.date >= result.first && row.date <= result.last);
    const low = Math.min(...shown.map(row => row.price)), high = Math.max(...shown.map(row => row.price));
    const x = index => 6 + 588 * index / Math.max(shown.length - 1, 1), y = price => 170 - 156 * (price - low) / Math.max(high - low, 1e-9);
    const chart = shape('svg', {viewBox: '0 0 600 180', class: 'move-chart', role: 'img', 'aria-label': 'Price line with the largest moves marked. The same moves are listed below.'});
    chart.append(shape('polyline', {points: shown.map((row, i) => x(i).toFixed(1) + ',' + y(row.price).toFixed(1)).join(' '), class: 'move-line'}));
    const places = new Map(shown.map((row, i) => [row.date, i]));
    for (const move of result.top) chart.append(shape('circle', {cx: x(places.get(move.date)).toFixed(1), cy: y(move.price).toFixed(1), r: 5,
      class: move.earnings ? 'move-earnings' : 'move-other'}));
    return chart;
  }

  function matchFile(result, ticker) {
    const quote = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
    const lines = [['Ticker', 'Date', 'Move %', 'Index or peer %', 'Relative move (points)', 'Matched events', 'Sources']];
    for (const move of result.top) lines.push([ticker, move.date, move.return_pct.toFixed(2), move.market_pct === null ? '' : move.market_pct.toFixed(2),
      move.relative_pct === null ? '' : move.relative_pct.toFixed(2),
      move.events.map(event => event.title).join('; '), move.events.map(event => event.source_url).join(' ')]);
    return lines.map(line => line.map(quote).join(',')).join('\r\n');
  }

  function earningsDates(events, coverage) {
    const section = elem('div'), list = elem('ul', undefined, 'driver-events'), rows = events.filter(event => event.earnings);
    section.append(elem('h4', 'Earnings dates'));
    if (!rows.length) {
      section.append(elem('p', 'No labelled earnings filings. Foreign companies often file results on Form 6-K, which is not labelled.', 'small'));
      return section;
    }
    for (const event of rows.slice(0, 9)) {
      const item = elem('li'), day = elem('time', date(event.date)), detail = elem('div'); day.dateTime = event.timestamp || event.date;
      detail.append(link(event.title, event.source_url), elem('small', filedWhen(event.timestamp))); item.append(day, detail); list.append(item);
    }
    section.append(list, elem('p', 'Filings up to ' + date(coverage.through.slice(0, 10)) + '. Add a price file to see how the stock moved on each one.', 'small'));
    return section;
  }

  function earningsReactions(result, ticker) {
    const section = elem('div'), list = elem('ul', undefined, 'driver-events');
    section.append(elem('h4', 'How ' + ticker + ' moved on earnings'));
    for (const move of result.reactions) {
      const item = elem('li'), day = elem('time', date(move.date)), detail = elem('div'); day.dateTime = move.date;
      detail.append(elem('strong', signed(move.return_pct)));
      if (move.market_pct !== null) detail.append(elem('small', signed(move.relative_pct, ' points') + ' against index or peer'));
      const matches = elem('ul', undefined, 'driver-matches');
      for (const event of move.events.filter(event => event.earnings)) {
        const row = elem('li'); row.append(link(event.title, event.source_url), elem('small', filedWhen(event.timestamp))); matches.append(row);
      }
      detail.append(matches); item.append(day, detail); list.append(item);
    }
    section.append(list);
    return section;
  }

  function moveResults(rows, benchmark, events, coverage, ticker, name, hasEarnings, relative) {
    const result = explainMoves(rows, events, coverage, benchmark, 10, relative), output = elem('div');
    if (!result.top.length) {
      output.append(elem('p', 'None of these dates fall inside our filing history, ' + date(coverage.since) + ' to ' + date(coverage.through.slice(0, 10)) + '.', 'small'));
      return output;
    }
    const unit = relative ? ' points' : '%';
    const finding = !hasEarnings ? 'This company has no labelled earnings filings. Foreign companies often file results on Form 6-K, which is not labelled.' :
      result.topEarnings + ' of the ' + result.top.length + ' largest moves' + (relative ? ' against the index or peer' : '') + ' came with an earnings filing.' +
      (result.earningsWindows >= 3 ? ' A typical earnings window moved ' + result.earningsMedian.toFixed(1) + unit + ', against ' + result.otherMedian.toFixed(1) + unit + ' on other days.' : '');
    output.append(elem('p', finding, 'move-finding'));
    output.append(elem('p', date(result.first) + '–' + date(result.last) + ' · ' + result.windows + ' daily moves checked' +
      (result.uncovered ? ' · ' + result.uncovered + ' outside our filing history and left out' : '') +
      (result.unpriced ? ' · ' + result.unpriced + ' left out because the index or peer file lacks a price' : ''), 'small'));
    if (result.missedTop.length) output.append(elem('p', 'Large moves not ranked here because the index or peer file has a gap: ' +
      result.missedTop.map(move => date(move.date) + ' (' + signed(move.return_pct) + ')').join(', ') + '.', 'move-gap'));
    output.append(moveChart(rows, result), elem('p', 'Filled dot: earnings filing in the window. Hollow dot: other large move.', 'small'));
    const list = elem('ol', undefined, 'driver-events');
    for (const move of result.top) {
      const item = elem('li'), day = elem('time', date(move.date)), detail = elem('div'); day.dateTime = move.date;
      detail.append(elem('strong', relative ? signed(move.relative_pct, ' points') + ' against index or peer' : signed(move.return_pct)));
      if (relative) detail.append(elem('small', ticker + ' ' + signed(move.return_pct) + ' · Index or peer ' + signed(move.market_pct)));
      else if (move.market_pct !== null) detail.append(elem('small', 'Index or peer: ' + signed(move.market_pct)));
      if (move.events.length) {
        const matches = elem('ul', undefined, 'driver-matches');
        for (const event of move.events) { const row = elem('li'); row.append(link(event.title, event.source_url)); matches.append(row); }
        detail.append(matches);
      } else detail.append(elem('small', 'No filing or tracked US release in this window.'));
      if (possibleSplit(move)) detail.append(elem('small', 'Possible share split. Check that the file uses adjusted prices.'));
      const [year, month, number] = move.date.split('-'), [fromYear, fromMonth, fromDay] = move.previous_date.split('-');
      const news = link('Search news for this move →', 'https://www.google.com/search?' + new URLSearchParams({q: name + ' stock', tbm: 'nws',
        tbs: 'cdr:1,cd_min:' + [fromMonth, fromDay, fromYear].join('/') + ',cd_max:' + [month, number, year].join('/')}));
      news.rel = 'noopener noreferrer'; news.target = '_blank'; detail.append(news);
      item.append(day, detail); list.append(item);
    }
    const save = elem('button', 'Download these matches (CSV)'); save.type = 'button';
    save.addEventListener('click', () => {
      const url = URL.createObjectURL(new Blob([matchFile(result, ticker)], {type: 'text/csv'})), anchor = link('', url);
      anchor.download = ticker + '-price-drivers.csv'; anchor.click(); URL.revokeObjectURL(url);
    });
    if (relative) output.append(elem('p', 'Relative move is the stock’s move minus the index or peer move. A stock that usually swings more than the market will still show some market moves here.', 'small'));
    output.append(list);
    if (result.reactions.length) output.append(earningsReactions(result, ticker));
    output.append(save, elem('p', 'A match means the event fell between two closes, not that it caused the move. Windows use 16:00 New York closes, so early-close days can be off by hours.', 'small'));
    return output;
  }

  function driverWorkflow(cik, ticker, name, filings, macro, calendar, prices) {
    const section = elem('section', undefined, 'driver-context move-workflow');
    section.append(elem('h3', 'What moved ' + ticker + '?'),
      elem('p', 'Load a daily price file to match its biggest moves to filings and US macro releases since ' + date(filings.since) + '. The file stays in this browser and is not uploaded.', 'small'));
    const picker = (id, text) => {
      const wrap = elem('div', undefined, 'move-file'), label = elem('label', text), input = elem('input');
      label.htmlFor = id; input.id = id; input.type = 'file'; input.accept = '.csv,.txt,.tsv'; wrap.append(label, input); section.append(wrap); return input;
    };
    const stockFile = picker('stock-file', ticker + ' daily prices (CSV)'), marketFile = picker('market-file', 'Index or peer to compare (optional, lets you rank by relative move)');
    const help = elem('details', undefined, 'price-help'), steps = elem('ol');
    help.append(elem('summary', 'Where to get a price file'));
    const step = (...parts) => { const row = elem('li'); row.append(...parts); steps.append(row); };
    // Nasdaq writes share classes with a dot, where SEC tickers use a hyphen.
    step('Open ', link(ticker + ' price history on Nasdaq.com →', 'https://www.nasdaq.com/market-activity/stocks/' + encodeURIComponent(ticker.toLowerCase().replaceAll('-', '.')) + '/historical'), '.');
    step('Choose a range that reaches ' + date(filings.since) + ', then download the file.');
    step('For the index, do the same with ', link('SPY, an S&P 500 fund →', 'https://www.nasdaq.com/market-activity/etf/spy/historical'), '.');
    help.append(steps, elem('p', 'Any site works if the file has a Date column and a Close column. Adjusted close is used when present. Check the site’s own terms.', 'small'));
    section.append(help);
    const status = elem('p', undefined, 'small'), output = elem('div'); status.setAttribute('role', 'status');
    const rank = elem('div', undefined, 'move-file'), rankLabel = elem('label', 'Rank moves by'), rankBy = elem('select');
    rankLabel.htmlFor = rankBy.id = 'move-rank'; rank.hidden = true;
    for (const [value, text] of [['relative', 'Move against index or peer'], ['raw', 'Move in ' + ticker + ' alone']]) {
      const option = elem('option', text); option.value = value; rankBy.append(option);
    }
    rank.append(rankLabel, rankBy); section.append(status, rank, output);
    const events = [...eventRows(filings, cik).map(row => ({...row, earnings: row.title.startsWith('Earnings-related')})), 
      // The two macro files can hold the same release; keep one of each.
      ...new Map([...(calendar?.schema_version === 1 ? calendar.events : []), ...macro].map(row => [row.source_url, row])).values()];
    const coverage = {since: filings.since, through: filings.source_snapshot_at};
    const read = async (input, label) => {
      const file = input.files?.[0];
      if (!file) return null;
      if (file.size > 5000000) throw new Error(label + ': the file is larger than 5 MB.');
      try { return parsePrices(await file.text()); } catch (error) { throw new Error(label + ': ' + error.message); }
    };
    let run = 0, draw = () => {};
    rankBy.addEventListener('change', () => draw());
    const update = async () => {
      const current = ++run;
      output.replaceChildren(); status.textContent = ''; rank.hidden = true; draw = () => {};
      try {
        const stock = await read(stockFile, ticker + ' file');
        const market = await read(marketFile, 'Comparison file');
        if (current !== run) return;
        if (!stock) { if (market) status.textContent = 'Now add the ' + ticker + ' price file.'; output.append(earningsDates(events, coverage)); return; }
        const known = new Map((prices || []).map(row => [row.date, row.price]));
        const mismatch = stock.rows.some(row => known.has(row.date) && Math.abs(row.price / known.get(row.date) - 1) > .1);
        status.textContent = stock.rows.length + ' prices read from the “' + stock.column + '” column.' +
          (stock.adjusted ? '' : ' If this column is not adjusted, splits and dividends will show as moves.') +
          (mismatch ? ' Warning: recent prices differ from ' + ticker + '’s by more than 10%. Check that this is the right stock.' : '');
        // Relative ranking needs index prices inside the filing history, not only a loaded file.
        const comparable = Boolean(market) && explainMoves(stock.rows, [], coverage, market.rows, 1, true).windows > 0;
        if (market && !comparable) status.textContent += ' The comparison file shares no usable dates with this one, so moves are ranked without it.';
        rank.hidden = !comparable;
        draw = () => output.replaceChildren(moveResults(stock.rows, market?.rows, events, coverage, ticker, name,
          events.some(event => event.earnings), comparable && rankBy.value === 'relative'));
        draw();
      } catch (error) { if (current === run) status.textContent = error.message; }
    };
    stockFile.addEventListener('change', update); marketFile.addEventListener('change', update);
    output.append(earningsDates(events, coverage));
    return section;
  }

  async function loadDriverEvents(panel, cik, current, ticker, name) {
    panel.replaceChildren();
    const status = elem('p', 'Loading prices and events…', 'small driver-status'); status.setAttribute('role', 'status'); panel.append(status);
    const shard = (Number(cik) % 256).toString(16).padStart(2, '0');
    const snapshots = await Promise.allSettled([
      getJSON('/search/prices/' + shard + '.json'), getJSON('/search/events/' + shard + '.json'), getJSON('/search/events/macro.json'), getJSON(searchPrefix + '/data/macro-calendar.json'),
    ]);
    if (current !== generation) return;
    status.textContent = '';
    let failed = false;
    try {
      if (snapshots[1].status !== 'fulfilled') throw new Error('Filings unavailable');
      const loaded = snapshots.map(result => result.status === 'fulfilled' ? result.value : null);
      let known = [];
      try { known = priceData(loaded[0], cik, ticker).moves; } catch { /* The reader's file still works without our recent prices. */ }
      panel.append(driverWorkflow(cik, ticker, name, loaded[1], loaded[2] ? eventRows(loaded[2]) : [], loaded[3], known));
    } catch { failed = true; }
    try {
      if (snapshots[0].status !== 'fulfilled') throw new Error('IEX prices unavailable');
      const recent = elem('details', undefined, 'driver-context');
      recent.append(elem('summary', 'Last few days of IEX prices'), priceSection(snapshots[0].value, cik, ticker)); panel.append(recent);
    } catch {
      failed = true;
      panel.append(elem('p', 'IEX price data is unavailable for this ticker. No price moves are shown.', 'small'));
    }
    const context = elem('details', undefined, 'driver-context'); context.append(elem('summary', 'SEC and macro context'));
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
      retry.addEventListener('click', () => loadDriverEvents(panel, cik, current, ticker, name)); panel.append(retry);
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
        if (panel === drivers && !panel.hasChildNodes()) loadDriverEvents(panel, cik, current, chosen[0], chosen[1]);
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
