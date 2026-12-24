const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const {rankedCompanies, latestPeriod} = require('../preview/e/site/search.js');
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
