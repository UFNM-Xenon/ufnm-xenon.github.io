const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const {rankedCompanies, latestPeriod, eventRows} = require('../preview/e/site/search.js');
const root = path.resolve(__dirname, '..');
const index = JSON.parse(fs.readFileSync(path.join(root, 'search/index.json')));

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
