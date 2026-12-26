const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {rankedCompanies, latestPeriod, eventRows, priceData, companyModel, isCommonListing, trailing, lastTrade, valuation, modelRows, csvText} = require('../preview/e/site/search.js');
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
    assert.equal(details.find('summary')[0].textContent, 'Quarterly sector data');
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

const research = (ticker, cik, name) => JSON.parse(fs.readFileSync(path.join(root, 'search', name,
  (Number(cik) % 256).toString(16).padStart(2, '0') + '.json')));
const benchmarks = [['RCL', '0000884887'], ['CCL', '0000815097'], ['OSW', '0001758488']];

for (const [ticker, cik] of benchmarks) {
  test(ticker + ' published research data has statements, drivers, guidance and official source links', () => {
    const model = companyModel(research(ticker, cik, 'financials'), cik);
    const drivers = research(ticker, cik, 'drivers').companies[cik];
    for (const key of ['revenue', 'operating_income', 'net_income', 'cfo', 'capex', 'free_cash_flow', 'assets', 'cash']) {
      assert.ok(model.lines.some(line => line.key === key), key);
    }
    assert.ok(drivers.xbrl.length);
    assert.ok(drivers.release.tables.some(table => table.kind === 'guidance'));
    const rows = modelRows(model, drivers);
    assert.ok(rows.slice(1).every(row => row.at(-1).startsWith('https://www.sec.gov/Archives/edgar/data/')));
    assert.ok(trailing(model, 'revenue') > 0);
  });
}

const column = (value, unit = 'USD') => [value, 'us-gaap:Test', 'a', 'reported', unit];
const model = {columns: {quarter: ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31']}, cover_shares: [10, '2026-10-01', 'a'],
  lines: [['revenue', 25], ['ebitda', 5], ['net_income', 2], ['free_cash_flow', 1], ['total_debt', 40], ['cash', 10]]
    .map(([key, value]) => ({key, values: {quarter: Array(4).fill(column(value))}}))};

test('valuation uses market cap, net debt and four consecutive quarters, and stays blank without inputs', () => {
  const full = valuation(model, {price: 7, date: '2026-12-23'});
  assert.equal(full.marketCap, 70);
  assert.equal(full.enterpriseValue, 100);
  assert.equal(full.evToRevenue, 1);
  assert.equal(full.evToEbitda, 5);
  assert.equal(full.priceToEarnings, 8.75);
  const unpriced = valuation(model, null);
  assert.deepEqual([unpriced.marketCap, unpriced.enterpriseValue, unpriced.evToRevenue], [null, null, null]);
  const noDebt = {...model, lines: model.lines.filter(line => line.key !== 'total_debt')};
  assert.equal(valuation(noDebt, {price: 7}).enterpriseValue, null);
  const gap = {...model, columns: {quarter: ['2026-09-30', '2026-06-30', '2025-12-31', '2025-09-30']}};
  assert.equal(trailing(gap, 'revenue'), null);
});

test('CSV quotes text and neutralises spreadsheet formulas without changing numbers', () => {
  assert.equal(csvText([['=1+1', '-', 'a,b', -5, null]]), "\ufeff'=1+1,'-,\"a,b\",-5,\r\n");
});

test('valuation price falls back to the latest trade date the ticker has', () => {
  const cik = '0000884887';
  const payload = research('RCL', cik, 'prices');
  const price = payload.companies[cik].RCL;
  price.moves = price.moves.filter(move => move.date !== payload.through);
  price.candidate_count = price.moves.length;
  const latest = price.moves.map(move => move.date).sort().at(-1);
  delete price.last;
  assert.ok(latest < payload.through);
  assert.equal(lastTrade(payload, cik, 'RCL').date, latest);
  price.last = {date: payload.through, price: 300};
  assert.deepEqual(lastTrade(payload, cik, 'RCL'), {price: 300, date: payload.through});
});

test('published statements cover a wide range of listed issuers and every shard expands', () => {
  let companies = 0;
  for (let i = 0; i < 256; i++) {
    const payload = JSON.parse(fs.readFileSync(path.join(root, 'search/financials', i.toString(16).padStart(2, '0') + '.json')));
    for (const cik of Object.keys(payload.companies)) {
      assert.ok(companyModel(payload, cik).lines.every(line => Object.values(line.values).flat().every(cell => !cell || cell.length === 5)));
      companies += 1;
    }
  }
  assert.ok(companies > 5000);
});

test('valuation stays blank for 20-F filers', () => {
  const foreign = {...model, filings: {a: ['20-F', '2026-03-01', '']}};
  assert.equal(valuation(foreign, {price: 7}).marketCap, null);
});

test('preferred series do not blank the common stock valuation, other sibling listings do', () => {
  const aliases = [['AMJB'], ['JPM'], ['JPM-PC']];
  assert.equal(isCommonListing('JPM', aliases), true);
  assert.equal(isCommonListing('AMJB', aliases), false);
  assert.equal(isCommonListing('GOOG', [['GOOG'], ['GOOGL']]), false);
  assert.equal(isCommonListing('RCL', [['RCL']]), true);
});
