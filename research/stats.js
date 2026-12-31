// Deterministic calculations. Missing periods stay missing: nothing is filled, smoothed or extrapolated.

const DAY = 864e5;
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

export function isRate(unit) {
  return /^(%|ratio|months)$/.test(unit);
}

// Growth in % for levels; change in the unit itself for rates and ratios, where "% growth" misleads.
export function change(now, before, unit) {
  if (now == null || before == null) return null;
  if (isRate(unit)) return now - before;
  return before > 0 ? (now / before - 1) * 100 : null;
}

function find(rows, target, tolerance) {
  let best = null;
  for (const row of rows) {
    const gap = Math.abs(days(row[0], target));
    if (gap <= tolerance && (!best || gap < best.gap)) best = { row, gap };
  }
  return best?.row ?? null;
}

function shift(period, months) {
  const day = new Date(period + "T00:00:00Z");
  const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate() === day.getUTCDate();
  const target = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + months, 1));
  const length = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(last ? length : Math.min(length, day.getUTCDate()));
  return target.toISOString().slice(0, 10);
}

export function stepMonths(frequency) {
  return { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 }[frequency] ?? 1;
}

export function withChanges(rows, unit, frequency) {
  const step = stepMonths(frequency), tolerance = Math.min(12, step * 6);
  return rows.map(([period, value, meta]) => ({
    period, value, meta: meta ?? null,
    yoy: change(value, find(rows, shift(period, -12), tolerance)?.[1], unit),
    sequential: change(value, find(rows, shift(period, -step), tolerance)?.[1], unit),
  }));
}

// Each member's share of the panel's year-on-year change, in percentage points of the panel total.
export function contributions(members, period) {
  const prior = shift(period, -12);
  const rows = members.map(member => ({ entity: member.entity, now: find(member.observations, period, 12)?.[1] ?? null,
    before: find(member.observations, prior, 12)?.[1] ?? null }));
  if (rows.some(row => row.now === null || row.before === null)) return null;
  const base = rows.reduce((sum, row) => sum + row.before, 0);
  if (!(base > 0)) return null;
  return rows.map(row => ({ ...row, growth: change(row.now, row.before, ""), points: (row.now - row.before) / base * 100 }))
    .sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
}

// Panel total without one company, so a company is never benchmarked against itself.
export function excluding(series, metric, cik) {
  const members = series.filter(item => item.metric === metric && item.entity && item.entity.id !== cik);
  if (!members.length) return [];
  const maps = members.map(item => new Map(item.observations.map(row => [row[0], row[1]])));
  return [...maps[0].keys()].filter(period => maps.every(map => map.has(period))).sort()
    .map(period => [period, maps.reduce((sum, map) => sum + map.get(period), 0)]);
}

function calendarQuarter(end) {
  const year = Number(end.slice(0, 4));
  const choices = [[year - 1, "12-31"], [year, "03-31"], [year, "06-30"], [year, "09-30"], [year, "12-31"]].map(([y, d]) => `${y}-${d}`);
  return choices.reduce((best, item) => Math.abs(days(item, end)) < Math.abs(days(best, end)) ? item : best);
}

// Restate an indicator on a company's fiscal quarters. Monthly data uses the three months whose last month end is
// nearest the fiscal quarter end; quarterly data uses the nearest calendar quarter. Incomplete quarters are dropped.
export function toFiscalQuarters(rows, frequency, aggregation, quarterEnds) {
  const values = new Map(rows.map(row => [row[0], row[1]]));
  const output = [];
  for (const end of quarterEnds) {
    if (frequency === "quarterly") {
      const quarter = calendarQuarter(end);
      if (values.has(quarter)) output.push([end, values.get(quarter), { from: quarter, to: quarter, offset: days(quarter, end) }]);
    } else if (frequency === "monthly") {
      const day = new Date(end + "T00:00:00Z");
      const ends = [-1, 0].map(m => new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1 + m, 0)).toISOString().slice(0, 10));
      const last = Math.abs(days(ends[0], end)) < Math.abs(days(ends[1], end)) ? ends[0] : ends[1];
      const months = [shift(last, -2), shift(last, -1), last];
      const picked = months.map(month => values.get(month));
      if (picked.some(value => value === undefined)) continue;
      const total = picked.reduce((a, b) => a + b, 0);
      output.push([end, aggregation === "sum" ? total : aggregation === "last" ? picked[2] : total / 3,
        { from: months[0], to: last, offset: days(last, end) }]);
    }
  }
  return output.sort((a, b) => a[0].localeCompare(b[0]));
}

// How often two growth rates sped up or slowed down together. A count, not a statistical test.
export function agreement(left, right) {
  const other = new Map(right.map(row => [row.period, row.yoy]));
  const pairs = left.filter(row => row.yoy !== null && other.get(row.period) != null)
    .map(row => [row.period, row.yoy, other.get(row.period)]).sort((a, b) => a[0].localeCompare(b[0]));
  let same = 0, moves = 0;
  for (let i = 1; i < pairs.length; i++) {
    if (days(pairs[i - 1][0], pairs[i][0]) > 120) continue;
    const a = Math.sign(pairs[i][1] - pairs[i - 1][1]), b = Math.sign(pairs[i][2] - pairs[i - 1][2]);
    if (!a || !b) continue;
    moves++;
    if (a === b) same++;
  }
  return { same, moves, overlap: pairs.length };
}

// Company statement lines, from the published SEC financials shard.
export function companySeries(model, key) {
  const line = model?.lines.find(item => item.key === key);
  if (!line) return [];
  return model.columns.quarter.map((end, i) => {
    const cell = line.values.quarter[i];
    if (!cell) return null;
    const [concept, accession, basis, unit] = model.tags[cell[1]], filing = model.filings[accession];
    return [end, cell[0], { concept, basis, unit, url: filing ? "https://www.sec.gov" + filing[2] : null, form: filing?.[0], filed: filing?.[1] }];
  }).filter(Boolean).reverse();
}

export function ratioSeries(top, bottom) {
  const base = new Map(bottom.map(row => [row[0], row[1]]));
  return top.filter(row => base.get(row[0]) > 0).map(row => [row[0], row[1] / base.get(row[0]) * 100, row[2]]);
}

// Annual revenue by one reported dimension, skipping eliminations and multi-dimension rows.
export function segmentMix(facts, dimension) {
  const rows = (facts ?? []).filter(fact => fact.form === "10-K" && fact.members.length === 1 && fact.members[0].startsWith(dimension + ": ") &&
    /:(Revenues|RevenueFromContractWithCustomer(Ex|In)cludingAssessedTax)$/.test(fact.concept) && fact.unit === "USD" && fact.start &&
    days(fact.start, fact.end) > 340 && days(fact.start, fact.end) < 380);
  if (!rows.length) return null;
  const end = rows.map(fact => fact.end).sort().at(-1);
  const concepts = new Map();
  for (const fact of rows) if (fact.end === end && fact.value > 0) concepts.set(fact.concept, [...(concepts.get(fact.concept) ?? []), fact]);
  const [concept, latest] = [...concepts].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
  if (!latest) return null;
  return { end, concept, url: latest[0].url, items: latest.map(fact => {
    const before = rows.find(old => old.concept === concept && old.members[0] === fact.members[0] && Math.abs(days(old.end, end) - 365) < 12);
    return { name: fact.members[0].slice(dimension.length + 2), value: fact.value, growth: change(fact.value, before?.value, "") };
  }).sort((a, b) => b.value - a.value) };
}

export function parseUpload(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(line => line.trim());
  const rows = [];
  lines.forEach((line, i) => {
    const [rawDate, ...rest] = line.split(/[,;\t]/).map(cell => cell.trim().replace(/^"|"$/g, ""));
    const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(rawDate);
    if (!match) {
      if (i === 0) return;
      throw new Error(`Line ${i + 1}: write the date as YYYY-MM or YYYY-MM-DD.`);
    }
    const month = Number(match[2]), length = new Date(Date.UTC(Number(match[1]), month, 0)).getUTCDate();
    if (month < 1 || month > 12 || (match[3] && (Number(match[3]) < 1 || Number(match[3]) > length))) throw new Error(`Line ${i + 1}: ${rawDate} is not a date.`);
    const value = rest[0] === "" || rest[0] === undefined ? NaN : Number(rest[0]);
    if (!Number.isFinite(value) || rest.length > 1) throw new Error(`Line ${i + 1}: expected one number after the date, without thousands separators.`);
    rows.push([`${match[1]}-${match[2]}-${match[3] ?? length}`, value]);
  });
  rows.sort((a, b) => a[0].localeCompare(b[0]));
  if (rows.length < 2) throw new Error("The file needs at least two dated values.");
  if (new Set(rows.map(row => row[0])).size !== rows.length) throw new Error("The file has two values for the same date.");
  return rows;
}

// Operating margin by segment, from operating income tagged on the same segments for the same year.
export function segmentMargins(facts, mix) {
  const out = new Map();
  for (const row of facts ?? []) {
    if (row.form !== "10-K" || row.end !== mix.end || row.members.length !== 1 || !row.members[0].startsWith("Segment: ") || !/:OperatingIncomeLoss$/.test(row.concept) || !row.start || Date.parse(row.end) - Date.parse(row.start) < 340 * 864e5) continue;
    const sales = mix.items.find(item => item.name === row.members[0].slice(9));
    if (sales?.value > 0) out.set(sales.name, { profit: row.value, margin: row.value / sales.value * 100, url: row.url });
  }
  return out;
}
