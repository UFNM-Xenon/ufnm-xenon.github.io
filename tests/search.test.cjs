const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {rankedCompanies, latestPeriod, periods, unreportedQuarters, yearOnYear, eventRows, priceData, eventCoverage, possibleSplit, parsePrices, sessionClose, filedWhen, explainMoves} = require('../preview/e/site/search.js');
const root = path.resolve(__dirname, '..');
const index = JSON.parse(fs.readFileSync(path.join(root, 'search/index.json')));

class TestElement {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.events = {};
    this.attributes = {};
    this.open = false;
    this.value = '';
    this.textContent = '';
    this.classList = {toggle() {}, add() {}};
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(name, handler) { this.events[name] = handler; }
  setAttribute(name, value) { this.attributes[name] = value; }
  focus() {}
  child(tag) {
    const child = new TestElement(tag);
    this.append(child);
    return child;
  }
  createTHead() { return this.child('thead'); }
  createTBody() { return this.child('tbody'); }
  createCaption() { return this.child('caption'); }
  insertRow() { return this.child('tr'); }
  insertCell() { return this.child('td'); }
  find(tag) { return this.children.flatMap(child => [ ...(child.tag === tag ? [child] : []), ...child.find(tag) ]); }
  get text() { return [this.textContent, ...this.children.map(child => child.text)].join(' '); }
}

async function companyView(cik, ticker, sectorPayload) {
  const ids = new Map();
  const querySelector = selector => {
    if (!ids.has(selector)) ids.set(selector, new TestElement(selector));
    return ids.get(selector);
  };
  const fetched = [];
  const browser = vm.createContext({
    document: {querySelector, createElement: tag => new TestElement(tag), body: new TestElement('body')},
    window: {addEventListener() {}},
    location: {search: '?cik=' + cik + '&ticker=' + ticker},
    URLSearchParams,
    fetch: async url => {
      fetched.push(url);
      if (url.startsWith('/search/data/')) {
        return {ok: true, json: async () => ({[cik]: {aliases: [[ticker, ticker + ' issuer', 'NYSE']]}})};
      }
      assert.equal(url, '/search/sector/' + cik + '.json');
      return {ok: Boolean(sectorPayload), json: async () => sectorPayload};
    },
  });
  vm.runInContext('delete Object.hasOwn', browser);
  vm.runInContext(fs.readFileSync(path.join(root, 'search/search.js'), 'utf8'), browser);
  await new Promise(resolve => setImmediate(resolve));
  return {company: ids.get('#company'), fetched};
}

const sectorDate = stamp => new Intl.DateTimeFormat('en-GB', {dateStyle: 'medium', timeZone: 'UTC'})
  .format(new Date(stamp.slice(0, 10) + 'T00:00:00Z'));

for (const [ticker, cik, identity, units, label] of [
  ['JPM', '0000019617', 'CERT 628 · RSSD 852218', 'USD thousands', 'Total assets'],
  ['DAL', '0000027904', 'DL · airline ID 19790', 'USD per RPM', 'Passenger Revenue per RPM'],
]) {
  test(ticker + ' sector disclosure fetches only on open and shows quarterly values and provenance', async () => {
    const payload = JSON.parse(fs.readFileSync(path.join(root, 'search/sector', cik + '.json')));
    const {company, fetched} = await companyView(cik, ticker, payload);
    const [details] = company.find('details');
    assert.equal(details.find('summary')[0].textContent, 'Regulator reference data');
    assert.equal(details.open, false);
    await details.events.toggle();
    assert.equal(fetched.length, 1);
    assert.equal(details.find('table').length, 0);
    details.open = true;
    await details.events.toggle();
    assert.equal(fetched[1], '/search/sector/' + cik + '.json');
    assert.ok(details.text.includes(payload.entity.name));
    assert.ok(details.text.includes(identity));
    assert.ok(details.text.includes('Mapping effective from ' + sectorDate(payload.entity.effective_from)));
    assert.ok(details.text.includes(label + ' (' + units + ')'));
    assert.equal(details.find('tbody')[0].children.length, 8);
    const metricIndex = payload.metrics.findIndex(metric => metric.label === label);
    const formatter = new Intl.NumberFormat('en-US', {maximumFractionDigits: 4});
    assert.equal(details.find('tbody')[0].children[0].find('td')[metricIndex].textContent,
      formatter.format(payload.quarters[0].values[payload.metrics[metricIndex].key]));
    assert.ok(details.text.includes('Source as of ' + sectorDate(payload.as_of)));
    assert.ok(details.text.includes('Snapshot ' + sectorDate(payload.snapshot_at) + ' UTC'));
    assert.ok(details.text.includes(payload.scope_notice));
    assert.ok(details.find('a').some(link => link.href === payload.source_url && link.textContent === payload.attribution));
    details.open = false;
    await details.events.toggle();
    details.open = true;
    await details.events.toggle();
    assert.equal(fetched.length, 2);
  });
}

test('a company without sector coverage does not show a disclosure or fetch sector data', async () => {
  const {company, fetched} = await companyView('0000320193', 'AAPL');
  assert.equal(company.hidden, false);
  assert.equal(company.find('details').length, 0);
  assert.equal(fetched.length, 1);
});

test('a failed sector fetch leaves company data visible and can be retried on reopen', async () => {
  const {company, fetched} = await companyView('0000019617', 'JPM');
  const [details] = company.find('details');
  details.open = true;
  await details.events.toggle();
  assert.equal(company.hidden, false);
  assert.equal(details.find('table').length, 0);
  assert.ok(details.text.includes('Sector data unavailable. Close and reopen to retry.'));
  details.open = false;
  await details.events.toggle();
  details.open = true;
  await details.events.toggle();
  assert.deepEqual(fetched.slice(1), Array(2).fill('/search/sector/0000019617.json'));
});

test('blank and punctuation-only queries do not dump the directory', () => {
  assert.deepEqual(rankedCompanies(index, '  '), []);
  assert.deepEqual(rankedCompanies(index, '...'), []);
});

test('broad lookup finds Apple and Microsoft outside the operating watchlist', () => {
  for (const ticker of ['AAPL', 'MSFT']) {
    const matches = rankedCompanies(index, ticker.toLowerCase());
    assert.equal(matches[0][0], ticker);
    assert.equal(new Set(matches.map(row => row[2])).size, matches.length);
  }
  assert.ok(rankedCompanies(index, 'Apple').slice(0, 10).some(row => row[0] === 'AAPL'));
  assert.equal(rankedCompanies(index, 'Apple Inc.')[0][0], 'AAPL');
});

test('matching handles accented names, word order and duplicate share classes', () => {
  const rows = [['AAA', 'Société Example', '0000000001', 'NYSE'],
    ['AAB', 'Société Example', '0000000001', 'NYSE'],
    ['BBB', 'Another Company', '0000000002', 'NYSE']];
  assert.equal(rankedCompanies(rows, 'example societe').length, 1);
  assert.equal(rankedCompanies(rows, 'AAB')[0][0], 'AAB');
  assert.deepEqual(rankedCompanies(rows, 'no such company'), []);
});

test('overview selects the latest reported period without inventing a fourth quarter', () => {
  const row = index.find(row => row[0] === 'AAPL');
  const shard = (Number(row[2]) % 256).toString(16).padStart(2, '0');
  const company = JSON.parse(fs.readFileSync(path.join(root, 'search/data', shard + '.json')))[row[2]];
  const result = latestPeriod(company);
  assert.equal(result.end, [...Object.values(company.history).flat()].map(row => row[0]).sort().at(-1));
  assert.deepEqual(result.values, company.history[result.kind].find(row => row[0] === result.end)[1]);
});

test('annual-only, missing metrics and zero/negative values stay distinct', () => {
  const values = {Revenue: [0, 'USD'], 'Net income': [-15, 'USD']};
  const data = {history: {Annual: [['2025-12-31', values], ['2026-12-31', values]]}};
  assert.deepEqual(latestPeriod(data), {kind: 'Annual', end: '2026-12-31', values});
  assert.equal(latestPeriod(data).values['Revenue'][0], 0);
  assert.equal(latestPeriod(data).values['Operating income'], undefined);
  assert.equal(latestPeriod({history: {}}), null);
});

const cik = '0000320193';
const filing = {id: 'sec:0000320193-26-000001', kind: 'sec_filing', cik, title: 'Earnings-related 8-K',
  date: '2026-10-30', timestamp: '2026-10-30T20:10:00+00:00', time_precision: 'timestamp',
  source_url: 'https://www.sec.gov/Archives/edgar/data/320193/000032019326000001/aapl.htm'};
const snapshot = rows => ({schema_version: 1, since: '2026-01-01', through: '2026-12-31', companies: {[cik]: rows}});

test('event context distinguishes empty captured data from missing or unsupported snapshots', () => {
  assert.deepEqual(eventRows(snapshot([]), cik), []);
  assert.throws(() => eventRows({...snapshot([]), companies: {}}, cik));
  assert.throws(() => eventRows({...snapshot([]), schema_version: 2}, cik));
  assert.throws(() => eventRows({...snapshot([]), since: '2026-02-30'}, cik));
});

test('event context keeps date-only uncertainty and deduplicates metadata', () => {
  const older = {...filing, id: 'older', date: '2026-09-30', time_precision: 'date', timestamp: null};
  assert.deepEqual(eventRows(snapshot([older, filing, filing]), cik), [filing, older]);
  assert.equal(eventRows(snapshot([older]), cik)[0].timestamp, null);
  assert.throws(() => eventRows(snapshot([{...older, timestamp: '2026-09-30T00:00:00Z'}]), cik));
  assert.throws(() => eventRows(snapshot([{...filing, timestamp: '2026-10-30T16:10:00'}]), cik));
});

test('company event links cannot become unsafe URLs or another issuer’s source', () => {
  for (const source_url of ['javascript:alert(1)', 'https://www.sec.gov.evil.test/filing',
    'https://www.sec.gov/Archives/edgar/data/789019/000032019326000001/aapl.htm',
    'https://www.sec.gov/Archives/edgar/data/320193/000032019326000001/aapl.htm?redirect=other']) {
    assert.throws(() => eventRows(snapshot([{...filing, source_url}]), cik));
  }
  assert.throws(() => eventRows(snapshot([{...filing, cik: '0000789019'}]), cik));
});

test('macro context accepts only verified BEA release URLs, not generic news or a company event', () => {
  const macro = {...filing, id: 'bea:release', kind: 'macro', cik: null, title: 'Personal Income and Outlays · Sep 2026',
    source_url: 'https://www.bea.gov/news/2026/personal-income-and-outlays-september-2026'};
  const payload = {...snapshot([]), events: [macro]};
  assert.deepEqual(eventRows(payload), [macro]);
  assert.throws(() => eventRows({...payload, events: [filing]}));
  assert.throws(() => eventRows({...payload, events: [{...macro, source_url: 'https://example.com/news'}]}));
});

function priceFixture() {
  const sessions = ['2026-12-17', '2026-12-18'];
  return {schema_version: 1, provider: 'iex_hist', basis_id: 'iex_last_eligible_unadjusted_v1',
    attribution: 'Data provided for free by IEX. By accessing or using IEX Historical Data, you agree to the IEX Historical Data Terms of Use.',
    terms_url: 'https://www.iex.io/legal/hist-data-terms', catalog_url: 'https://marketdata.iex.io/equities/pcaps/index.html',
    since: sessions[0], through: sessions[1], source_snapshot_at: '2026-12-19T07:00:00Z', sessions,
    calendar_edges: [[...sessions]], captures: sessions.map(day => ({date: day,
      source_url: 'https://marketdata.iex.io/equities/pcaps/2026/12/' + day.replaceAll('-', '') + '_IEXTP1_TOPS1.6.pcap.gz',
      source_sha256: 'a'.repeat(64), decoder_source_sha256: 'b'.repeat(64), collected_at: '2026-12-19T07:00:00Z'})),
    companies: {[cik]: {AAPL: {symbol: 'AAPL', observations: 2, candidate_count: 1,
      event_sources: {sec_snapshot_at: '2026-12-20T06:00:00Z', macro_latest_at: '2026-10-29T12:30:00Z'},
      moves: [{cik, date: sessions[1], previous_date: sessions[0], price: 101, previous_price: 100, return_pct: 1,
        window_start: sessions[0] + 'T20:59:59Z', window_end: sessions[1] + 'T20:59:59Z', association: 'temporal_only', events: []}]}}}};
}

test('IEX prices require cleared provider, attribution, raw-capture provenance and explicit unadjusted basis', () => {
  const data = priceFixture();
  assert.equal(priceData(data, cik, 'AAPL').moves[0].return_pct, 1);
  for (const patch of [{provider: 'other'}, {basis_id: 'adjusted_consolidated'}, {attribution: 'IEX'}, {terms_url: 'https://example.com/terms'}]) {
    assert.throws(() => priceData({...data, ...patch}, cik, 'AAPL'));
  }
  const bad = structuredClone(data); bad.captures[0].source_url = 'https://example.com/price.csv';
  assert.throws(() => priceData(bad, cik, 'AAPL'));
  assert.throws(() => priceData(data, cik, 'another share class'));
});

test('IEX changes cannot bridge absent sessions, invent returns, or become causal claims', () => {
  for (const patch of [{price: 0}, {price: true}, {return_pct: NaN}, {return_pct: 99}, {association: 'causal'}, {cik: '0000789019'}, {window_start: '2026-12-17T20:59:59'}]) {
    const bad = priceFixture(); Object.assign(bad.companies[cik].AAPL.moves[0], patch);
    assert.throws(() => priceData(bad, cik, 'AAPL'));
  }
  const gap = priceFixture(); gap.calendar_edges = [];
  assert.throws(() => priceData(gap, cik, 'AAPL'));
  const empty = priceFixture(); Object.assign(empty.companies[cik].AAPL, {observations: 0, candidate_count: 0, moves: []});
  assert.equal(priceData(empty, cik, 'AAPL').moves.length, 0);
});

test('IEX matched events preserve date-only uncertainty and the same source allowlists', () => {
  const data = priceFixture(), move = data.companies[cik].AAPL.moves[0];
  move.events = [{...filing, date: '2026-12-18', timestamp: null, time_precision: 'date', timing: 'date_only_overlap'}];
  assert.equal(priceData(data, cik, 'AAPL').moves[0].events[0].timing, 'date_only_overlap');
  move.events[0].source_url = 'javascript:alert(1)';
  assert.throws(() => priceData(data, cik, 'AAPL'));
});

test('no-event wording is limited to time the source snapshots cover', () => {
  const move = {window_end: '2026-12-22T20:59:59Z'};
  assert.deepEqual(eventCoverage(move, {sec_snapshot_at: '2026-12-20T06:00:00Z', macro_latest_at: '2026-10-29T12:30:00Z'}), {sec: false, macro: false});
  assert.deepEqual(eventCoverage(move, {sec_snapshot_at: '2026-12-23T06:00:00Z', macro_latest_at: null}), {sec: true, macro: false});
  assert.deepEqual(eventCoverage(move, {sec_snapshot_at: null, macro_latest_at: null}), {sec: false, macro: false});
});

test('a one-day doubling or halving is flagged as a possible split, ordinary moves are not', () => {
  assert.equal(possibleSplit({previous_price: 0.012, price: 1.11}), true);
  assert.equal(possibleSplit({previous_price: 152.01, price: 15.005}), true);
  assert.equal(possibleSplit({previous_price: 100, price: 130}), false);
});

const revenue = value => ({Revenue: [value, 'USD', 'us-gaap:Revenues', '/x']});
const fiscal = {history: {
  Quarter: [['2026-03-31', revenue(120)], ['2025-09-30', revenue(30)], ['2025-06-30', revenue(20)], ['2025-03-31', revenue(100)]],
  Annual: [['2025-12-31', revenue(200)], ['2024-12-31', revenue(160)]],
}};

test('a missing fourth quarter is named, never derived from the full year', () => {
  assert.deepEqual(unreportedQuarters(fiscal), ['2025-12-31']);
  assert.equal(periods(fiscal, 'Quarter').length, 4);
  const complete = structuredClone(fiscal); complete.history.Quarter.push(['2025-12-31', revenue(50)]);
  assert.deepEqual(unreportedQuarters(complete), []);
  assert.deepEqual(unreportedQuarters({history: {}}), []);
});

test('a full-year figure tagged as a quarter is removed unless earlier quarters were zero', () => {
  const tagged = structuredClone(fiscal); tagged.history.Quarter.push(['2025-12-31', revenue(200)]);
  assert.ok(!periods(tagged, 'Quarter').some(row => row[1].Revenue[0] === 200));
  const started = {history: {Quarter: [['2025-12-31', revenue(5)], ['2025-09-30', revenue(0)]], Annual: [['2025-12-31', revenue(5)]]}};
  assert.equal(periods(started, 'Quarter')[0][1].Revenue[0], 5);
});

test('growth needs the same concept and unit a year earlier and a positive base', () => {
  assert.equal(Math.round(yearOnYear(fiscal, 'Quarter', '2026-03-31', 'Revenue')), 20);
  assert.equal(Math.round(yearOnYear(fiscal, 'Annual', '2025-12-31', 'Revenue')), 25);
  assert.equal(yearOnYear(fiscal, 'Quarter', '2025-09-30', 'Revenue'), null);
  for (const prior of [[-5, 'USD', 'us-gaap:Revenues', '/x'], [0, 'USD', 'us-gaap:Revenues', '/x'], [100, 'EUR', 'us-gaap:Revenues', '/x'], [100, 'USD', 'us-gaap:Other', '/x']]) {
    const changed = structuredClone(fiscal); changed.history.Quarter[3][1].Revenue = prior;
    assert.equal(yearOnYear(changed, 'Quarter', '2026-03-31', 'Revenue'), null);
  }
});

test('growth prefers the prior-year figure from the same filing over the original one', () => {
  const fact = (...values) => ({Revenue: [values[0], 'USD', 'us-gaap:Revenues', '/x', ...values.slice(1)]});
  const data = {history: {Quarter: [['2026-09-30', fact(4994, 4929)], ['2025-09-30', fact(10408)]]}};
  assert.equal(yearOnYear(data, 'Quarter', '2026-09-30', 'Revenue').toFixed(1), '1.3');
  data.history.Quarter[0][1] = fact(4994, -5);
  assert.equal(yearOnYear(data, 'Quarter', '2026-09-30', 'Revenue'), null);
});

// Synthetic prices only: weekdays from 2 June 2025, one cent apart.
const tradingDays = count => {
  const days = [];
  for (let at = Date.parse('2025-06-02'); days.length < count; at += 86400000) {
    if (![0, 6].includes(new Date(at).getUTCDay())) days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
};
const file = (header, row, days = tradingDays(40)) => [header, ...days.map((day, i) => row(day, (100 + i / 100).toFixed(2), day.split('-')))].join('\n');

test('price files from common sources give the same rows', () => {
  const expected = parsePrices(file('Date,Close', (day, price) => day + ',' + price)).rows;
  assert.equal(expected.length, 40);
  const sources = {
    adjusted: file('Date,Open,High,Low,Close,Adj Close,Volume', (day, price) => [day, 1, 2, 1, 999, price, 500].join(',')),
    slashMonthFirst: file('Date,Close/Last,Volume,Open', (day, price, [y, m, d]) => m + '/' + d + '/' + y + ',$' + price + ',1000,$1.00'),
    slashDayFirst: file('Date;Close', (day, price, [y, m, d]) => d + '/' + m + '/' + y + ';' + price.replace('.', ',')),
    quotedNames: file('"Date","Price","Vol."', (day, price) => '"' + new Date(day).toLocaleDateString('en-US', {month: 'short', day: '2-digit', year: 'numeric', timeZone: 'UTC'}) + '","' + price + '","1.2M"'),
    withTitleRows: 'Some Company\nExported data\n' + file('Date\tClose', (day, price) => day + 'T00:00:00\t' + price),
    newestFirst: ['Date,Close', ...file('x', (day, price) => day + ',' + price).split('\n').slice(1).reverse()].join('\r\n'),
  };
  for (const [name, text] of Object.entries(sources)) assert.deepEqual(parsePrices(text).rows, expected, name);
  assert.equal(parsePrices(sources.adjusted).adjusted, true);
  assert.equal(parsePrices(sources.newestFirst).adjusted, false);
});

test('unusable price files are refused with a reason', () => {
  const close = (day, price) => day + ',' + price;
  for (const [text, reason] of [
    ['', /Date column/], [file('Date,Volume', close), /Date column/], [file('Date,Close', close, tradingDays(10)), /at least 30/],
    [file('Date,Close', close) + '\n2025-06-02,55', /two different prices/],
    [file('Date,Close', close, tradingDays(400).filter((day, i) => i % 5 === 0)), /weekly or monthly/],
  ]) assert.throws(() => parsePrices(text), reason);
});

test('closing times follow New York daylight saving', () => {
  assert.equal(new Date(sessionClose('2026-07-01')).toISOString(), '2026-07-01T20:00:00.000Z');
  assert.equal(new Date(sessionClose('2026-12-01')).toISOString(), '2026-12-01T21:00:00.000Z');
});

test('moves match events between closes, and only inside the filing history', () => {
  const rows = tradingDays(40).map(date => ({date, price: 100}));
  const lift = (from, factor) => rows.forEach(row => { if (row.date >= from) row.price *= factor; });
  lift('2025-06-11', 1.10); lift('2025-06-18', 0.95); lift('2025-07-22', 1.20);
  const event = (title, timestamp, earnings) => ({title, timestamp, date: timestamp.slice(0, 10), earnings, source_url: 'https://www.sec.gov/x'});
  const events = [
    event('After the close on the 10th', '2025-06-10T20:05:00Z', true), event('Just before that close', '2025-06-10T19:55:00Z', false),
    event('Before the open', '2025-06-18T11:00:00Z', false),
  ];
  const result = explainMoves(rows, events, {since: '2025-06-01', through: '2025-07-10T00:00:00Z'}, rows.map(row => ({...row, price: 50})), 3);
  assert.deepEqual(result.top.slice(0, 2).map(move => [move.date, move.events.map(row => row.title)]),
    [['2025-06-11', ['After the close on the 10th']], ['2025-06-18', ['Before the open']]]);
  assert.equal(result.topEarnings, 1);
  assert.equal(result.top[0].market_pct, 0);
  assert.ok(result.uncovered > 0 && !result.top.some(move => move.date === '2025-07-22'));
  assert.equal(result.earningsMedian.toFixed(1), '10.0');
  assert.equal(result.otherMedian, 0);
});

test('a missing week of prices is not treated as one daily move', () => {
  const rows = tradingDays(40).map(date => ({date, price: 100})).filter(row => row.date < '2025-06-16' || row.date > '2025-06-24');
  rows.forEach(row => { if (row.date > '2025-06-24') row.price = 150; });
  assert.ok(!explainMoves(rows, [], {since: '2025-06-01', through: '2025-12-31T00:00:00Z'}).top.some(move => move.return_pct > 1));
});

test('the macro calendar holds dated releases from official sites only', () => {
  const calendar = JSON.parse(fs.readFileSync(path.join(root, 'data/macro-calendar.json')));
  assert.equal(new Set(calendar.events.map(row => row.kind + row.timestamp)).size, calendar.events.length);
  for (const row of calendar.events) {
    assert.ok(['www.federalreserve.gov', 'www.bls.gov', 'www.bea.gov'].includes(new URL(row.source_url).hostname), row.title);
    assert.ok(row.timestamp >= calendar.since && row.timestamp <= calendar.checked_through, row.title);
    const day = /(?:monetary(\d{8})a|_(\d{2})(\d{2})(\d{4}))\.htm$/.exec(row.source_url);
    if (day) assert.equal(day[1] || day[4] + day[2] + day[3], row.timestamp.slice(0, 10).replaceAll('-', ''));
  }
});

test('relative ranking puts a company move ahead of a market-wide fall', () => {
  const days = ['2025-07-01', '2025-07-02', '2025-07-03', '2025-07-07', '2025-07-08'];
  const rows = [100, 90, 90, 95.4, 95.4].map((price, i) => ({date: days[i], price}));
  const market = [100, 91, 91, 91].map((price, i) => ({date: days[i], price}));
  const coverage = {since: '2025-06-01', through: '2025-07-31T00:00:00Z'};
  const raw = explainMoves(rows, [], coverage, market), relative = explainMoves(rows, [], coverage, market, 10, true);
  assert.equal(raw.top[0].date, '2025-07-02');
  assert.equal(raw.windows, 4);
  assert.equal(relative.top[0].date, '2025-07-07');
  assert.ok(Math.abs(relative.top[0].relative_pct - 6) < 1e-9);
  assert.ok(Math.abs(relative.top.find(move => move.date === '2025-07-02').relative_pct + 1) < 1e-9);
  // A day the index file lacks is counted as left out, never treated as a flat market.
  assert.equal(relative.windows, 3);
  assert.equal(relative.unpriced, 1);
  assert.equal(relative.uncovered, 0);
  assert.deepEqual(relative.missedTop.map(move => move.date), ['2025-07-08']);
  assert.deepEqual(raw.missedTop, []);
  assert.equal(explainMoves(rows, [], coverage, null, 10, true).windows, 0);
});

test('earnings filings are timed against the New York session in both clock states', () => {
  assert.equal(filedWhen('2026-07-29T11:00:17+00:00'), 'filed before the open');
  assert.equal(filedWhen('2026-07-29T13:30:00+00:00'), 'filed during trading');
  assert.equal(filedWhen('2026-07-29T20:00:00+00:00'), 'filed after the close');
  assert.equal(filedWhen('2026-02-18T14:29:00+00:00'), 'filed before the open');
  assert.equal(filedWhen('2026-02-18T20:59:00+00:00'), 'filed during trading');
  assert.equal(filedWhen('2026-02-22T15:00:00+00:00'), 'filed at the weekend');
  assert.equal(filedWhen(null), 'time unavailable');
});

test('earnings reactions keep every earnings window, newest first, even without an index price', () => {
  const rows = ['2025-07-01', '2025-07-02', '2025-07-03', '2025-07-07'].map((date, i) => ({date, price: 100 + i}));
  const market = rows.slice(0, 2).map(row => ({...row, price: 50}));
  const report = (id, timestamp) => ({id, timestamp, date: timestamp.slice(0, 10), earnings: true});
  const result = explainMoves(rows, [report('a', '2025-07-02T11:00:00Z'), report('b', '2025-07-07T11:00:00Z')],
    {since: '2025-06-01', through: '2025-07-31T00:00:00Z'}, market, 10, true);
  assert.deepEqual(result.reactions.map(move => [move.date, move.relative_pct === null]), [['2025-07-07', true], ['2025-07-02', false]]);
});
