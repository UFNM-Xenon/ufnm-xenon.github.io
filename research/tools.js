// Runs the assistant's tools against published data. Results are numbered facts. Nothing here calls a model.
import * as engine from "./engine.js";
import * as stats from "./stats.js";
import * as fin from "./fundamentals.js";
import * as gaps from "./discrepancies.js";
import * as peering from "./peers.js";
import { shardOf, staleness, titleCase } from "./company.js";
import { inert, searchCatalogue } from "./catalogue.js";
import { TOOLS, FINISH, validate } from "./tool-specs.js";

const LIMIT = 14000;
const day = value => value ?? "undated";

export function show(value, unit = "") {
  if (value === null || value === undefined) return "not held";
  if (unit === "%") return `${value.toFixed(1)}%`;
  if (unit === "x") return `${value.toFixed(1)}x`;
  if (unit === "days") return `${value.toFixed(0)} days`;
  if (unit === "ratio") return value.toFixed(2);
  const scaled = unit.match(/^([A-Z]{3}) (thousands|millions)(.*)$/), base = scaled ? value * (scaled[2] === "thousands" ? 1e3 : 1e6) : value, name = scaled ? scaled[1] + scaled[3] : unit, money = name.match(/^([A-Z]{3})\b(.*)$/);
  const size = Math.abs(base), text = size >= 1e12 ? (base / 1e12).toFixed(2) + " trillion" : size >= 1e9 ? (base / 1e9).toFixed(2) + " billion" : size >= 1e6 ? (base / 1e6).toFixed(1) + " million" : Number.isInteger(base) ? base.toLocaleString("en-US") : base.toFixed(2);
  return money ? `${money[1]} ${text}${money[2]}` : `${text} ${name}`.trim();
}
const plainUnit = unit => { const m = unit.match(/^([A-Z]{3}) (thousands|millions)/); return m ? [m[1], m[2] === "thousands" ? 1e3 : 1e6] : /^thousand/.test(unit) ? [unit.replace(/^thousand /, ""), 1e3] : [unit, 1]; };

export function createTools({ getJSON, registry, index, loader, ledger, search = (...args) => fetch(...args), tagsFor = () => null, savedPeers = () => ({ added: [], removed: [] }), today = new Date().toISOString().slice(0, 10) }) {
  const line = fact => `${fact.id} | ${fact.label} | ${day(fact.period)} | ${fact.shown ?? fact.text ?? show(fact.value, fact.unit)} | ${fact.kind}`;
  const put = fact => ledger.add({ kind: "reported", unit: "", ...fact, shown: fact.shown ?? (fact.text || show(fact.value, fact.unit)) });
  const filed = (company, cell, label = cell.label, period = cell.period) => put({ label: `${company.ticker} ${label}`, value: cell.value, unit: cell.unit, period, url: cell.url, source: cell.form ?? "SEC filing", kind: ["reported"].includes(cell.basis) ? "reported" : "calculated", method: cell.basis === "ttm" ? "Sum of the last four quarters" : cell.basis === "reported" ? null : "Derived from filed figures" });
  const made = (label, value, unit, period, method, url = null, from = []) => put({ kind: "calculated", label, value, unit, period, method, url, source: "Quartermark calculation", from: from.map(item => item.id) });
  const need = async ticker => {
    const company = await loader.byTicker(ticker);
    if (!company) throw new Error(`No SEC-listed company has the ticker ${inert(ticker, 12)}.`);
    return company;
  };
  const model = company => { if (!company.model) throw new Error(`No SEC statements are held for ${company.ticker}.`); return company.model; };
  const price = async company => {
    const file = await getJSON(`/search/prices/${shardOf(company.cik)}.json`).catch(() => null), moves = file?.companies[company.cik]?.[company.ticker]?.moves ?? [], last = [...moves].sort((a, b) => b.date.localeCompare(a.date))[0];
    return last ? { value: last.price, note: `IEX trade on ${last.date}, not an official close.`, date: last.date, url: file.terms_url } : null;
  };
  const dataNote = company => `Statements held to ${company.model?.columns.quarter[0] ?? "none"}.${staleness(company) ? ` A later ${staleness(company).title} was filed on ${staleness(company).date} and is not in these figures.` : ""}`;

  // Segment, product and geography splits as tagged in the 10-K, with operating income where the company tags it by segment.
  function splits(company) {
    const out = [], notes = [];
    for (const dimension of ["Segment", "Product", "Geography"]) {
      const mix = stats.segmentMix(company.facts, dimension);
      if (!mix || mix.items.length < 2) continue;
      for (const item of mix.items.slice(0, 7)) {
        out.push(put({ label: `${company.ticker} revenue, ${dimension.toLowerCase()} ${inert(item.name, 60)}`, value: item.value, unit: "USD", period: mix.end, url: mix.url, source: "10-K" }));
        if (item.growth !== null) out.push(made(`${company.ticker} revenue growth, ${dimension.toLowerCase()} ${inert(item.name, 60)}`, item.growth, "%", mix.end, "Against the prior fiscal year in the same 10-K", mix.url));
      }
    }
    const profit = (company.facts ?? []).filter(row => row.form === "10-K" && row.members.length === 1 && row.members[0].startsWith("Segment: ") && /:OperatingIncomeLoss$/.test(row.concept) && row.start && Date.parse(row.end) - Date.parse(row.start) > 340 * 864e5), end = profit.map(row => row.end).sort().at(-1);
    const sales = stats.segmentMix(company.facts, "Segment");
    for (const row of profit.filter(item => item.end === end).slice(0, 7)) {
      const name = row.members[0].slice(9), fact = put({ label: `${company.ticker} operating income, segment ${inert(name, 60)}`, value: row.value, unit: "USD", period: end, url: row.url, source: "10-K" }), base = sales?.end === end ? sales.items.find(item => item.name === name) : null;
      out.push(fact);
      if (base) out.push(made(`${company.ticker} operating margin, segment ${inert(name, 60)}`, row.value / base.value * 100, "%", end, "Segment operating income ÷ segment revenue", row.url));
    }
    if (!profit.length) notes.push("Profit by segment is not tagged in a form held here.");
    return { facts: out, notes };
  }

  function changeFacts(company) {
    const change = fin.latestChanges(company.model), facts = [];
    if (!change) return { facts, notes: ["There is no matching quarter a year earlier."] };
    for (const row of change.rows) {
      const now = filed(company, row.now, row.name + ", quarter"), before = filed(company, row.before, row.name + ", quarter");
      facts.push(now, before);
      if (row.growth !== null) facts.push(made(`${company.ticker} ${row.name} change on a year earlier`, row.growth, "%", change.end, "Quarter ÷ same quarter a year earlier − 1", row.now.url, [now, before]));
    }
    for (const row of change.margins) {
      facts.push(made(`${company.ticker} ${row.name}, quarter`, row.now, "%", change.end, `${row.name.split(" ")[0]} profit ÷ revenue`), made(`${company.ticker} ${row.name}, quarter`, row.before, "%", change.before, `${row.name.split(" ")[0]} profit ÷ revenue`));
      facts.push(made(`${company.ticker} ${row.name} change in points on a year earlier`, row.now - row.before, "%", change.end, "Difference in percentage points"));
    }
    return { facts, notes: change.recast ? [fin.RECAST] : [] };
  }

  const datasetLine = (dataset, link, company) => {
    const judged = engine.assess(dataset, link, company, { named: true, today }), metric = dataset.metrics.find(item => item.id === link.metrics[0]);
    return `${dataset.id} | ${dataset.name} (${dataset.provider}) | ${dataset.snapshot ? "data held to " + dataset.snapshot.latest_period : "listed, no data held"} | ${engine.RELATIONSHIP[judged.relationship].label} | metric: ${metric.label} | ${dataset.frequency}, about ${dataset.lag_days} days after period end | shows: ${link.measures} | cannot show: ${link.cannot_conclude}${judged.cautions.length ? " | caution: " + judged.cautions.join(" ") : ""}`;
  };

  const run = {
    async company_overview({ ticker }) {
      const company = await need(ticker), notes = [], facts = [], industry = company.industry;
      const profile = company.peers?.companies.find(item => item.cik === company.cik);
      const head = [`Company: ${titleCase(company.name)} (${company.ticker}, CIK ${company.cik}). SEC industry: ${company.sicName ?? "unknown"}.`,
        industry ? `Industry template: ${industry.name}. Typical model: ${industry.business_model} Revenue = ${industry.revenue_formula}. This is a template, not a description of the company.` : "No industry template matches.",
        industry && `KPIs to look for: ${industry.kpis.map(item => `${item.name} (${item.definition})`).join("; ")}.`,
        profile && `Economic profile (${profile.basis === "10-K" ? "read from the 10-K" : "AI draft, not checked against filings"}): ${profile.tags.map(i => company.peers.tags[i].name).join(", ")}.`,
        "Driver ids: " + [...new Set([...(industry?.primary ?? []), ...(industry?.secondary ?? []), ...company.drivers])].map(id => { const driver = registry.drivers.find(item => item.id === id); return `${id} (${driver.name}: ${driver.financial.mechanism})`; }).join("; ")];
      if (company.model) { facts.push(...changeFacts(company).facts.filter(item => /Revenue|margin|Operating income/i.test(item.label))); const split = splits(company); facts.push(...split.facts); notes.push(...split.notes); const short = fin.costGap(company.model); if (short) { facts.push(made(`${company.ticker} costs in lines not held here, share of revenue`, short.share, "%", short.end, "(Revenue − operating income − cost of revenue − SG&A − R&D − depreciation) ÷ revenue")); notes.push("Much of the cost base is in lines not held here, so statement lines alone cannot explain margins."); } } else notes.push("No SEC statements are held for this company.");
      notes.push(dataNote(company), "Filing text, earnings calls and management commentary are not held.");
      return { head: head.filter(Boolean), facts, notes };
    },

    async statement_lines({ ticker, lines, frequency, periods }) {
      const company = await need(ticker), held = model(company), count = Math.min(12, Math.max(1, periods)), facts = [], missing = [];
      for (const key of lines.slice(0, 6)) {
        const item = held.lines.find(row => row.key === key);
        if (!item) { missing.push(key); continue; }
        const cells = held.columns[frequency].slice(0, count).map((end, i) => { const cell = item.values[frequency][i]; if (!cell) return null; const [concept, accession, basis, unit] = held.tags[cell[1]], filing = held.filings[accession]; return { label: `${item.label}, ${item.statement === "balance_sheet" ? "at period end" : frequency === "annual" ? "fiscal year" : "quarter"}`, value: cell[0], unit, basis, concept, period: end, form: filing?.[0], url: filing ? "https://www.sec.gov" + filing[2] : null }; }).filter(Boolean);
        if (!cells.length) missing.push(key);
        facts.push(...cells.map(cell => filed(company, cell)));
      }
      const short = lines.some(key => ["cost_of_revenue", "gross_profit", "sga"].includes(key)) && fin.costGap(held);
      if (short) facts.push(made(`${company.ticker} costs in lines not held here, fiscal year`, short.value, "USD", short.end, "Revenue − operating income − cost of revenue − SG&A − R&D − depreciation"), made(`${company.ticker} costs in lines not held here, share of revenue`, short.share, "%", short.end, "Same method, ÷ revenue"));
      return { facts, notes: [short ? "A large part of costs is in lines not held here (for example medical costs at an insurer, or fuel and wages at an airline). Do not explain margins by the listed cost lines alone." : "", missing.length ? `Not found: ${missing.join(", ")}. That means not tagged in a form held here, not zero.` : "", dataNote(company)] };
    },

    async assumption_history({ ticker, ratio, proposed }) {
      const company = await need(ticker), result = fin.benchmark(model(company), ratio), { unit, name, formula, note } = result.ratio, facts = [], notes = [`${name} = ${formula}. ${note}`];
      for (const row of [...result.years, result.ttm]) {
        const label = row === result.ttm ? "last four quarters" : "fiscal year";
        if (row.value === null) { if (row.missing.length) notes.push(`${row.end} ${label}: not calculated. Missing ${row.missing.join(", ").replaceAll("_", " ").replaceAll("prior:", "prior-year ")}.`); continue; }
        facts.push(made(`${company.ticker} ${name}, ${label}`, row.value, unit, row.end, formula, row.inputs[0]?.url, row.inputs.map(cell => filed(company, cell, `${cell.label}, ${label}`))));
      }
      if (result.summary) for (const [key, value] of Object.entries({ lowest: result.summary.low, highest: result.summary.high, median: result.summary.median })) facts.push(made(`${company.ticker} ${name}, ${key} of ${result.count} fiscal years`, value, unit, null, `${key} of the fiscal years above`, facts[0]?.url));
      if (Number.isFinite(proposed)) {
        const place = fin.placeAssumption(result, proposed);
        put({ kind: "analyst", label: `Proposed ${name}`, value: proposed, unit, period: null, source: "You", url: null });
        notes.push(place ? `The proposed figure is ${place.inside ? "inside" : place.side + " the"} ${place.inside ? "the " : ""}range of ${result.count} years.${place.enough ? "" : " Fewer than three years is weak support."} History describes the past; it does not set the right forward figure.` : "There is no history to place it in.");
      }
      return { facts, notes };
    },

    async recent_changes({ ticker }) {
      const company = await need(ticker); model(company);
      const { facts, notes } = changeFacts(company), since = company.model.columns.quarter[0], later = company.events.filter(event => event.date > since).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);
      for (const event of later) facts.push(put({ label: `${company.ticker} filed ${inert(event.title, 40)}`, value: null, text: `${inert(event.title, 40)} filed ${event.date}`, period: event.date, url: event.source_url, source: "SEC filing list" }));
      return { facts, notes: [...notes, "The filing list shows form types only. What those filings say has not been read.", dataNote(company)] };
    },

    async operating_metrics({ ticker }) {
      const company = await need(ticker), releases = company.file?.releases.length ? company.file.releases : company.release ? [company.release] : [], rows = gaps.operatingRows(releases, company.model?.columns.annual[0]), facts = [], notes = [];
      if (!releases.length) return { facts, notes: ["No earnings release tables are held for this company."] };
      const newest = rows.filter(row => row.basis === "actual" && row.months === 3).map(row => row.period).sort().at(-1), wanted = rows.filter(row => row.basis === "guidance" || row.months === 3 && (row.period === newest || row.period.slice(0, 4) === String(Number(newest?.slice(0, 4)) - 1))), seen = new Set();
      for (const row of wanted) {
        const key = [row.label, row.period, row.months, row.printed, row.basis].join("|");
        if (seen.has(key) || facts.length >= 70) continue; seen.add(key);
        const factor = { thousands: 1e3, millions: 1e6, billions: 1e9 }[row.scale] ?? 1, numbers = [...row.printed.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map(match => Number(match[0].replace(/,/g, "")) * factor), percent = /%/.test(row.printed);
        facts.push(put({ label: `${company.ticker} ${inert(row.label, 90)}, ${row.basis === "guidance" ? "company guidance" : "as printed"}, ${row.months} months`, value: row.value === null ? null : row.value * factor, values: numbers, unit: percent ? "%" : /\$/.test(row.printed) ? "USD" : "", text: inert(row.printed + (row.scale ? " " + row.scale : ""), 60), period: row.period, url: row.url, source: "Earnings release" }));
      }
      for (const group of gaps.compare([...gaps.countFigures(rows), ...(company.file?.quoted ?? [])]).slice(0, 4)) for (const pair of group.pairs.slice(0, 2)) {
        const cite = side => put({ label: `${company.ticker} ${group.name.toLowerCase()}, ${side.basis === "guidance" ? "guidance" : "reported"}, ${side.measure}`, value: side.value, unit: "", period: side.period, url: side.url, source: side.source });
        facts.push(cite(pair.a), cite(pair.b)); notes.push(`Two figures for ${group.name.toLowerCase()} differ. ${pair.reasons.map(gaps.reasonText).join(" ")}`);
      }
      if (!facts.length) notes.push("The release has no operating table that could be read.");
      return { facts, notes: [...notes, `Copied from the earnings release filed ${releases[0].filed}.`, "Commentary and calls have not been read, so only tables can be compared."] };
    },

    async enterprise_value({ ticker }) {
      const company = await need(ticker), quote = await price(company), result = fin.valuation(model(company), quote), facts = [], notes = [];
      for (const row of result.rows) {
        if (row.value === null) { notes.push(`${row.name}: ${row.note}`); continue; }
        facts.push(put({ kind: ["calculated", "none"].includes(row.state) ? "calculated" : "reported", label: `${company.ticker} ${row.name}${row.state === "partial" ? ", at least" : ""}`, value: row.value, unit: row.id === "shares" ? "shares" : "USD", period: row.id === "price" ? quote.date : result.end, url: row.url ?? null, source: row.id === "price" ? "IEX" : "SEC filing", method: row.note }));
      }
      if (result.ev === null) notes.push(`Enterprise value was not calculated: ${result.blocked.join("; ")}. Missing figures are never treated as zero.`);
      else {
        facts.push(made(`${company.ticker} Enterprise value`, result.ev, "USD", result.end, "Market value + debt + preferred + noncontrolling interests − cash − short-term investments"));
        for (const [name, value, unit] of result.multiples) if (value !== null) facts.push(made(`${company.ticker} ${name}, last four quarters`, value, unit, result.end, name));
      }
      if (quote) notes.push(quote.note);
      return { facts, notes: [...notes, "Shares exclude options and other dilution.", dataNote(company)] };
    },

    async implied_growth({ ticker, basis, multiple, margin, years, required_return: required }) {
      const company = await need(ticker), value = fin.valuation(model(company), await price(company));
      if (value.ev === null) return { facts: [], notes: [`Enterprise value was not calculated: ${value.blocked.join("; ")}. So implied growth cannot be worked out.`] };
      const result = fin.impliedGrowth(company.model, value.ev, { basis, multiple, margin, years, required });
      if (!result) return { facts: [], notes: ["Those inputs do not give a result. Check that the multiple and margin are positive, and that revenue is held."] };
      const setup = `${show(multiple, "x")} ${basis === "revenue" ? "revenue" : `EBITDA at a ${show(margin, "%")} margin`}, ${years} years, ${show(required, "%")} required return`, past = fin.benchmark(company.model, "revenue_growth");
      for (const [label, number, unit] of [["Exit multiple assumed", multiple, "x"], ...(basis === "ebitda" ? [["EBITDA margin assumed", margin, "%"]] : []), ["Required return assumed", required, "%"], ["Years assumed", years, ""]]) put({ kind: "analyst", label, value: number, unit, period: null, source: "Assumption", url: null });
      const facts = [filed(company, result.revenue, "Revenue, last four quarters"), made(`${company.ticker} Enterprise value`, value.ev, "USD", value.end, "Market value + debt + preferred + noncontrolling interests − cash − short-term investments"),
        made(`${company.ticker} revenue growth a year needed (${setup})`, result.growth, "%", null, "Enterprise value grown at the required return ÷ (multiple × margin), against current revenue. Ignores cash paid out on the way, which would lower the growth needed."), made(`${company.ticker} revenue needed in ${years} years (${setup})`, result.future, "USD", null, "Same method"),
        ...result.tests.map(([name, growth]) => made(`${company.ticker} revenue growth needed: ${name.toLowerCase()}`, growth, "%", null, "Same method, one input moved"))];
      if (past.summary) facts.push(made(`${company.ticker} Revenue growth, median of ${past.count} fiscal years`, past.summary.median, "%", null, past.ratio.formula));
      return { facts, notes: ["This is arithmetic on assumptions, not a forecast or a price target.", ...(result.unchanged ? ["These assumptions keep today's ratio of enterprise value to revenue, so the growth needed just equals the required return. It says nothing about this company. Say so, or run it again with a lower exit multiple."] : [])] };
    },

    async ownership({ ticker }) {
      const company = await need(ticker), shard = await getJSON(`/search/ownership/${shardOf(company.cik)}.json`).catch(() => null), held = shard?.companies[company.cik], insiders = company.file?.insiders ?? held?.insiders, facts = [], notes = [];
      const CODE = { P: "open-market purchase", S: "open-market sale", A: "award", M: "option exercise", F: "shares withheld for tax", G: "gift", D: "return to company", C: "conversion" };
      if (insiders) {
        for (const [side, name] of [["buys", "purchases"], ["sells", "sales"]]) facts.push(made(`${company.ticker} insider open-market ${name} since ${insiders.since}, value`, insiders[side].value, "USD", insiders.through ?? insiders.checked_at?.slice(0, 10), "Sum of Form 4 codes P or S"), made(`${company.ticker} insider open-market ${name} since ${insiders.since}, trades`, insiders[side].trades, "", insiders.through ?? insiders.checked_at?.slice(0, 10), "Count of Form 4 lines"));
        for (const row of insiders.rows.slice(0, 14)) facts.push(put({ label: `${company.ticker} ${CODE[row.code] ?? "Form 4 code " + row.code} by ${inert(titleCase(row.owner), 60)} (${inert(row.role, 50)})${row.plan ? ", pre-set 10b5-1 plan" : ""}, filed ${row.filed}`, value: row.shares, values: [row.price, row.price * row.shares], unit: "", text: `${row.shares.toLocaleString("en-US")} shares${row.price ? ` at USD ${row.price.toFixed(2)}` : ""}`, period: row.date, url: row.url, source: "Form 4" }));
        const through = insiders.checked_at?.slice(0, 10) ?? insiders.through, later = (company.file?.insider_filings ?? []).filter(item => item.form.startsWith("4") && item.filed > through);
        notes.push(`Transactions read for filings to ${through}.`, later.length ? `${later.length} later Form 4 filings to ${later.map(item => item.filed).sort().at(-1)} have not been read, so totals are incomplete.` : "", "Sales can reflect tax, diversification or a pre-set plan. A sale alone is not a negative signal.");
      } else notes.push("No insider transactions are held.");
      const fund = held?.institutions?.[company.ticker];
      if (fund) {
        facts.push(put({ label: `${company.ticker} 13F filers holding`, value: fund.holders, values: [fund.prior_holders], unit: "", period: fund.period, url: null, source: "Form 13F" }));
        if (fund.prior_shares > 0) facts.push(made(`${company.ticker} change in shares held by 13F filers`, (fund.shares / fund.prior_shares - 1) * 100, "%", fund.period, "Against the prior quarter's filings"));
        for (const row of fund.top.slice(0, 6)) facts.push(put({ label: `${company.ticker} held by ${inert(row.manager, 60)}`, value: row.shares, values: [row.prior_shares, row.value], unit: "", text: `${row.shares.toLocaleString("en-US")} shares, ${row.prior_shares?.toLocaleString("en-US") ?? "none"} a quarter earlier`, period: fund.period, url: row.url, source: "Form 13F" }));
        notes.push("13F filings are made up to 45 days after quarter end and leave out short positions.");
      } else notes.push("No 13F holdings are held.");
      return { facts, notes };
    },

    async comparable_companies({ ticker }) {
      const company = await need(ticker), payload = company.peers, held = payload?.companies.find(item => item.cik === company.cik), saved = savedPeers(company.cik), edited = tagsFor(company.cik), order = payload && new Map(payload.tags.map((item, i) => [item.id, i]));
      const me = held || edited ? { ...(held ?? { cik: company.cik, ticker: company.ticker }), tags: edited ? edited.map(id => order.get(id)).filter(i => i !== undefined) : held.tags } : null;
      if (!me) return { facts: [], notes: [`No economic profile is held for ${company.ticker}, so nothing can be suggested. Only ${payload?.companies.length ?? 0} companies have one. You may propose companies yourself, then check them with compare_companies.`] };
      const result = peering.suggest(me, { ...payload, companies: [...payload.companies.filter(item => item.cik !== me.cik), me] }), facts = [], head = [];
      for (const row of result.peers.filter(item => !saved.removed.includes(item.company.cik))) {
        const why = peering.explainPeer(row), item = row.company;
        head.push(`${item.ticker} ${titleCase(item.name)}: ${why.strength.toLowerCase()}. Shared: ${why.shared.join("; ")}. Differs: ${[...why.different, ...why.apart.map(text => text.toLowerCase())].join(", ") || "nothing noted"}. ${why.size}`);
        for (const [key, name] of [["growth", "Revenue growth"], ["ebitda_margin", "EBITDA margin"]]) if (item[key] !== null && item[key] !== undefined) facts.push(made(`${item.ticker} ${name}, last four quarters`, item[key], "%", item.end, "From published SEC statements"));
      }
      return { head, facts, notes: [held?.basis === "10-K" || edited ? "" : "The subject's profile is an AI draft that has not been checked against filings.", saved.added.length ? `The person added: ${saved.added.map(cik => index.find(row => row[2] === cik)?.[0]).filter(Boolean).join(", ")}.` : "", result.customers.length ? `In customer industries, not peers: ${result.customers.map(row => row.company.ticker).join(", ")}.` : "", `Only ${payload.companies.length} companies have a profile, so better peers may be missing. A profile match is not an objective finding.`] };
    },

    async compare_companies({ tickers }) {
      const facts = [], notes = [];
      for (const ticker of [...new Set(tickers.map(item => String(item).toUpperCase()))].slice(0, 6)) {
        const company = await loader.byTicker(ticker);
        if (!company?.model) { notes.push(`${inert(ticker, 12)}: ${company ? "no statements held" : "not an SEC-listed ticker"}. Do not use it.`); continue; }
        for (const id of ["revenue_growth", "gross_margin", "operating_margin", "ebitda_margin", "capex_revenue", "roic"]) { const result = fin.benchmark(company.model, id); if (result.ttm.value !== null) facts.push(made(`${company.ticker} ${result.ratio.name}, last four quarters`, result.ttm.value, "%", result.ttm.end, result.ratio.formula, result.ttm.inputs[0]?.url)); }
        const value = fin.valuation(company.model, await price(company));
        if (value.ev === null) notes.push(`${company.ticker}: no enterprise value (${value.blocked.join("; ").toLowerCase()}).`);
        else for (const [name, number, unit] of value.multiples.slice(0, 2)) if (number !== null) facts.push(made(`${company.ticker} ${name}, last four quarters`, number, unit, value.end, name));
      }
      return { facts, notes: [...notes, "Quarter ends differ between companies. EBITDA is operating income plus depreciation, not adjusted figures."] };
    },

    async find_datasets({ ticker, drivers }) {
      const company = await need(ticker), ids = new Set(), head = [], unmatched = [];
      for (const word of drivers.slice(0, 6)) {
        const direct = registry.drivers.find(item => item.id === word), hits = direct ? [direct.id] : engine.matchDrivers(word, registry.drivers).map(hit => hit.driver);
        if (!hits.length) unmatched.push(inert(word, 60)); hits.forEach(id => ids.add(id));
      }
      const seen = new Set();
      for (const id of [...ids].slice(0, 8)) {
        const driver = registry.drivers.find(item => item.id === id), rows = engine.datasetsFor(id, registry.datasets, company, { named: true, today });
        head.push(`Driver ${id}: ${driver.name}. Confounders: ${driver.confounders.join("; ")}. Better evidence: ${driver.better_evidence}.`);
        if (!rows.length) head.push("  No registered dataset measures this driver for this industry.");
        for (const row of rows.slice(0, 5)) { head.push(`  ${seen.has(row.dataset.id) ? row.dataset.id + " (as above)" : datasetLine(row.dataset, row.link, company)}`); seen.add(row.dataset.id); }
      }
      return { head, facts: [], notes: [unmatched.length ? `No registered driver matches: ${unmatched.join(", ")}. Try search_public_catalogue.` : "", "Industry growth does not establish this company's orders, revenue or margins."] };
    },

    async read_dataset({ dataset: id, metric: wanted, ticker }) {
      const dataset = registry.datasets.find(item => item.id === id), company = await need(ticker);
      if (!dataset) throw new Error(`${inert(id, 60)} is not a registered dataset.`);
      if (!dataset.snapshot) return { facts: [], notes: [`${dataset.name} is listed but no data is held. The source is ${dataset.source_url}.`] };
      const metric = dataset.metrics.find(item => item.id === wanted) ?? dataset.metrics.find(item => item.id === engine.linkFor(dataset, null, company).metrics[0]), snapshot = await getJSON(`data/${dataset.id}.json`), options = snapshot.series.filter(item => item.metric === metric.id);
      const own = options.find(item => item.entity?.id === company.cik), series = own ?? options.find(item => !item.entity), facts = [], notes = [];
      const add = item => { const name = item.entity ? `${titleCase(item.entity.name)}: ${metric.label}` : metric.label, rows = stats.withChanges(item.observations, metric.unit, dataset.frequency), [unit, factor] = plainUnit(metric.unit);
        for (const row of rows.slice(item === series ? -6 : -1)) { const url = row.meta?.url ?? dataset.source_url; facts.push(put({ label: `${dataset.name}, ${name}`, value: row.value * factor, unit, period: row.period, url, source: dataset.provider })); if (row.yoy !== null) facts.push(made(`${dataset.name}, ${name}, change on a year earlier${stats.isRate(metric.unit) ? " in points" : ""}`, row.yoy, "%", row.period, "Against the same period a year earlier", url)); } return rows; };
      if (series) {
        add(series);
        const line = stats.companySeries(company.model, "revenue"), quarters = stats.withChanges(stats.toFiscalQuarters(series.observations, dataset.frequency, metric.aggregation, line.map(row => row[0])), metric.unit, "quarterly"), revenue = stats.withChanges(line, "USD", "quarterly"), match = stats.agreement(quarters, revenue);
        if (match.moves) { facts.push(made(`Quarters in which ${dataset.id} growth and ${company.ticker} revenue growth moved the same way, of ${match.moves}`, match.same, "", null, "Direction of change in year-on-year growth", dataset.source_url)); ledger.add({ kind: "calculated", label: `Quarters compared between ${dataset.id} and ${company.ticker} revenue`, value: match.moves, unit: "", period: null, url: dataset.source_url, source: "Quartermark calculation" }); notes.push(match.moves < 12 ? `Only ${match.moves} quarters can be compared, too few to establish a relationship.` : "Moving together does not show cause."); }
      } else options.slice(0, 8).forEach(add);
      if (!own && options.some(item => item.entity)) notes.push("These are other companies, not this one.");
      const link = engine.linkFor(dataset, null, company);
      return { facts, notes: [...notes, `Freshness: ${engine.freshness(dataset, today).label}. Retrieved ${dataset.snapshot.retrieved_at.slice(0, 10)}.`, `Comparability: ${dataset.comparability}`, `Limits: ${dataset.limitations.join(" ")}`, `Cannot show: ${link.cannot_conclude}`] };
    },

    async search_public_catalogue({ words }) {
      const head = (await searchCatalogue(words, search)).map(item => { const source = ledger.addSource({ ...item, checked: today }); return `${source.id} | ${source.name} | ${source.provider} (${source.domain}) | data updated ${source.updated || "unknown"} | columns: ${source.columns.join(", ") || "not given"} | ${source.description}`; });
      return { head, facts: [], notes: [head.length ? "These entries exist in the catalogue today. Nobody has checked that they suit this company. Many are local or out of date, so leave out any that do not fit." : "Nothing relevant was found. This catalogue covers US federal, state and city portals that use one platform, not every public source."] };
    },

    async calculate({ operation, a, b, years, label }) {
      const [x, y] = [ledger.get(a), ledger.get(b)];
      if (!x || !y) throw new Error("Both inputs must be fact ids already returned.");
      if (!Number.isFinite(x.value) || !Number.isFinite(y.value)) throw new Error("One of those facts has no single number.");
      const same = (x.unit || "") === (y.unit || ""), v = x.value, w = y.value;
      if (["growth_percent", "difference", "percent_of", "add", "cagr"].includes(operation) && !same) throw new Error(`Those facts are in different units: ${x.unit || "count"} and ${y.unit || "count"}.`);
      if (["growth_percent", "cagr"].includes(operation) && !(w > 0)) throw new Error("Growth from zero or a negative figure has no meaning.");
      if (operation === "cagr" && !(years > 0 && v > 0)) throw new Error("cagr needs a positive end value and a number of years.");
      if (["percent_of", "divide"].includes(operation) && w === 0) throw new Error("Cannot divide by zero.");
      const [value, unit, method] = { growth_percent: [(v / w - 1) * 100, "%", `${a} ÷ ${b} − 1`], difference: [v - w, x.unit, `${a} − ${b}`], percent_of: [v / w * 100, "%", `${a} ÷ ${b}`], divide: [v / w, same ? "x" : "ratio", `${a} ÷ ${b}`], add: [v + w, x.unit, `${a} + ${b}`], multiply: [v * w, "", `${a} × ${b}`], cagr: [((v / w) ** (1 / years) - 1) * 100, "%", `(${a} ÷ ${b}) ^ (1 ÷ ${years}) − 1`] }[operation];
      const kind = x.kind === "analyst" || y.kind === "analyst" ? "analyst" : "calculated", period = x.period === y.period ? x.period : [y.period, x.period].filter(Boolean).join(" to ") || null;
      return { facts: [put({ kind, label: `${inert(label, 120)} (${x.label}; ${y.label})`, value, unit, period, method, url: x.url ?? y.url, source: "Quartermark calculation", from: [a, b] })], notes: [] };
    },
  };

  // Always resolves. A failure is told to the model in words, so it can say what is missing.
  async function call(name, input) {
    const spec = TOOLS.find(item => item.name === name);
    if (!spec || FINISH.has(name) || !run[name]) return { text: "error: there is no such tool.", failed: true, facts: 0 };
    const problem = validate(spec.input_schema, input);
    if (problem) return { text: `error: ${inert(problem, 300)}.`, failed: true, facts: 0 };
    try {
      const { head = [], facts = [], notes = [] } = await run[name](input), unique = [...new Map(facts.map(item => [item.id, item])).values()];
      let body = [...head, unique.length ? "id | fact | period | value | kind" : "", ...unique.map(line), ...notes.filter(Boolean).map(note => "Note: " + note)].filter(Boolean).map(row => row.replace(/[<>]/g, " ")).join("\n");
      if (body.length > LIMIT) body = body.slice(0, LIMIT).replace(/\n[^\n]*$/, "") + "\nNote: shortened. Ask for fewer items to see the rest.";
      return { text: body || "Nothing was found.", failed: false, facts: unique.length };
    } catch (error) { return { text: `error: ${inert(error.message, 300)}`, failed: true, facts: 0 }; }
  }
  return { call, names: Object.keys(run) };
}
