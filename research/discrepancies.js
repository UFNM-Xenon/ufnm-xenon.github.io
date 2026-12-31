// Compares figures a company has given for the same operating metric. It sorts out why two may differ and never picks one.

const REASONS = {
  basis: "One is a forecast or guidance and the other is a reported figure.",
  date: "The figures are for different dates.",
  undated: "At least one source does not say which date its figure is for.",
  approximate: "At least one figure is stated as approximate.",
  source: "One figure was entered by you from a source Quartermark has not read.",
  none: "Same metric and date. The sources held here give no reason for the difference.",
};
export const reasonText = id => REASONS[id];

const NOUNS = /\b(ship|vessel|resort|store|restaurant|location|club|studio|hotel|clinic|hospital|branch|aircraft|employee|member|subscriber|customer|communit|warehouse|salon|rig|home)(?:s|es|ies|y)?\b/i;
const SAME = { vessel: "ship", communit: "community" };
const MONTHS = { three: 3, six: 6, nine: 9, twelve: 12 };
const NAMES = "january february march april may june july august september october november december".split(" ");
const pad = value => String(value).padStart(2, "0");

// "Three Months Ended September 30 2026", "Q4 2026" or "FY 2026" to an end date and a length in months.
export function readColumn(text, yearEnd) {
  const ended = text.match(/^(?:(three|six|nine|twelve) months|(quarter)|(?:full |fiscal )?(year)) ended ([a-z]+) (\d{1,2}),? (20\d\d)$/i);
  if (ended) {
    const month = NAMES.indexOf(ended[4].toLowerCase()) + 1;
    return month ? { period: `${ended[6]}-${pad(month)}-${pad(ended[5])}`, months: ended[1] ? MONTHS[ended[1].toLowerCase()] : ended[2] ? 3 : 12 } : null;
  }
  const last = text.match(/^(q4|fourth quarter|fy|full year|fiscal year|year) (20\d\d)$/i);
  if (last && yearEnd) return { period: last[2] + yearEnd.slice(4), months: /^(q4|fourth)/i.test(last[1]) ? 3 : 12 };
  return null;
}
const single = text => /^\(?-?\$?\d[\d,]*(\.\d+)?%?\)?$/.test(text) ? Number(text.replace(/[$,%()]/g, "")) * (/^\(|^-/.test(text) ? -1 : 1) : null;

// Operating rows of earnings releases, one entry per label and period.
// A figure is guidance only if its period ends after the release. Some tables headed as outlook also carry past results.
export function operatingRows(releases, yearEnd) {
  const rows = [];
  for (const release of releases) for (const table of release.tables) if (table.kind !== "financial") for (const row of table.rows) {
    const seen = new Set();
    row.values.forEach(([column, printed], i) => {
      const when = readColumn(column.trim(), yearEnd);
      if (!when || seen.has(column)) return;
      seen.add(column);
      rows.push({ label: row.label, basis: when.period > release.filed ? "guidance" : "actual", ...when, printed, scale: row.units?.[i] ?? null, value: single(printed), filed: release.filed, url: release.url });
    });
  }
  return rows;
}

export function countFigures(rows) {
  return rows.filter(row => row.value !== null && NOUNS.test(row.label) && /\b(count|number of|total|ending|period end|average)\b/i.test(row.label) && !/revenue|sales|cost|price|per\b/i.test(row.label)).map(row => {
    const noun = row.label.match(NOUNS)[1].toLowerCase(), metric = SAME[noun] ?? noun, average = /average/i.test(row.label);
    return { metric, name: metric[0].toUpperCase() + metric.slice(1) + " count", measure: average ? `average over ${row.months} months` : "count", value: row.value, period: row.period, basis: row.basis, approximate: false, filed: row.filed,
      source: row.basis === "guidance" ? "Guidance table, earnings release" : "Operating table, earnings release", url: row.url, quote: row.label };
  });
}

export function explain(a, b) {
  const reasons = [];
  if (a.basis !== b.basis) reasons.push("basis");
  if (!a.period || !b.period) reasons.push("undated"); else if (a.period !== b.period) reasons.push("date");
  if (a.approximate || b.approximate) reasons.push("approximate");
  if (a.own || b.own) reasons.push("source");
  return reasons.length ? reasons : ["none"];
}

// A metric that simply moved between two reported dates is not a conflict. Everything else that differs is shown.
export function compare(figures) {
  const groups = new Map();
  for (const figure of figures) if (Number.isFinite(figure.value)) groups.set(figure.metric, [...(groups.get(figure.metric) ?? []), figure]);
  const output = [];
  for (const [metric, all] of groups) {
    const seen = new Set(), rows = all.filter(row => { const key = [row.value, row.measure, row.period, row.basis, row.url].join("|"); return seen.has(key) ? false : seen.add(key); });
    const newest = rows.map(row => row.filed ?? "").sort().at(-1), recent = rows.filter(row => row.own || row.basis === "guidance" && row.filed === newest || !newest || Date.parse(newest) - Date.parse(row.filed) < 330 * 864e5);
    const current = recent.filter(row => row.basis === "actual" && row.period).map(row => row.period).sort().at(-1), pairs = [];
    const usable = recent.filter(row => row.measure !== "change" && (row.basis === "guidance" || row.own || !row.period || row.period === current));
    for (let i = 0; i < usable.length; i++) for (let j = i + 1; j < usable.length; j++) {
      const [a, b] = [usable[i], usable[j]];
      if (a.value === b.value || a.measure !== b.measure || a.basis === b.basis && a.period && b.period && a.period !== b.period) continue;
      if (!pairs.some(pair => new Set([pair.a.value, pair.b.value, a.value, b.value]).size === 2 && pair.reasons.join() === explain(a, b).join())) pairs.push({ a, b, reasons: explain(a, b) });
    }
    if (!pairs.length) continue;
    pairs.sort((x, y) => (x.reasons[0] === "none" ? 0 : x.reasons.length) - (y.reasons[0] === "none" ? 0 : y.reasons.length));
    output.push({ metric, name: rows[0].name, pairs, figures: recent.sort((x, y) => (y.filed ?? "").localeCompare(x.filed ?? "") || (y.period ?? "").localeCompare(x.period ?? "") || y.value - x.value), unexplained: pairs.filter(pair => pair.reasons[0] === "none").length });
  }
  return output.sort((a, b) => b.unexplained - a.unexplained || a.metric.localeCompare(b.metric));
}
