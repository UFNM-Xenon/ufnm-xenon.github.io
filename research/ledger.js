// Every figure the assistant may use is a numbered fact returned by a tool. Its text is checked here against the facts it cites,
// so a figure that was not retrieved or calculated is caught without trusting the model.

import { tierOf } from "./engine.js";

const SCALE = { trillion: 1e12, tn: 1e12, billion: 1e9, bn: 1e9, b: 1e9, million: 1e6, mn: 1e6, m: 1e6, thousand: 1e3, k: 1e3 };
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
// Things that contain digits but are not figures: dates, form names, periods, fact numbers.
const NAMES = [/\b[FUC]\d+\b/g, /\b(?:19|20)\d\d-\d\d(?:-\d\d)?\b/g, new RegExp(`\\b\\d{1,2}\\s+${MONTH}\\.?(?:\\s+(?:19|20)\\d\\d)?\\b`, "gi"), new RegExp(`\\b${MONTH}\\.?\\s+\\d{1,2}(?:,?\\s+(?:19|20)\\d\\d)?\\b`, "gi"),
  /\b(?:10-[KQ](?:\/A)?|8-K|20-F|6-K|13[FDG](?:\/A)?|10b5-1|forms?\s+\d+[A-Z]?|S&P\s*\d+|Russell\s*\d+)\b/gi, /\b(?:Q[1-4]|[1-4]Q|H[12]|FY)\s?'?(?:\d{4}|\d{2})?\b/gi, /\b(?:19|20)\d\d(?:\s*[-–\/]\s*(?:(?:19|20)\d\d|\d\d))?\b(?!\s*(?:%|million|billion|bn|m\b|x\b))/g, /\b(?:COVID-19|EBITDA|ASC\s*\d+|IFRS\s*\d+)\b/gi];
const TOKEN = /(?<![\w.])([-−+]?)\s?(US\$|USD|\$|€|£|EUR|GBP)?\s?([-−+]?)(\d[\d,]*(?:\.\d+)?)\s?(trillion|billion|million|thousand|tn|bn|mn|[bmk](?![a-z]))?\s?(%|per\s?cent(?!age)|percentage points?|points?\b|pts?\b|bps|basis points|x\b|times\b)?/gi;
const COUNTED = /^\s*(?:-?\s*)?(?:consecutive |fiscal |full |more |other |of the |of )?(?:years?|quarters?|months?|weeks?|days?|companies|peers?|datasets?|sources?|drivers?|assumptions?|explanations?|segments?|filings?|reasons?|tests?|periods?|scenarios?)\b/i;

// "Sixty dollars" is a figure too.
const SMALL = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" "), TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const SPELLED = new RegExp(`\\b(?:(${TENS.join("|")})(?:[- ](${SMALL.slice(0, 9).join("|")}))?|(${SMALL.join("|")}))(?=[- ]+(?:hundred |thousand )?(?:per\\s?cent|percentage|points?|dollars?|basis|billion|million|trillion|times)\\b)`, "gi");
const spelled = (_, tens, unit, small) => String(tens ? (TENS.indexOf(tens.toLowerCase()) + 2) * 10 + (unit ? SMALL.indexOf(unit.toLowerCase()) + 1 : 0) : SMALL.indexOf(small.toLowerCase()) + 1);

export function figuresIn(text) {
  let rest = String(text).replace(SPELLED, spelled);
  for (const pattern of NAMES) rest = rest.replace(pattern, match => " ".repeat(match.length));
  return [...rest.matchAll(TOKEN)].flatMap(match => {
    const [whole, sign, currency, inner, digits, scale, tail] = match, unit = (tail ?? "").toLowerCase(), size = SCALE[(scale ?? "").toLowerCase()] ?? 1, value = Number(digits.replace(/,/g, "")), decimals = (digits.split(".")[1] ?? "").length;
    const after = rest.slice(match.index + whole.length);
    if (!currency && !scale && !unit && !decimals && value <= 12 && COUNTED.test(after)) return [];
    const kind = /bps|basis/.test(unit) ? "bps" : /%|per|point|pt/.test(unit) ? "%" : /x|times/.test(unit) ? "x" : currency ? "money" : "";
    return [{ text: whole.trim(), value: (kind === "bps" ? value / 100 : value * size), slack: (kind === "bps" ? .5 / 100 : .5 * 10 ** -decimals * size) * 1.02, kind: kind === "bps" ? "%" : kind, negative: Boolean(sign.match(/[-−]/) || inner.match(/[-−]/)) }];
  });
}

const unitKind = unit => /^(%|percent|pts)/.test(unit) ? "%" : unit === "x" ? "x" : /^(USD|EUR|GBP|TWD)/.test(unit) ? "money" : "";
function matches(figure, fact) {
  if (figure.negative && fact.value >= 0 && !(fact.values ?? []).some(value => value < 0)) return false;
  const kind = unitKind(fact.unit ?? "");
  if (figure.kind && kind && figure.kind !== kind) return false;
  return [fact.value, ...(fact.values ?? [])].some(value => Number.isFinite(value) && Math.abs(Math.abs(value) - figure.value) <= figure.slack);
}

export class Ledger {
  constructor() { this.facts = []; this.sources = []; this.keys = new Map(); }

  // kind: reported (as filed or published), calculated (arithmetic here), analyst (the person's own number).
  add(fact) {
    const key = [fact.label, fact.period, fact.value, fact.text, fact.url].join("|");
    if (this.keys.has(key)) return this.keys.get(key);
    const saved = { id: (fact.kind === "analyst" ? "U" : "F") + (this.facts.filter(item => (item.kind === "analyst") === (fact.kind === "analyst")).length + 1), ...fact };
    this.facts.push(saved); this.keys.set(key, saved);
    return saved;
  }
  get(id) { return this.facts.find(item => item.id === id) ?? null; }
  addSource(source) {
    const held = this.sources.find(item => item.url === source.url);
    if (held) return held;
    const saved = { id: "C" + (this.sources.length + 1), ...source };
    this.sources.push(saved);
    return saved;
  }
  source(id) { return this.sources.find(item => item.id === id) ?? null; }

  // Numbers in the person's own question can be repeated back, labelled as theirs.
  addQuestion(text) {
    for (const figure of figuresIn(text)) this.add({ kind: "analyst", label: "Figure in your question", value: figure.value * (figure.negative ? -1 : 1), unit: figure.kind === "money" ? "USD" : figure.kind, text: figure.text, period: null, url: null, source: "You" });
  }

  // Figures in the text that no cited fact supports.
  untraced(text, cites) {
    const cited = [...cites.map(id => this.get(id)).filter(Boolean), ...this.facts.filter(item => item.kind === "analyst")];
    return figuresIn(text).filter(figure => !cited.some(fact => matches(figure, fact))).map(figure => figure.text);
  }
}

const KINDS = ["reported", "calculated", "estimate", "interpretation", "assumption", "unverified"];
const clean = (value, limit) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "";
const list = (value, limit) => Array.isArray(value) ? value.slice(0, limit) : [];

// One statement: known citations only, and a label the facts support rather than the one the model chose.
function claim(raw, ledger, problems, where) {
  const text = clean(raw?.text, 700), asked = list(raw?.cites, 12).map(String), cites = [...new Set(asked.filter(id => ledger.get(id)))], unknown = asked.filter(id => !ledger.get(id));
  if (!text) return null;
  let kind = KINDS.includes(raw?.kind) ? raw.kind : "interpretation";
  const untraced = ledger.untraced(text, cites), facts = cites.map(id => ledger.get(id));
  if (unknown.length) problems.push(`${where}: ${unknown.join(", ")} is not a fact returned by a tool.`);
  if (untraced.length) problems.push(`${where}: ${untraced.map(item => `"${item}"`).join(", ")} does not match any fact it cites.`);
  if (["reported", "calculated"].includes(kind)) {
    if (!cites.length) { problems.push(`${where}: a ${kind} statement needs a citation.`); kind = "unverified"; }
    else if (facts.some(item => item.kind === "analyst")) kind = "assumption";
    else kind = facts.some(item => item.kind === "calculated") ? "calculated" : "reported";
  }
  return { text, kind, cites, untraced, stance: ["supports", "contradicts"].includes(raw?.stance) ? raw.stance : "neutral" };
}
const prose = (value, ledger, problems, where, limit = 500) => {
  const text = clean(value, limit), untraced = text ? ledger.untraced(text, ledger.facts.map(item => item.id)) : [];
  if (untraced.length) problems.push(`${where}: ${untraced.map(item => `"${item}"`).join(", ")} was not returned by any tool.`);
  return untraced.length ? { text: "", dropped: text } : { text };
};

// Turns a finishing call into something safe to show, plus the problems worth sending back once.
export function checkResult(name, input, ledger, registry) {
  const problems = [], dropped = [], keep = (value, where, limit) => { const item = prose(value, ledger, problems, where, limit); if (item.dropped) dropped.push(item.dropped); return item.text; };
  const claims = (rows, where, limit = 14) => list(rows, limit).map((row, i) => claim(row, ledger, problems, `${where} ${i + 1}`)).filter(Boolean).filter(row => { if (row.untraced.length) dropped.push(row.text); return !row.untraced.length; });
  const lines = (rows, where, limit = 8) => list(rows, limit).map((row, i) => keep(row, `${where} ${i + 1}`, 400)).filter(Boolean);
  if (name === "answer") {
    const result = { type: "answer", summary: keep(input?.summary, "summary", 900), claims: claims(input?.claims, "claim"), missing: lines(input?.missing, "missing"), next: lines(input?.next, "next") };
    if (!result.claims.length && !result.summary) problems.push("The answer was empty.");
    return { result, problems, dropped };
  }
  if (name === "challenge") {
    const objections = list(input?.objections, 7).map((row, i) => {
      const where = `objection ${i + 1}`;
      return { assumption: keep(row?.assumption, where + " assumption", 300), objection: keep(row?.objection, where, 700), basis: row?.basis === "factual_inconsistency" ? "factual_inconsistency" : "interpretation", impact: ["high", "medium", "low"].includes(row?.impact) ? row.impact : "medium",
        evidence: claims(row?.evidence, where + " evidence", 5), would_invalidate: keep(row?.would_invalidate, where + " would_invalidate", 400) };
    }).filter(row => row.objection);
    // An inconsistency is only factual when a filed or calculated figure is cited for it.
    for (const row of objections) if (row.basis === "factual_inconsistency" && !row.evidence.some(item => ["reported", "calculated"].includes(item.kind))) row.basis = "interpretation";
    const result = { type: "challenge", summary: keep(input?.summary, "summary", 700), objections, missing: lines(input?.missing, "missing") };
    if (!objections.length) problems.push("No objection was given.");
    return { result, problems, dropped };
  }
  const known = new Map(registry.datasets.map(item => [item.id, item])), drivers = new Set(registry.drivers.map(item => item.id));
  const assumptions = list(input?.assumptions, 6).map((row, i) => {
    const where = `assumption ${i + 1}`, sources = [], leads = [];
    for (const item of list(row?.sources, 6)) {
      const ref = String(item?.ref ?? ""), dataset = known.get(ref), found = ledger.source(ref);
      if (!dataset && !found) { problems.push(`${where}: source "${ref}" was not returned by a tool. Put it under leads instead.`); continue; }
      sources.push({ ref, tier: dataset ? tierOf(dataset) : "external", dataset: dataset ?? null, found: found ?? null, why: keep(item?.why, where + " why", 400), adds: keep(item?.adds_beyond_company, where + " adds_beyond_company", 300), timing: keep(item?.timing, where + " timing", 300), method: keep(item?.method, where + " method", 400), cannot: keep(item?.cannot_show, where + " cannot_show", 300) });
    }
    for (const item of list(row?.leads, 4)) {
      const label = clean(item?.name, 140);
      let url = null;
      try { const parsed = new URL(item.url); if (parsed.protocol === "https:" && !parsed.username && parsed.hostname.includes(".")) url = parsed.href; } catch { /* no usable address */ }
      if (label) leads.push({ name: label, provider: clean(item?.provider, 90), url, tier: url ? "lead" : "idea", why: keep(item?.why, where + " lead", 300), cannot: keep(item?.cannot_show, where + " lead cannot_show", 300) });
    }
    return { claim: keep(row?.claim, where, 300), driver: drivers.has(row?.driver) ? row.driver : null, matters: keep(row?.why_it_matters, where + " why_it_matters", 400), supports: keep(row?.supports_if, where + " supports_if", 300), contradicts: keep(row?.contradicts_if, where + " contradicts_if", 300), sources, leads, gap: keep(row?.gap, where + " gap", 300) };
  }).filter(row => row.claim);
  if (!assumptions.length) problems.push("No testable assumption was given.");
  return { result: { type: "evidence_plan", summary: keep(input?.summary, "summary", 700), assumptions }, problems, dropped };
}
