const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {rankedCompanies, latestPeriod, periods, unreportedQuarters, yearOnYear, eventCoverage, possibleSplit, eventRows, priceData, companyModel, isCommonListing, trailing, lastTrade, valuation, modelRows, csvText, filingMatches} = require('../preview/e/site/search.js');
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
  hasChildNodes() { return this.children.length > 0; }
  replaceChildren(...children) { this.children = children; }
  addEventListener(name, handler) { this.events[name] = handler; }
  setAttribute(name, value) { this.attributes[name] = value; }
  hasChildNodes() { return Boolean(this.children.length); }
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

async function companyView(cik, ticker, sectorPayload, publicPayloads = {}, data = {}) {
  const ids = new Map();
  const querySelector = selector => {
    if (!ids.has(selector)) ids.set(selector, new TestElement(selector));
    return ids.get(selector);
  };
  const fetched = [];
  const search = cik ? '?cik=' + cik + '&ticker=' + ticker : '';
  const browser = vm.createContext({
    document: {querySelector, createElement: tag => new TestElement(tag), body: new TestElement('body')},
    window: {addEventListener() {}},
    location: {search, href: 'https://quartermark.test/search/' + search},
    history: {replaceState() {}},
    URL, URLSearchParams,
    fetch: async url => {
      fetched.push(url);
      if (url.startsWith('/search/data/')) {
        return {ok: true, json: async () => ({[cik]: {aliases: [[ticker, ticker + ' issuer', 'NYSE']], ...data}})};
      }
      if (url.startsWith('/search/public/')) {
        const source = path.basename(url, '.json');
        return {ok: Boolean(publicPayloads[source]), json: async () => publicPayloads[source]};
      }
      if (/^\/(search\/(prices|events|drivers|ownership)\/\w+|components\/data)\.json$/.test(url)) {
        return {ok: true, json: async () => JSON.parse(fs.readFileSync(path.join(root, url.slice(1))))};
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
  test(ticker + ' sector card loads with the page and shows quarterly values and provenance', async () => {
    const payload = JSON.parse(fs.readFileSync(path.join(root, 'search/sector', cik + '.json')));
    const {company, fetched} = await companyView(cik, ticker, payload);
    const card = altCard(company, ticker === 'JPM' ? 'FDIC bank data' : 'USDOT airline data');
    assert.equal(fetched.filter(url => url === '/search/sector/' + cik + '.json').length, 1);
    assert.ok(card.text.includes(payload.entity.name));
    assert.ok(card.text.includes(identity));
    assert.ok(card.text.includes('Mapping effective from ' + sectorDate(payload.entity.effective_from)));
    assert.ok(card.text.includes(label + ' (' + units + ')'));
    assert.equal(card.find('tbody')[0].children.length, 8);
    const metricIndex = payload.metrics.findIndex(metric => metric.label === label);
    const formatter = new Intl.NumberFormat('en-US', {maximumFractionDigits: 4});
    assert.equal(card.find('tbody')[0].children[0].find('td')[metricIndex].textContent,
      formatter.format(payload.quarters[0].values[payload.metrics[metricIndex].key]));
    assert.ok(card.text.includes('Source as of ' + sectorDate(payload.as_of)));
    assert.ok(card.text.includes('Snapshot ' + sectorDate(payload.snapshot_at) + ' UTC'));
    assert.ok(card.text.includes(payload.scope_notice));
    assert.ok(card.find('a').some(link => link.href === payload.source_url && link.textContent === payload.attribution));
  });
}

const altCard = (company, title) => company.find('section').find(section => section.find('h4')[0]?.textContent === title);

test('a company without sector coverage shows no sector card and fetches no sector data', async () => {
  const {company, fetched} = await companyView('0000320193', 'AAPL');
  assert.equal(company.hidden, false);
  assert.equal(altCard(company, 'FDIC bank data'), undefined);
  assert.equal(altCard(company, 'USDOT airline data'), undefined);
  assert.ok(!fetched.some(url => url.startsWith('/search/sector/')));
  assert.ok(company.text.includes('Not mapped to this company: CMS, NJ gaming, FDIC, USDOT, BTS.'));
});

test('a failed sector fetch leaves company data visible and can be retried', async () => {
  const {company, fetched} = await companyView('0000019617', 'JPM');
  const card = altCard(company, 'FDIC bank data');
  assert.equal(company.hidden, false);
  assert.equal(card.find('table').length, 0);
  assert.ok(card.text.includes('FDIC bank data unavailable.'));
  await card.find('button')[0].events.click();
  assert.equal(fetched.filter(url => url === '/search/sector/0000019617.json').length, 2);
});

test('every stock page leads with price drivers and alt data before reported results', async () => {
  const {company, fetched} = await companyView('0000320193', 'AAPL');
  const overview = company.find('div').find(panel => panel.id === 'result-overview');
  assert.deepEqual(overview.children.map(child => child.find('h3')[0]?.textContent),
    ['Price drivers', 'Alt data', 'Reported results']);
  assert.ok(!company.find('button').some(button => ['Price drivers', 'Monthly context'].includes(button.textContent)));
  assert.ok(overview.text.includes('Largest IEX-only moves'));
  assert.ok(overview.text.includes('IEX data does not reflect trading activity on markets other than IEX.'));
  assert.ok(overview.find('a').some(anchor => anchor.href === 'https://www.iex.io/legal/hist-data-terms'));
  assert.ok(altCard(company, 'SEC 8-K 99.1 operating KPIs'));
  assert.ok(fetched.includes('/search/prices/' + (320193 % 256).toString(16).padStart(2, '0') + '.json'));
});

for (const [ticker, cik, slug, title, keys, credit] of [
  ['HUM', '0000049071', 'hum', 'CMS Medicare Advantage', ['cms:HUM'], 'Centers for Medicare & Medicaid Services'],
  ['DKNG', '0001883685', 'dkng', 'NJ gaming', ['igaming:DKNG', 'sports:DKNG'], 'New Jersey Division of Gaming Enforcement'],
]) {
  test(ticker + ' shows ' + title + ' observations with source links and attribution', async () => {
    const {company} = await companyView(cik, ticker, undefined, {}, {tracker: '/components/company/' + slug + '/'});
    const card = altCard(company, title);
    const series = JSON.parse(fs.readFileSync(path.join(root, 'components/data.json'))).series;
    assert.equal(card.find('table').length, keys.length);
    for (const key of keys) {
      const latest = [...series[key]].sort((a, b) => b.period.localeCompare(a.period))[0];
      assert.ok(card.find('a').some(anchor => anchor.href === latest.url));
    }
    assert.ok(card.text.includes(credit));
  });
}

test('filing matches add 8-K 99.1, Form 4 and 13F filings inside IEX windows without inventing times', () => {
  const move = {date: '2026-12-22', window_start: '2026-12-21T20:59:00Z', window_end: '2026-12-22T20:59:00Z', events: []};
  const quiet = {date: '2026-12-18', window_start: '2026-12-17T20:59:00Z', window_end: '2026-12-18T20:59:00Z', events: []};
  const folder = 'https://www.sec.gov/Archives/edgar/data/320193/000032019326000001/';
  const [matched, unmatched] = filingMatches([move, quiet], {
    release: {filed: '2026-12-22', url: folder + 'ex991.htm'}, secEvents: [],
    insiders: {rows: ['S', 'M'].map(code => ({filed: '2026-12-22', owner: 'Doe Jane', code, url: folder + 'form4-index.htm'}))},
    holdings: {top: [{manager: 'Fund', filed: '2026-12-22', url: folder + '13f-index.htm'},
      {manager: 'Undated', url: folder + 'undated.htm'}]},
  });
  assert.deepEqual(matched.events.map(event => event.title),
    ['Exhibit 99.1 earnings release', 'Form 4 · Doe Jane · open-market sale, exercise or conversion', '13F holdings · Fund']);
  assert.ok(matched.events.every(event => event.time_precision === 'date'));
  assert.deepEqual(unmatched.events, []);
});

test('a release with a timed 8-K matches only the window holding that timestamp', () => {
  const folder = 'https://www.sec.gov/Archives/edgar/data/320193/000032019326000001/';
  const window = (date, events) => ({date, window_start: date + 'T00:00:00Z', window_end: date + 'T23:00:00Z', events});
  const filing = {kind: 'sec_filing', title: '8-K', date: '2026-12-21', source_url: folder + 'a8k.htm', time_precision: 'timestamp'};
  const release = {filed: '2026-12-21', url: folder + 'ex991.htm'};
  const [timed, sameDay] = filingMatches([window('2026-12-22', [filing]), window('2026-12-21', [])], {release, secEvents: [filing]});
  assert.deepEqual(timed.events.map(event => [event.title, event.time_precision]),
    [['8-K', 'timestamp'], ['Exhibit 99.1 earnings release', 'timestamp']]);
  assert.deepEqual(sameDay.events, []);
  // Accepted before every listed window, and filed on the first day of one.
  assert.deepEqual(filingMatches([window('2026-12-21', [])], {release, secEvents: [filing]})[0].events, []);
  assert.deepEqual(filingMatches([window('2026-12-21', [])], {release})[0].events, []);
});

test('a timed 8-K missing from the price snapshot still matches the window holding its timestamp', () => {
  const folder = 'https://www.sec.gov/Archives/edgar/data/320193/000032019326000001/';
  const window = (start, end) => ({date: end.slice(0, 10), window_start: start, window_end: end, events: []});
  const filing = {kind: 'sec_filing', title: '8-K', date: '2026-12-21', source_url: folder + 'a8k.htm',
    time_precision: 'timestamp', timestamp: '2026-12-21T21:00:00+00:00'};
  const matched = filingMatches([window('2026-12-18T21:00:00Z', '2026-12-21T21:00:00Z'), window('2026-12-21T21:00:00Z', '2026-12-22T21:00:00Z')],
    {release: {filed: '2026-12-21', url: folder + 'ex991.htm'}, secEvents: [filing]});
  assert.deepEqual(matched.map(move => move.events.map(event => [event.title, event.source_url, event.time_precision])),
    [[['Exhibit 99.1 earnings release', folder + 'ex991.htm', 'timestamp']], []]);
});

test('BEA releases newer than the price snapshot match their window once', () => {
  const window = (start, end, events = []) => ({date: end.slice(0, 10), window_start: start, window_end: end, events});
  const release = {kind: 'macro', title: 'Personal Income and Outlays', date: '2026-12-23', time_precision: 'timestamp',
    timestamp: '2026-12-23T13:30:00+00:00', source_url: 'https://www.bea.gov/news/2026/personal-income-and-outlays-november-2026'};
  const matched = filingMatches([
    window('2026-12-22T21:00:00Z', '2026-12-23T21:00:00Z'),
    window('2026-12-23T21:00:00Z', '2026-12-24T18:00:00Z'),
    window('2026-12-22T21:00:00Z', '2026-12-23T21:00:00Z', [release]),
  ], {macroEvents: [release]});
  assert.deepEqual(matched.map(move => move.events.map(event => event.source_url)), [[release.source_url], [], [release.source_url]]);
});

test('a company page shows no Taiwan supplier card', async () => {
  const {company, fetched} = await companyView('0001046179', 'TSM');
  assert.equal(altCard(company, 'Taiwan supplier revenue'), undefined);
  assert.ok(!fetched.includes('/components/data.json'));
});

const publicSnapshot = source => JSON.parse(fs.readFileSync(path.join(root, 'search/public', source + '.json')));
const monthlyScope = 'U.S. monthly aggregate data, not company-reported results or a point-in-time archive.';

const monthlyPanel = company => company.find('div').find(panel => panel.id === 'result-public');
const publicFetches = fetched => fetched.filter(url => url.startsWith('/search/public/'));

test('the blank homepage does not offer or load monthly context', async () => {
  const {company, fetched} = await companyView();
  assert.equal(company.hidden, true);
  assert.equal(company.find('button').length, 0);
  assert.deepEqual(fetched, []);
});

for (const [ticker, cik, btsGroups, blsCount] of [
  ['DAL', '0000027904', ['airlines'], 5],
  ['UNP', '0000100885', ['rail', 'transit', 'highway'], 5],
  ['UPS', '0001090727', ['highway'], 5],
  ['WMT', '0000104169', [], 6],
  ['AAPL', '0000320193', [], 5],
]) {
  test(ticker + ' monthly context loads with the page and shows relevant recent series with provenance', async () => {
    const bls = publicSnapshot('bls'), bts = publicSnapshot('bts');
    const {company, fetched} = await companyView(cik, ticker, undefined, {bls, bts});
    const panel = monthlyPanel(company);
    assert.deepEqual(publicFetches(fetched), ['/search/public/bls.json', ...(btsGroups.length ? ['/search/public/bts.json'] : [])]);
    assert.ok(panel.text.includes(monthlyScope));
    assert.ok(panel.find('a').some(anchor => anchor.textContent === 'U.S. Bureau of Labor Statistics' &&
      anchor.href === 'https://www.bls.gov/data/'));
    const [labor, transport] = panel.find('tbody');
    assert.equal(labor.children.length, blsCount);
    assert.equal(labor.find('th').filter(th => th.textContent === bls.series.CUSR0000SA0.label).length, 1);
    assert.equal(labor.find('th').some(th => th.textContent === bls.series.CES4200000001.label), ticker === 'WMT');
    const payroll = bls.series.CES0000000001;
    for (const [key, program] of [['CES0000000001', 'ces'], ['CUSR0000SA0', 'cpi'], ['WPU00000000', 'ppi']]) {
      const row = labor.children.find(row => row.find('th')[0].textContent === bls.series[key].label);
      const [anchor] = row.find('a');
      assert.equal(anchor.href, 'https://www.bls.gov/' + program + '/');
      assert.equal(anchor.textContent, new Intl.NumberFormat('en-US', {maximumFractionDigits: 4})
        .format(bls.series[key].observations[0].value));
    }
    assert.ok(panel.find('a').every(anchor => !anchor.href.startsWith('https://download.bls.gov/')));
    assert.ok(labor.text.includes(payroll.unit));
    const month = new Intl.DateTimeFormat('en-GB', {month: 'short', year: 'numeric', timeZone: 'UTC'});
    assert.ok(labor.text.includes(month.format(new Date(payroll.latest_month + 'T00:00:00Z'))));
    if (btsGroups.length) {
      assert.deepEqual(transport.find('th').map(th => th.textContent),
        btsGroups.flatMap(group => Object.values(bts.series).filter(row => row.groups.includes(group)).map(row => row.label)));
      assert.ok(panel.find('a').some(anchor =>
        anchor.href === 'https://data.bts.gov/Research-and-Statistics/Monthly-Transportation-Statistics/crem-w557' &&
        anchor.textContent === 'U.S. DOT, Bureau of Transportation Statistics'));
      assert.ok(panel.text.includes('Snapshot ' + sectorDate(bts.snapshot_at) + ' UTC'));
    } else {
      assert.equal(transport, undefined);
    }
  });
}

test('monthly context keeps the available source visible and retries only the failed source', async () => {
  const payloads = {bls: publicSnapshot('bls'), bts: {...publicSnapshot('bts'), snapshot_at: 'invalid'}};
  const {company, fetched} = await companyView('0000027904', 'DAL', undefined, payloads);
  const panel = monthlyPanel(company);
  assert.equal(panel.find('table').length, 1);
  assert.ok(panel.text.includes('Transportation monthly data unavailable.'));
  payloads.bts = publicSnapshot('bts');
  await panel.find('button')[0].events.click();
  assert.equal(panel.find('table').length, 2);
  assert.equal(panel.find('button').length, 0);
  assert.deepEqual(publicFetches(fetched), ['/search/public/bls.json', '/search/public/bts.json', '/search/public/bts.json']);
});

test('an empty monthly snapshot does not render an empty metrics table', async () => {
  const {company} = await companyView('0000320193', 'AAPL', undefined, {bls: {...publicSnapshot('bls'), series: {}}});
  const panel = monthlyPanel(company);
  assert.equal(panel.find('table').length, 0);
  assert.ok(panel.text.includes('No matching monthly observations in this snapshot.'));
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

const Q = require('../preview/e/site/model.js');

const quarterEnds = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31', '2024-12-31'];
const annualEnds = ['2025-12-31', '2024-12-31', '2023-12-31', '2022-12-31', '2021-12-31', '2020-12-31'];
const pitchModel = (overrides = {}) => {
  const quarterly = {revenue: [110, 110, 110, 110, 100, 100, 100, 100], gross_profit: 44, operating_income: 22, free_cash_flow: 11,
    interest_expense: 2, depreciation: 5, capex: 8, income_tax: 4, pretax_income: 20, current_assets: 150, current_liabilities: 90,
    cash: 50, debt_current: 10, total_debt: 250, ...overrides};
  const annual = {revenue: [420, 400, 380, 340, 300, 250]};
  const cell = value => value === null ? null : [value, 'us-gaap:Test', 'a', 'reported', 'USD'];
  return {columns: {quarter: quarterEnds, ytd: [], annual: annualEnds}, cover_shares: [100, '2026-10-20', 'a'],
    filings: {a: ['10-Q', '2026-10-20', '/Archives/edgar/data/1/2/a-index.html']},
    lines: Object.entries(quarterly).map(([key, value]) => ({key, label: key, statement: 'income', values: {
      quarter: quarterEnds.map((_, i) => cell(Array.isArray(value) ? value[i] : value)), ytd: [],
      annual: annualEnds.map((_, i) => cell(annual[key]?.[i] ?? null))}}))};
};
const trade = {price: 20, date: '2026-12-23'};
const pitchState = ({model = pitchModel(), context = {trade, common: true, foreign: false}, drivers = null, basis = 'fcf', netDebt} = {}) => {
  let base = Q.baseline(model, valuation(model, context.common ? context.trade : null), context);
  if (netDebt !== undefined) base = Q.withNetDebt(base, netDebt);
  const parts = Q.segments(model, drivers), rates = {wacc: 0.09, terminal: 0.025, tax: base.tax.value};
  return Q.evaluate({base, parts, scenarios: Q.presets(base, parts, rates.terminal), rates, basis, selected: 'base',
    guidance: Q.guidanceRows(drivers), company: '=Test Co', ticker: 'TST', thesisText: '=HYPERLINK("x")'});
};
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' != ' + expected);

// Enough of a spreadsheet to recompute the exported formulas.
const recompute = rows => {
  const value = reference => {
    const [, letters, number] = reference.match(/^([A-Z])(\d+)$/);
    const raw = rows[number - 1][letters.charCodeAt(0) - 65];
    return typeof raw === 'string' && raw.startsWith('=') ? evaluate(raw.slice(1)) : Number(raw);
  };
  const evaluate = formula => Function('SUM', 'MAX', 'ref', 'return ' + formula
    .replace(/([A-Z])(\d+):([A-Z])(\d+)/g, (_, a, from, b, to) => Array.from({length: a === b ? to - from + 1 : b.charCodeAt(0) - a.charCodeAt(0) + 1},
      (_, i) => a === b ? a + (Number(from) + i) : String.fromCharCode(a.charCodeAt(0) + i) + from).join(','))
    .replace(/\b[A-Z]\d+\b/g, "ref('$&')").replaceAll('^', '**'))((...list) => list.reduce((x, y) => x + y, 0), Math.max, value);
  return label => { const i = rows.findIndex(row => row[0] === label); assert.ok(i >= 0, 'no row ' + label); return value('B' + (i + 1)); };
};

test('implied growth solves back to the enterprise value and explains every blank', () => {
  const ev = Q.discount([1, 2, 3, 4, 5].map(year => 1000 * 1.08 ** year * 0.1), 0.09, 0.025).ev;
  near(Q.impliedGrowth(ev, 1000, 0.1, 0.09, 0.025).growth, 0.08);
  assert.match(Q.impliedGrowth(ev, 1000, -0.1, 0.09, 0.025).reason, /zero or negative/);
  assert.match(Q.impliedGrowth(null, 1000, 0.1, 0.09, 0.025).reason, /Enterprise value is unavailable/);
  assert.match(Q.impliedGrowth(-1, 1000, 0.1, 0.09, 0.025).reason, /not positive/);
  assert.match(Q.impliedGrowth(ev, 1000, 0.1, 0.02, 0.025).reason, /WACC must exceed/);
  assert.match(Q.impliedGrowth(1e12, 1000, 0.1, 0.09, 0.025).reason, /above 100%/);
});

test('baseline takes trailing values, clamps tax and computes three and five year revenue CAGR', () => {
  const {base} = pitchState();
  assert.equal(base.revenue, 440);
  assert.equal(base.netDebt, 200);
  assert.equal(base.ev, 2200);
  near(base.growth, 0.1);
  near(base.tax.value, 0.2);
  near(base.cagr3.value, (420 / 340) ** (1 / 3) - 1);
  near(base.cagr5.value, (420 / 250) ** (1 / 5) - 1);
  assert.equal(pitchState({model: pitchModel({income_tax: 1})}).base.tax.value, 0.1);
  assert.equal(pitchState({model: pitchModel({income_tax: 15})}).base.tax.value, 0.35);
  const gap = pitchModel();
  gap.columns = {...gap.columns, quarter: ['2026-09-30', '2026-06-30', '2025-12-31', '2025-09-30']};
  assert.equal(Q.baseline(gap, null, {trade, common: true}).revenue, null);
  const retail = pitchModel();
  retail.columns = {...retail.columns, quarter: ['2026-08-30', '2026-05-10', '2026-02-15', '2025-11-23']};
  assert.equal(Q.baseline(retail, null, {trade, common: true}).revenue, 440);
});

test('presets order bear, base and bull and the forecast ties to a target price and value bridge', () => {
  const state = pitchState();
  const {bear, base, bull} = state.results;
  assert.ok(bear.target < base.target && base.target < bull.target);
  near(state.scenarios.base.growth[0], 0.1);
  near(state.scenarios.base.growth[4], 0.025);
  const first = base.forecast[0];
  near(first.ufcf, first.ebit - first.taxes + first.da - first.capex - first.change);
  near(base.target, (base.ev - 200) / 100);
  near(base.upside, base.target / 20 - 1);
  near(state.bridge[0].value + state.bridge[1].value + state.bridge[2].value, state.bridge[3].value);
  near(state.matrix.cells[2][2], state.implied.growth);
});

test('missing price, shares or net debt stay blank with a reason', () => {
  const noPrice = pitchState({context: {trade: null, common: true}});
  assert.equal(noPrice.implied.growth, undefined);
  assert.match(noPrice.base.missing.join(' '), /No IEX price/);
  assert.equal(noPrice.thesis.upside, null);
  const noShares = pitchState({model: {...pitchModel(), cover_shares: null}});
  assert.match(noShares.base.missing.join(' '), /share count/);
  assert.equal(noShares.thesis.target, null);
  const noDebt = pitchState({model: pitchModel({total_debt: null})});
  assert.equal(noDebt.base.ev, null);
  assert.equal(noDebt.matrix, null);
  assert.match(noDebt.base.missing.join(' '), /Total debt is not tagged/);
  assert.match(noDebt.thesis.reason, /Net debt is unavailable/);
  assert.match(pitchState({model: pitchModel({depreciation: null})}).thesis.reason, /D&A/);
  assert.match(pitchState({model: null}).thesis.reason, /Four consecutive quarters/);
});

test('net debt entered by the analyst is labelled as such and clears back to blank', () => {
  const state = pitchState({model: pitchModel({total_debt: null}), netDebt: 300});
  assert.equal(state.base.ev, 2300);
  const rows = Q.workbookRows(state);
  near(recompute(rows)('Net debt (your input, not from a filing)'), 300);
  assert.match(Q.pitchHTML(state), /your input, not a filed figure/);
  assert.equal(Q.withNetDebt(state.base, null).ev, null);
});

test('segments are used only when they reconcile to filed revenue', () => {
  const fact = (member, value, end = '2025-12-31') => ({concept: 'us-gaap:Revenues', members: [member], unit: 'USD', form: '10-K',
    start: end.slice(0, 4) + '-01-01', end, value, url: 'https://www.sec.gov/Archives/edgar/data/1/2/x.htm'});
  const drivers = {xbrl: [fact('Segment: A', 300), fact('Segment: B', 120), fact('Segment: A', 250, '2024-12-31')], release: null};
  const state = pitchState({drivers});
  assert.deepEqual(state.parts.rows.map(row => row.name), ['A', 'B']);
  near(state.parts.rows[0].growth, 0.2);
  near(state.thesis.forecast[0].revenue, state.thesis.segments[0][0] + state.thesis.segments[1][0]);
  near(recompute(Q.workbookRows(state))('Target price (DCF value per share)'), state.thesis.target, 1e-6);
  const partial = Q.segments(pitchModel(), {xbrl: [fact('Segment: A', 100), fact('Segment: B', 100)]});
  assert.deepEqual(partial.rows, []);
  assert.match(partial.reason, /do not add back/);
});

test('exported workbook formulas recompute the model and trace history to SEC filings', () => {
  for (const basis of ['fcf', 'ebit']) {
    const state = pitchState({basis});
    const rows = Q.workbookRows(state), cell = recompute(rows);
    near(cell('Trailing revenue'), 440);
    near(cell('Market enterprise value'), 2200);
    near(cell('DCF enterprise value'), state.thesis.ev, 1e-6);
    near(cell('Target price (DCF value per share)'), state.thesis.target);
    near(cell('Upside / downside'), state.thesis.upside);
    near(cell('Check: implied-path enterprise value'), 2200, 1e-4);
  }
  const state = pitchState();
  const rows = Q.workbookRows(state);
  const history = rows.filter(row => row[0] === 'revenue');
  assert.ok(annualEnds.every(end => history.some(row => row[1] === end)));
  assert.ok(history.every(row => row[6].startsWith('https://www.sec.gov/Archives/')));
  assert.ok(rows.some(row => row[0] === 'Cover-page shares as of' && row[2].startsWith('https://www.sec.gov/')));
  assert.equal(rows[0][0].startsWith("'=Test Co"), true);
  assert.equal(rows.find(row => row[0] === 'Variant view')[1], '\'=HYPERLINK("x")');
});

test('pitch has three slides, escapes analyst text and labels guidance as issuer guidance', () => {
  const release = {filed: '2026-10-27', url: 'https://www.sec.gov/Archives/edgar/data/1/2/ex991.htm',
    tables: [{kind: 'guidance', rows: [{label: 'Net yields', values: [['FY', '3% to 4%']]}]}]};
  const state = pitchState({drivers: {xbrl: [], release}});
  state.thesisText = '<script>x</script>';
  const html = Q.pitchHTML(state);
  assert.equal(html.match(/<section>/g).length, 3);
  assert.match(html, /Market Expectations[\s\S]*Thesis[\s\S]*Revenue Build/);
  assert.match(html, /Issuer guidance \(8-K Exhibit 99\.1\), not consensus/);
  assert.doesNotMatch(html, /<script>/);
});

test('overlapping breakdowns on one axis resolve to the split that adds up', () => {
  const fact = (member, value) => ({concept: 'us-gaap:Revenues', members: ['Product: ' + member], unit: 'USD', form: '10-K',
    start: '2025-01-01', end: '2025-12-31', value, url: 'https://www.sec.gov/Archives/edgar/data/1/2/x.htm'});
  const drivers = {xbrl: [fact('Itinerary', 400), fact('Other', 20), fact('Ticket', 300), fact('Onboard', 120), fact('Port costs', 30)]};
  assert.deepEqual(Q.segments(pitchModel(), drivers).rows.map(row => row.name), ['Ticket', 'Onboard']);
});

test('ownership tab cites the SEC, links each filing and shows 13F change against the prior quarter', async () => {
  const filing = 'https://www.sec.gov/Archives/edgar/data/320193/000000000126000001/0000000001-26-000001-index.htm';
  const payload = {schema_version: 1, companies: {'0000320193': {
    insiders: {since: '2025-12-26', through: '2026-12-26', transactions: 1, buys: {trades: 0, shares: 0, value: 0},
      sells: {trades: 1, shares: 40, value: 800}, rows: [{date: '2026-11-02', code: 'S', security: 'Common Stock', shares: 40,
        price: 20, acquired: 'D', after: 460, indirect: false, owner: 'DOE JANE', role: 'CFO', url: filing}]},
    institutions: {AAPL: {period: '2026-09-30', prior_period: '2026-06-30', holders: 2, shares: 17, value: 34,
      prior_holders: 1, prior_shares: 8, top: [{manager: 'Manager One', shares: 15, value: 30, prior_shares: 8, url: filing},
        {manager: 'Manager Two', shares: 2, value: 4, prior_shares: null, url: 'javascript:alert(1)'}]}},
  }}};
  const ids = new Map();
  const context = vm.createContext({
    document: {querySelector: selector => ids.get(selector) || ids.set(selector, new TestElement(selector)).get(selector),
      createElement: tag => new TestElement(tag), body: new TestElement('body')},
    window: {addEventListener() {}}, location: {search: '?cik=0000320193&ticker=AAPL'}, URLSearchParams,
    fetch: async url => ({ok: true, json: async () => url.startsWith('/search/data/') ?
      {'0000320193': {aliases: [['AAPL', 'Apple Inc.', 'Nasdaq']]}} : payload}),
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'search/search.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  const company = ids.get('#company');
  company.find('button').find(button => button.textContent === 'Ownership').events.click();
  await new Promise(resolve => setImmediate(resolve));
  const panel = company.find('div').find(div => div.id === 'result-ownership');

  assert.ok(panel.text.includes('Source: SEC EDGAR (Form 4 / Form 13F filings)'));
  assert.ok(panel.text.includes('Open-market sale'));
  assert.ok(panel.text.includes('+7'));
  assert.ok(panel.text.includes('No prior filing'));
  assert.deepEqual(panel.find('a').filter(link => link.textContent === 'Filing').map(link => link.href), [filing, filing]);
});

test('letter scanner tab cites the SEC, filters unsafe URLs and renders company and market-wide activist themes', async () => {
  const filing = 'https://www.sec.gov/Archives/edgar/data/320193/000110465926012345/0001104659-26-012345-index.html';
  const companyPayload = {schema_version: 1, companies: {'0000320193': {
    ticker: 'AAPL', name: 'Apple Inc.', filings: [{
      accession: '0001104659-26-012345', cik: '0000320193', ticker: 'AAPL', form: 'SCHEDULE 13D',
      filed: '2026-12-23', filers: ['Activist Partners LP'], stake_pct: 6.4,
      themes: ['strategic-review', 'capital-allocation'],
      theme_labels: ['Strategic review & M&A', 'Capital allocation & buybacks'],
      debates: ['Standalone vs. Sale / Strategic Review'],
      has_exhibit_99: true, summary: 'Activist Partners LP (6.4% stake) filed SCHEDULE 13D flagging Strategic review & M&A.',
      short_quote: 'The Reporting Persons urge a strategic review and accelerated buybacks.',
      analysis_mode: 'heuristic', llm_status: 'unconfigured', url: filing,
    }],
  }}};
  const summaryPayload = {schema_version: 1, generated_at: '2026-12-27T07:00:00Z',
    source: 'SEC EDGAR Schedule 13D / 13D-A', analysis_mode: 'heuristic', llm_ready: true,
    llm_env_var: 'QUARTERMARK_LLM_API_KEY', quarters_scanned: ['2026-Q4'],
    total_filings: 2, activist_filings: 2, total_companies: 2,
    themes: [{slug: 'strategic-review', label: 'Strategic review & M&A', count: 2, tickers: ['AAPL', 'MINE']}],
    debates: [{label: 'Standalone vs. Sale / Strategic Review', count: 2, tickers: ['AAPL', 'MINE']}],
    recent: [
      companyPayload.companies['0000320193'].filings[0],
      {accession: '0001104659-26-099999', cik: '0001234567', ticker: 'MINE', form: 'SCHEDULE 13D',
        filed: '2026-12-22', filers: ['Muddy Waters Capital LLC'], stake_pct: 18.9,
        themes: ['strategic-review'], theme_labels: ['Strategic review & M&A'],
        debates: ['Standalone vs. Sale / Strategic Review'],
        summary: 'Muddy Waters filed SCHEDULE 13D.', short_quote: '', analysis_mode: 'heuristic',
        url: 'javascript:alert(1)'},
    ],
  };
  const ids = new Map();
  const context = vm.createContext({
    document: {querySelector: selector => ids.get(selector) || ids.set(selector, new TestElement(selector)).get(selector),
      createElement: tag => new TestElement(tag), body: new TestElement('body')},
    window: {addEventListener() {}}, location: {search: '?cik=0000320193&ticker=AAPL'}, URLSearchParams,
    fetch: async url => ({ok: true, json: async () =>
      url.startsWith('/search/data/') ? {'0000320193': {aliases: [['AAPL', 'Apple Inc.', 'Nasdaq']]}} :
      url === '/search/letters/summary.json' ? summaryPayload : companyPayload}),
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'search/search.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  const company = ids.get('#company');
  company.find('button').find(button => button.textContent === 'Letter Scanner').events.click();
  await new Promise(resolve => setImmediate(resolve));
  const panel = company.find('div').find(div => div.id === 'result-letters');

  assert.ok(panel.text.includes('Source: SEC EDGAR (Schedule 13D / 13D-A filings)'));
  assert.ok(panel.text.includes('Activist Partners LP'));
  assert.ok(panel.text.includes('Standalone vs. Sale / Strategic Review'));
  assert.ok(panel.text.includes('Found by keyword matching'));
  assert.ok(!panel.text.includes('QUARTERMARK_LLM_API_KEY'));
  // Recent ticker links render as real <a> elements, never stringified objects.
  assert.ok(!panel.text.includes('[object '));
  assert.ok(panel.find('a').some(link => link.textContent === 'MINE' && link.href === '/?cik=0001234567&ticker=MINE'));
  // Only valid SEC Archive URLs become Filing links; javascript: URL is rejected.
  assert.deepEqual(panel.find('a').filter(link => link.textContent === 'Filing').map(link => link.href), [filing, filing]);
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
