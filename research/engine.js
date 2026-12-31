// Question matching and dataset selection. Pure functions, no network and no language model:
// the same question, company and registry always give the same answer.

export const RELATIONSHIP = {
  direct: { label: "Direct measure", help: "Measures the company’s own operating KPI, within the stated scope." },
  proxy: { label: "Indirect proxy", help: "Measures the driver at industry, peer or customer level. It cannot confirm the company’s own result." },
  context: { label: "Context only", help: "Relevant background. Not enough to test the thesis on its own." },
};
const ORDER = { direct: 0, proxy: 1, context: 2 };
const INTERVAL = { daily: 1, weekly: 7, monthly: 31, quarterly: 92, semiannual: 184, annual: 366 };
const UP = ["benefit", "strong", "higher", "accelerat", "improv", "gain", "grow", "growth", "rising", "rise", "increas", "recover", "expand", "tighten", "widen", "more"];
const DOWN = ["weak", "declin", "fall", "lower", "slow", "los", "drop", "destock", "adjust", "reduc", "cut", "contract", "shrink", "soften", "less", "compress"];
const SPLIT = /\s+(?:or merely|or just|or simply|or is it|or|rather than|versus|vs\.?|instead of|as opposed to)\s+/i;

export function normalize(value) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function stem(word) {
  return word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

const words = text => normalize(text).split(" ").filter(Boolean).map(stem);

function findTerm(tokens, term) {
  const parts = words(term);
  for (let i = 0; i + parts.length <= tokens.length; i++) {
    if (parts.every((part, j) => tokens[i + j] === part)) return [i, i + parts.length];
  }
  return null;
}

// Drivers named in a passage. A longer phrase claims its words, so "fuel surcharge" cannot also match "fuel".
export function matchDrivers(text, drivers) {
  const tokens = words(text);
  const hits = [];
  for (const driver of drivers) for (const term of driver.terms) {
    const span = findTerm(tokens, term);
    if (span) hits.push({ driver: driver.id, term, start: span[0], end: span[1] });
  }
  hits.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const kept = [];
  for (const hit of hits) {
    const inside = hits.some(k => k.driver !== hit.driver && k.start <= hit.start && k.end >= hit.end && k.end - k.start > hit.end - hit.start);
    if (!inside && !kept.some(k => k.driver === hit.driver)) kept.push(hit);
  }
  return kept.sort((a, b) => a.start - b.start).map(hit => ({ ...hit, direction: direction(tokens, hit) }));
}

// The closest direction word to the matched term. Null when the text states none.
function direction(tokens, { start, end }) {
  let best = null;
  tokens.forEach((token, i) => {
    const sign = DOWN.some(cue => token.startsWith(cue)) ? "down" : UP.some(cue => token.startsWith(cue)) ? "up" : null;
    if (!sign) return;
    const distance = i < start ? start - i : i >= end ? i - end + 1 : 0;
    if (distance <= 6 && (!best || distance < best.distance)) best = { sign, distance };
  });
  return best?.sign ?? null;
}

export function readQuestion(question, industry, drivers) {
  const clauses = question.split(SPLIT).map(text => text.replace(/[?.\s]+$/, "").trim()).filter(Boolean);
  const parsed = clauses.map(text => ({ text, drivers: matchDrivers(text, drivers) }));
  const claimed = new Set();
  const explanations = [];
  if (parsed.length > 1) for (const clause of parsed) {
    const own = clause.drivers.filter(hit => !claimed.has(hit.driver));
    own.forEach(hit => claimed.add(hit.driver));
    if (own.length) explanations.push({ text: clause.text, drivers: own });
  }
  const competing = explanations.length > 1;
  const named = new Map();
  for (const hit of competing ? explanations.flatMap(item => item.drivers) : matchDrivers(question, drivers)) named.set(hit.driver, hit);
  const added = (industry?.primary ?? []).filter(id => !named.has(id));
  return { named: [...named.values()], added, competing: competing ? explanations : [] };
}

export function matchIndustry(sic, industries) {
  const code = Number(sic);
  if (!sic || !Number.isInteger(code)) return null;
  let best = null;
  for (const industry of industries) for (const part of industry.sic) {
    const [low, high = low] = part.split("-").map(Number);
    if (low <= code && code <= high && (!best || high - low < best.width)) best = { industry, width: high - low };
  }
  return best?.industry ?? null;
}

export function searchCompanies(index, query, limit = 8) {
  const term = normalize(query);
  if (!term) return [];
  const parts = term.split(" ");
  const best = new Map();
  for (const [ticker, name, cik, exchange] of index) {
    const symbol = normalize(ticker), title = normalize(name);
    const rank = symbol === term ? 0 : title === term ? 1 : title.startsWith(term) ? 2 : symbol.startsWith(term) ? 3 :
      parts.every(part => (" " + title).includes(" " + part)) ? 4 : null;
    if (rank !== null && rank < (best.get(cik)?.rank ?? 9)) best.set(cik, { ticker, name, cik, exchange, rank });
  }
  return [...best.values()].sort((a, b) => a.rank - b.rank || a.name.length - b.name.length || a.name.localeCompare(b.name)).slice(0, limit);
}

export function covers(dataset, cik) {
  return Boolean(cik && dataset.snapshot?.entities.some(entity => entity.id === cik));
}

// What a dataset can say about this company, which may be weaker than what it says about the companies it covers.
export function relationship(dataset, link, company) {
  if (link.relationship !== "direct") return { type: link.relationship, note: "" };
  if (link.direct_for && !link.direct_for.includes(company.industry?.id)) {
    return { type: "proxy", note: "Measures this company’s customers rather than the company." };
  }
  if (!dataset.snapshot) return { type: "direct", note: "Direct only if the source covers this company. Check at the source." };
  if (covers(dataset, company.cik)) return { type: "direct", note: "" };
  return { type: "proxy", note: `Covers ${dataset.snapshot.entities.length} other companies, not this one. Use as a peer benchmark.` };
}

export function freshness(dataset, today = new Date().toISOString().slice(0, 10)) {
  const info = dataset.snapshot;
  if (!info) return { state: "link", label: "Link only", detail: "Quartermark holds no observations. Open the source." };
  const overdue = info.next_expected < today;
  const base = {
    scheduled: ["auto", "Automatically refreshed", "Collected by a scheduled job. Not real-time."],
    manual: ["cached", "Cached", "Collected by a manually run job."],
    uploaded: ["uploaded", "Manually uploaded", "Added in this browser. Not checked by Quartermark."],
    imported: ["cached", "Cached", "Taken from Quartermark’s last published source refresh."],
  }[info.origin];
  return { state: overdue ? "overdue" : base[0], label: overdue ? base[1] + ", overdue" : base[1],
    detail: overdue ? `A newer period was expected by ${info.next_expected}.` : base[2] };
}

const years = (from, to) => (Date.parse(to) - Date.parse(from)) / (365.25 * 864e5);

// Eight ordinal judgements, each with its reason. Deliberately not combined into a number.
export function assess(dataset, link, company, { named = false, today } = {}) {
  const rel = relationship(dataset, link, company), info = dataset.snapshot, fresh = freshness(dataset, today);
  const wait = INTERVAL[dataset.frequency] + dataset.lag_days;
  const span = info ? years(info.first_period, info.latest_period) : null;
  const official = { government: "Government agency", regulator: "Regulator", statistical: "Official statistical source",
    issuer_filings: "Audited or reviewed company filings", industry_body: "Industry body" }[dataset.provider_type];
  const open = ["allowed", "attribution"].includes(dataset.licence.redistribution);
  const factors = [
    ["Relevance", { direct: "strong", proxy: "adequate", context: "weak" }[rel.type],
      (named ? "Your question names this driver. " : "Added from the industry template. ") + RELATIONSHIP[rel.type].help],
    ["Source credibility", dataset.uploaded ? "weak" : dataset.provider_type === "industry_body" ? "adequate" : "strong", dataset.uploaded ? "Supplied by you. Quartermark has not checked it." : official + "."],
    ["Granularity", { company: "strong", product: "adequate", state: "adequate", national: "weak" }[dataset.granularity.level], dataset.granularity.note],
    ["Timeliness", dataset.uploaded ? "unknown" : fresh.state === "overdue" ? "weak" : wait <= 60 ? "strong" : wait <= 150 ? "adequate" : "weak",
      dataset.uploaded ? "Release timing is not known for an upload." : `${cap(dataset.frequency)}, about ${dataset.lag_days} days after period end.` + (fresh.state === "overdue" ? " " + fresh.detail : "")],
    ["Historical depth", span === null ? "unknown" : span >= 5 ? "strong" : span >= 2 ? "adequate" : "weak",
      span === null ? `Source history starts ${dataset.history_start}. None is held here.` : `${span < 1 ? "Under 1 year" : span.toFixed(1) + " years"} held here.`],
    ["Reproducibility", dataset.uploaded ? "weak" : info ? "strong" : /API|download|file/i.test(dataset.access.method) ? "adequate" : "weak",
      dataset.uploaded ? "Held only in this browser. Others need the same file." : info ? "Observations, source and method are downloadable here." : dataset.access.method + ". Not reproduced here."],
    ["Comparability", rel.type === "direct" ? "adequate" : "weak", dataset.comparability],
    ["Access and licence", open && dataset.access.auth === "none" ? "strong" : open || dataset.licence.redistribution === "check" ? "adequate" : "weak",
      `${cap(dataset.access.cost)}, access key: ${dataset.access.auth}. ${dataset.licence.summary}`],
  ].map(([name, grade, reason]) => ({ name, grade, reason }));
  const use = { direct: "Primary evidence", proxy: "Supporting evidence", context: "Background only" }[rel.type];
  const cautions = [rel.note, fresh.state === "overdue" ? "The held data is overdue." : "", span !== null && span < .95 ? "Too little history for year-on-year growth." : span !== null && span < 1.25 ? "About a year is held, so there is no trend yet." : ""].filter(Boolean);
  return { use, relationship: rel.type, cautions, factors, freshness: fresh };
}

const cap = text => text[0].toUpperCase() + text.slice(1);

// Held with enough history for growth, then link only, then held but too short to show a trend.
function readiness({ snapshot }) {
  return !snapshot ? 1 : years(snapshot.first_period, snapshot.latest_period) >= .95 ? 0 : 2;
}

export function datasetsFor(driverId, datasets, company, options = {}) {
  const rows = [];
  for (const dataset of datasets) for (const link of dataset.links) {
    if (link.driver !== driverId) continue;
    if (link.industries && (!company.industry || !link.industries.includes(company.industry.id))) continue;
    rows.push({ dataset, link, assessment: assess(dataset, link, company, options) });
  }
  const wait = row => INTERVAL[row.dataset.frequency] + row.dataset.lag_days;
  return rows.sort((a, b) => ORDER[a.assessment.relationship] - ORDER[b.assessment.relationship] ||
    readiness(a.dataset) - readiness(b.dataset) || wait(a) - wait(b) || a.dataset.id.localeCompare(b.dataset.id));
}

// The dataset's explanation for a driver, written for this company's industry where one exists.
export function linkFor(dataset, driverId, company) {
  const fits = link => !link.industries || link.industries.includes(company.industry?.id);
  return dataset.links.find(link => link.driver === driverId && fits(link)) ?? dataset.links.find(link => link.driver === driverId) ??
    dataset.links.find(fits) ?? dataset.links[0];
}

// What each explanation predicts, and whether anything registered could tell them apart.
export function testability(rows) {
  const best = rows[0]?.assessment.relationship;
  if (!best) return "No registered dataset addresses this driver.";
  if (best === "context") return "Only background data is registered. It cannot test this explanation.";
  if (best === "proxy") return "Testable only indirectly. Industry or peer data can make this more or less plausible, not confirm it.";
  return "A direct measure is registered. Check that its scope matches the company’s own KPI.";
}

// How far a source has been verified. The four labels are used everywhere a dataset is shown.
export const TIERS = {
  integrated: ["Verified, data held here", "direct"], external: ["Verified to exist, not held here", "proxy"], lead: ["Unverified, needs checking", "overdue"], idea: ["Idea only, no source found", "context"],
};
export const tierOf = dataset => dataset.uploaded ? "lead" : dataset.snapshot ? "integrated" : dataset.checked ? "external" : "lead";
export const checkedText = dataset => dataset.checked ? `${dataset.checked.how === "opened" ? "The source page was opened" : "The source was found on the publisher’s own site"} on ${dataset.checked.on}. Its data has not been collected or tested.` : "Listed only. Nobody has confirmed the link or tested the data.";
