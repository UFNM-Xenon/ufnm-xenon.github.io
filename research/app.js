import * as engine from "./engine.js";
import * as stats from "./stats.js";
import { lineChart } from "./chart.js";
import { toCSV, toMarkdown, workbook, evidenceRows, matrixRows, STANCE } from "./exporter.js";
import { Store, newId } from "./store.js";
import { createPanels, TABS } from "./panels.js";
import { createLoader, staleness, titleCase } from "./company.js";
import { createAssistant, MODE_NAMES } from "./assistant.js";
import * as fin from "./fundamentals.js";

const main = document.querySelector("#main");
const UPLOADS = "quartermark.uploads.v1";
let storage;
try { storage = window.localStorage; storage.getItem("x"); } catch { const map = new Map(); storage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) }; }
const store = new Store(storage);
let registry, index, panels, loader, assistant, generation = 0;

// ---------- helpers ----------
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else if (key === "value") el.value = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat(3).filter(child => child !== null && child !== undefined && child !== false && child !== ""));
  return el;
}
const cache = new Map();
function getJSON(path) {
  if (!cache.has(path)) cache.set(path, fetch(path).then(response => {
    if (!response.ok) throw new Error(path + " returned " + response.status);
    return response.json();
  }).catch(error => { cache.delete(path); throw error; }));
  return cache.get(path);
}
const dates = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const date = value => dates.format(new Date(value.length === 10 ? value + "T00:00:00Z" : value));
const plain = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }), short = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
// Display values are scaled up, so the label drops "thousand" and "millions". Downloads keep the source unit.
const unitName = unit => unit.replace(/^USD (thousands|millions)/, "USD").replace(/^thousand /, "");
function amount(value, unit, axis = false) {
  if (unit === "%") return plain.format(value) + "%";
  if (unit === "ratio") return plain.format(value);
  const scale = /^USD thousands/.test(unit) ? 1e3 : /^USD millions/.test(unit) ? 1e6 : /^thousand/.test(unit) ? 1e3 : 1;
  const number = value * scale, text = Math.abs(number) >= 1e4 ? short.format(number) : plain.format(number);
  if (axis) return text;
  const name = unitName(unit);
  return /^(USD|TWD)\b/.test(name) ? `${name.slice(0, 3)} ${text}${name.slice(3).replace(/^,/, ",")}` : `${text} ${name}`;
}
const signed = (value, unit) => value === null ? "n/a" : `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(stats.isRate(unit) && unit !== "%" ? 2 : 1)}${unit === "ratio" || unit === "months" ? "" : unit === "%" ? " pts" : "%"}`;
const outside = (text, url) => url ? h("a", { href: url, target: "_blank", rel: "noopener" }, text) : text;
const tag = (text, kind = "") => h("span", { class: "tag " + kind }, text);
const driverOf = id => registry.drivers.find(item => item.id === id);
const industryOf = id => registry.industries.find(item => item.id === id) ?? null;
const url = params => "/research/?" + new URLSearchParams(Object.entries(params).filter(([, value]) => value));
function table(caption, head, rows, numeric = []) {
  const cls = i => numeric.includes(i) ? "num" : undefined;
  return h("div", { class: "scroll", tabindex: 0, role: "region", "aria-label": caption }, h("table", null, h("caption", null, caption),
    h("thead", null, h("tr", null, head.map((cell, i) => h("th", { scope: "col", class: cls(i) }, cell)))),
    h("tbody", null, rows.map(row => h("tr", null, row.map((cell, i) => h(i ? "td" : "th", { class: cls(i), scope: i ? undefined : "row" }, cell)))))));
}
function toast(...content) {
  const el = document.querySelector("#toast");
  el.replaceChildren(...content);
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.replaceChildren(), 6000);
}
function download(name, content, type) {
  const link = h("a", { href: URL.createObjectURL(new Blob([content], { type })), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "research";
// `run` starts the assistant at once. It lives in history state, so opening or sharing a link never spends anything.
function go(params, run = false) { history.pushState(run ? { run } : null, "", url(params)); route(); }

function uploads() {
  try { return JSON.parse(storage.getItem(UPLOADS) ?? "[]"); } catch { return []; }
}
const allDatasets = () => [...registry.datasets, ...uploads().map(item => item.dataset)];
async function snapshotOf(dataset) {
  if (dataset.uploaded) return uploads().find(item => item.dataset.id === dataset.id).snapshot;
  return getJSON("data/" + dataset.id + ".json");
}

// ---------- company ----------
const loadCompany = params => loader.load(params);
const context = company => ({ cik: company.cik, ticker: company.ticker, name: company.listed ? "" : company.name, industry: company.chosen || !company.listed ? company.industry?.id : "" });

function companyPicker(onpick, initial = "", id = "company") {
  const list = h("ul", { class: "options", role: "listbox", id: id + "-options", hidden: true });
  const input = h("input", { id, type: "search", autocomplete: "off", spellcheck: "false", role: "combobox", "aria-expanded": "false", "aria-controls": id + "-options",
    "aria-autocomplete": "list", placeholder: "Name or ticker, e.g. Belden or BDC", value: initial });
  let matches = [], active = -1;
  const close = () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
  const pick = item => { input.value = `${item.name} (${item.ticker})`; close(); onpick(item); };
  const mark = () => [...list.children].forEach((el, i) => { el.setAttribute("aria-selected", i === active); if (i === active) { input.setAttribute("aria-activedescendant", el.id); el.scrollIntoView({ block: "nearest" }); } });
  input.addEventListener("input", () => {
    onpick(null);
    matches = engine.searchCompanies(index, input.value); active = matches.length ? 0 : -1;
    list.replaceChildren(...matches.map((item, i) => h("li", { role: "option", id: `${id}-option-${i}`, onmousedown: event => { event.preventDefault(); pick(item); } }, h("span", null, item.name), h("span", { class: "muted" }, item.ticker))));
    if (!matches.length && input.value.trim()) list.append(h("li", { class: "muted" }, "No SEC registrant matches. Use an industry template below."));
    list.hidden = !input.value.trim(); input.setAttribute("aria-expanded", String(!list.hidden)); mark();
  });
  input.addEventListener("keydown", event => {
    if (event.key === "Escape") return close();
    if (list.hidden || !matches.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); active = (active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length; mark(); }
    if (event.key === "Enter") { event.preventDefault(); pick(matches[active]); }
  });
  input.addEventListener("blur", close);
  return { el: h("div", { class: "combo" }, h("label", { for: id }, id === "company" ? "Company" : "Add a company"), input, list), resolve: () => engine.searchCompanies(index, input.value, 1)[0] ?? null, input };
}
function industrySelect(selected, onchange, id = "industry") {
  return h("select", { id, onchange: event => onchange(event.target.value) }, h("option", { value: "" }, "Choose an industry"),
    [...registry.industries].sort((a, b) => a.name.localeCompare(b.name)).map(item => h("option", { value: item.id, selected: item.id === selected }, item.name)));
}

const EXAMPLES = [
  ["UNH", "What explains the change in UnitedHealth’s margins, and can they recover?", "answer"],
  ["DAL", "Is the airline benefiting from stronger passenger demand or higher ticket prices?", "answer"],
  ["AAPL", "What growth does Apple’s current valuation need, and has it managed that before?", "answer"],
  ["ETN", "Data-centre demand will keep lifting Eaton’s electrical orders and margins.", "plan"],
  ["OSW", "OneSpaWorld can grow as cruise lines add ships and guests spend more on board.", "plan"],
  ["XOM", "Exxon’s cash flow can cover dividends and buybacks at lower oil prices.", "challenge"],
  ["PG", "Procter & Gamble can keep growing through price increases.", "challenge"],
  ["BDC", "Is the transmission and data-centre cable business benefiting from accelerating AI infrastructure investment?", "evidence"],
  ["TGT", "Is the retailer gaining market share or merely benefiting from industry-wide growth?", "evidence"],
];
const TOUR = [["", "Evidence matched to a question", "Operating drivers, the public data that tests each one, and what it cannot show."], ["ask", "AI research assistant", "Answers built from filings and datasets, with a source for every figure."], ["discover", "Alternative data search", "Datasets for a thesis, from checked sources to unverified leads."],
  ["financials", "Financials and valuation", "Enterprise value with every input shown, ratio history and the growth a price needs."], ["disclosures", "Operating metrics and ownership", "KPIs, guidance, insider trades with filing dates, and 13F holders."], ["peers", "Comparable companies", "Peers by shared economics. Edit, compare and save your own group."]];

function homeView() {
  let picked = null;
  const picker = companyPicker(item => { picked = item; });
  const question = h("textarea", { id: "question", placeholder: "e.g. Is growth coming from volume or price?" });
  const problem = h("p", { class: "small", role: "alert" });
  let industry = "";
  const name = h("input", { id: "other-name", autocomplete: "off", placeholder: "e.g. Prysmian" });
  const start = tab => {
    const choice = picked ?? picker.resolve(), text = question.value.trim();
    if (!choice) { problem.textContent = "Choose a company from the list first."; picker.input.focus(); return; }
    go({ cik: choice.cik, ticker: choice.ticker, q: text, tab }, tab === "ask" && Boolean(text));
  };
  const held = ticker => index.find(item => item[0] === ticker), sample = held("DAL");
  main.replaceChildren(h("div", { class: "stack ask" }, h("h1", null, "Quartermark connects investment research questions to verifiable company and alternative data"),
    h("p", { class: "muted" }, "Pick a company and ask a question. See which operating drivers matter, what evidence bears on them, and what is still unknown."),
    h("form", { class: "stack", onsubmit: event => { event.preventDefault(); start(assistant.enabled ? "ask" : ""); } }, picker.el, h("div", null, h("label", { for: "question" }, "Thesis or research question (optional)"), question), problem,
      h("div", { class: "actions" }, h("button", { class: "primary" }, assistant.enabled ? "Ask the AI assistant" : "Start research"), assistant.enabled && h("button", { type: "button", onclick: () => start("") }, "See evidence without AI"))),
    h("details", null, h("summary", null, "Company not listed with the SEC?"), h("form", { class: "form panel", onsubmit: event => {
      event.preventDefault();
      if (industry) go({ name: name.value.trim() || "Unlisted company", industry, q: question.value.trim() });
      else toast("Choose an industry first.");
    } }, h("div", null, h("label", { for: "other-name" }, "Company name"), name), h("div", null, h("label", { for: "other-industry" }, "Industry"), industrySelect("", value => { industry = value; }, "other-industry")),
      h("p", { class: "full small muted" }, "You get the industry’s drivers and datasets, without company financials."), h("div", { class: "full" }, h("button", null, "Use industry template"))))),
  h("section", { class: "section" }, h("h2", null, "Example questions"), h("ul", { class: "examples" }, EXAMPLES.map(([ticker, text, mode]) => {
    const row = held(ticker), ai = mode !== "evidence" && assistant.enabled, target = { cik: row?.[2], ticker, q: text, tab: ai ? "ask" : mode === "plan" ? "discover" : "", mode: ai ? mode : "" };
    return row && h("li", null, h("strong", null, titleCase(row[1])), h("div", null, h("a", { href: url(target), onclick: event => { if (ai && !event.metaKey && !event.ctrlKey && !event.shiftKey) { event.preventDefault(); go(target, true); } } }, text), h("div", { class: "small muted" }, ai ? MODE_NAMES[mode] : mode === "plan" ? "Find data for a thesis" : "Matched evidence")));
  }))),
  sample && h("section", { class: "section" }, h("h2", null, "What you can use"), h("p", { class: "muted" }, "Each link opens Delta Air Lines as an example."), h("ul", { class: "examples" }, TOUR.filter(([tab]) => tab !== "ask" || assistant.enabled).map(([tab, title, note]) => h("li", null, h("a", { href: url({ cik: sample[2], ticker: "DAL", tab, q: tab && tab !== "discover" ? "" : "Is Delta gaining from stronger passenger demand or higher fares?" }) }, title), note)),
    h("li", null, h("a", { href: url({ view: "workspace" }) }, "Workspace and exports"), "Group evidence under assumptions, then export to Excel, CSV or Markdown."), h("li", null, h("a", { href: "/search/" }, "Company filings"), "Statements and filings for any SEC-listed company."))));
}
async function companyView(params, current) {
  main.replaceChildren(h("p", { role: "status" }, "Loading company…"));
  const company = await loadCompany(params);
  if (current !== generation) return;
  if (!company) { main.replaceChildren(h("div", { class: "stack" }, h("h1", null, "Company not found"), h("p", null, h("a", { href: "/research/" }, "Search again")))); return; }
  document.title = `${titleCase(company.name)} · Quartermark`;
  const question = params.get("q")?.trim() ?? "", ctx = context(company);
  const box = h("textarea", { id: "question", placeholder: company.industry?.questions[0] ?? "" }, question);
  const stale = staleness(company);
  const head = h("div", { class: "stack" }, h("div", { class: "head" }, h("div", null, h("h1", null, titleCase(company.name)),
    h("p", { class: "muted" }, [company.ticker, company.exchange, company.sicName && `SEC industry: ${company.sicName}`].filter(Boolean).join(" · ") || "Not matched to SEC filings")),
  h("div", null, h("label", { for: "industry" }, "Industry template"), industrySelect(company.industry?.id, value => go({ ...ctx, industry: value, q: question })))),
  !company.industry && h("p", { class: "notice" }, "No industry template matches this company’s SEC code. Choose one to see drivers and datasets."),
  company.failed && h("p", { class: "notice" }, "Some company data could not be loaded. Reload to try again."),
  stale && h("p", { class: "notice" }, `Financials held here end at ${date(stale.latest)}. A later ${stale.title} was filed on ${date(stale.date)}. `, outside("Open that filing", stale.source_url)),
  params.get("tab") !== "ask" && h("form", { class: "stack ask", onsubmit: event => { event.preventDefault(); go({ ...ctx, q: box.value.trim(), tab: params.get("tab") }); } },
    h("div", null, h("label", { for: "question" }, "Thesis or research question"), box), h("div", { class: "actions" }, h("button", { class: "primary" }, question ? "Update" : "Find evidence"), assistant.enabled && company.cik && h("button", { type: "button", onclick: () => go({ ...ctx, q: box.value.trim(), tab: "ask" }, Boolean(box.value.trim())) }, "Ask the AI assistant"),
      question && h("a", { href: url(ctx) }, "Clear question"), company.cik && h("a", { href: `/search/?cik=${company.cik}&ticker=${company.ticker}` }, "Filings and statements"))));
  const tab = TABS.some(([id]) => id === params.get("tab")) ? params.get("tab") ?? "" : "", keep = { ...ctx, q: question };
  const tabs = h("nav", { class: "tabs", "aria-label": "Company sections" }, TABS.map(([id, name]) => h("a", { href: url({ ...keep, tab: id }), "aria-current": id === tab ? "page" : null }, name)));
  if (!tab) return main.replaceChildren(head, tabs, ...(question ? [answerSection(company, question, ctx), overview(company, ctx)] : [overview(company, ctx), answerSection(company, "", ctx)]));
  const run = Boolean(history.state?.run);
  if (run) history.replaceState(null, "", location.href);
  const body = tab === "ask" ? await assistant.ask(company, ctx, question, { mode: params.get("mode"), run }) : await panels[tab](company, ctx, question, readFor(company, question));
  if (current === generation) main.replaceChildren(head, tabs, body);
}

function overview(company, ctx) {
  const industry = company.industry;
  if (!industry && !company.model) return "";
  const revenue = stats.withChanges(stats.companySeries(company.model, "revenue"), "USD", "quarterly"), last = revenue.at(-1);
  const list = ids => h("ul", { class: "plain" }, ids.map(id => h("li", null, driverOf(id).name)));
  const demand = industry ? [...industry.primary, ...industry.secondary].filter(id => driverOf(id).group !== "cost") : [], cost = industry ? [...industry.primary, ...industry.secondary].filter(id => driverOf(id).group === "cost") : [];
  const mixes = ["Segment", "Product", "Geography"].map(name => [name, stats.segmentMix(company.facts, name)]).filter(([, mix]) => mix && mix.items.length > 1).slice(0, 2);
  return h("section", { class: "section" }, h("h2", null, "Company overview"),
    last && h("p", null, `Revenue was ${amount(last.value, "USD")} in the quarter ended ${date(last.period)}`, last.yoy === null ? ". " : `, ${signed(last.yoy, "USD")} from a year earlier. `, last.meta.url && outside("Filing", last.meta.url)),
    changesTable(company), h("div", { class: "cols" }, industry && h("div", null, h("h3", null, "Business model"), h("p", null, industry.business_model), h("p", null, h("strong", null, "Revenue = "), industry.revenue_formula),
      h("p", { class: "small muted" }, `Template for ${industry.name.toLowerCase()}, not a description of this company.`)),
    industry && h("div", null, h("h3", null, "Operating KPIs to look for"), h("ul", { class: "plain" }, industry.kpis.map(kpi => h("li", null, h("strong", null, kpi.name), ". " + kpi.definition + ".")))),
    industry && h("div", null, h("h3", null, "Revenue drivers"), list(demand)), industry && h("div", null, h("h3", null, "Cost drivers"), cost.length ? list(cost) : h("p", null, "None in this template.")),
    mixes.map(([name, mix]) => h("div", null, (() => { const margins = name === "Segment" ? stats.segmentMargins(company.facts, mix) : new Map(); return table(`Revenue by ${name.toLowerCase()}, year ended ${date(mix.end)}`, ["", "Revenue", "Change", ...(margins.size ? ["Operating margin"] : [])], mix.items.slice(0, 7).map(item => [item.name, amount(item.value, "USD"), signed(item.growth, "USD"), ...(margins.size ? [margins.has(item.name) ? amount(margins.get(item.name).margin, "%") : "n/a"] : [])]), [1, 2, 3]); })(),
      h("p", { class: "small muted" }, "As tagged in the 10-K. Categories can overlap or omit eliminations. ", outside("Open filing", mix.url))))),
    industry && h("div", { class: "stack" }, h("h3", null, "Questions analysts ask in this industry"), h("ul", { class: "plain" }, industry.questions.map(text => h("li", null, h("a", { href: url({ ...ctx, q: text }) }, text))))));
}

function changesTable(company) {
  const change = fin.latestChanges(company.model);
  if (!change) return "";
  return h("div", null, change.recast && h("p", { class: "notice" }, fin.RECAST), table(`What changed: quarter ended ${date(change.end)} against ${date(change.before)}`, ["", "Latest", "Year earlier", "Change"], [...change.rows.map(row => [row.name, outside(amount(row.now.value, row.now.unit), row.now.url), outside(amount(row.before.value, row.before.unit), row.before.url), signed(row.growth, "USD")]),
    ...change.margins.map(row => [row.name, amount(row.now, "%"), amount(row.before, "%"), signed(row.now - row.before, "%")])], [1, 2, 3]), h("p", { class: "small muted" }, "Balance sheet lines are at quarter end. Each figure links to its filing."));
}

// The question's drivers first, then those of the company's own markets, then its industry template.
function readFor(company, question) {
  const read = engine.readQuestion(question, company.industry, registry.drivers), named = new Set(read.named.map(hit => hit.driver)), own = (company.drivers ?? []).filter(id => !named.has(id));
  return { ...read, own, added: [...new Set([...own, ...read.added])] };
}

function answerSection(company, question, ctx) {
  const read = readFor(company, question), named = new Set(read.named.map(hit => hit.driver));
  const rowsFor = id => engine.datasetsFor(id, allDatasets(), company, { named: named.has(id) });
  const section = h("section", { class: "section" }, h("h2", null, question ? "Evidence for your question" : "Available datasets"));
  if (question && !read.named.length) section.append(h("p", { class: "notice" }, "No operating driver was recognised in this question. " + (read.added.length ? "These are the industry’s main drivers instead. " : "") + "Naming a volume, price or cost usually helps, such as “bookings” or “fares”."));
  if (read.competing.length) section.append(h("p", null, "Your question sets explanations against each other. Evidence is most useful where they predict different things."),
    table("Competing explanations", ["Explanation", "If true, expect", "Can it be tested here?"], read.competing.map(item => [item.text, item.drivers.map(hit => h("div", null, `${driverOf(hit.driver).name}: ${hit.direction === "up" ? "rising" : hit.direction === "down" ? "falling" : "a clear change"}`)),
      item.drivers.map(hit => h("div", null, engine.testability(rowsFor(hit.driver))))])));
  if (question && read.named.length) section.append(h("p", { class: "small muted" }, "Matched by rule on: " + read.named.map(hit => `“${hit.term}”`).join(", ") + ". The wording below comes from the registry, not a language model."));
  for (const hit of read.named) section.append(driverBlock(company, question, hit.driver, hit, rowsFor(hit.driver), ctx));
  if (read.added.length) {
    if (read.named.length) section.append(h("h2", { class: "section" }, "Other drivers to check"), h("p", { class: "muted" }, "Not in your question. They come from the company’s end markets and its industry template."));
    for (const id of read.added) section.append(driverBlock(company, question, id, null, rowsFor(id), ctx));
  }
  section.append(uploadForm(company, ctx, question));
  return section;
}

function driverBlock(company, question, id, hit, rows, ctx) {
  const driver = driverOf(id), top = rows[0];
  const metric = top && top.dataset.metrics.find(item => item.id === top.link.metrics[0]);
  const effect = driver.financial.lines.join(", ").toLowerCase();
  const expected = hit?.direction && `You are testing whether this is ${hit.direction === "up" ? "rising" : "falling"}. A ${hit.direction === "up" ? "flat or falling" : "flat or rising"} indicator would count against it.`;
  return h("section", { class: "driver" }, h("h3", null, driver.name), h("p", null, driver.asks, expected && " " + expected),
    hit && top && h("ol", { class: "chain", "aria-label": "Reasoning chain" }, [["Hypothesis", question.length > 110 ? question.slice(0, 107) + "…" : question], ["Operating driver", driver.name], ["Best indicator", metric.label], ["Source", outside(top.dataset.provider, top.dataset.source_url)],
      ["Possible financial effect", `May affect ${effect}`]].map(([label, value]) => h("li", null, h("span", null, label), value))),
    h("p", { class: "small" }, driver.financial.mechanism + " Not an established effect for this company."),
    rows.length ? h("div", null, rows.slice(0, 4).map(row => datasetRow(row, company, ctx, question)), rows.length > 4 && h("details", null, h("summary", null, `${rows.length - 4} more`), rows.slice(4).map(row => datasetRow(row, company, ctx, question)))) :
      h("p", { class: "notice" }, "No registered dataset measures this driver for this industry."),
    h("details", null, h("summary", null, "What else could explain it, and better evidence"), h("ul", { class: "plain" }, driver.confounders.map(text => h("li", null, text))), h("p", null, h("strong", null, "Stronger evidence: "), driver.better_evidence + ".")));
}

function pickSeries(snapshot, metric, company) {
  const options = snapshot.series.filter(item => item.metric === metric);
  return options.find(item => item.entity?.id === company?.cik) ?? options.find(item => !item.entity) ?? null;
}

function datasetRow({ dataset, link, assessment }, company, ctx, question) {
  const reading = h("div", { class: "reading small" }), metric = dataset.metrics.find(item => item.id === link.metrics[0]);
  if (dataset.snapshot) snapshotOf(dataset).then(snapshot => {
    const series = pickSeries(snapshot, metric.id, company);
    const members = snapshot.series.filter(item => item.metric === metric.id && item.entity);
    if (!series && members.length <= 4) {
      reading.append(...members.map(item => { const end = stats.withChanges(item.observations, metric.unit, dataset.frequency).at(-1); return h("div", null, `${item.entity.ticker}: `, end.yoy === null ? amount(end.value, metric.unit) : signed(end.yoy, metric.unit)); }), h("div", { class: "muted" }, `${metric.label}, latest quarter, year on year`));
      return;
    }
    if (!series) { reading.append(`${dataset.snapshot.entities.length} companies covered`); return; }
    const last = stats.withChanges(series.observations, metric.unit, dataset.frequency).at(-1);
    reading.append(h("strong", null, last.yoy === null ? amount(last.value, metric.unit) : signed(last.yoy, metric.unit)),
      last.yoy === null ? "" : "year on year. ", h("div", { class: "muted" }, metric.label), h("div", { class: "muted" }, `Period ended ${date(last.period)}`));
  }).catch(() => reading.append("Data could not be loaded."));
  else reading.append(outside("Open source", dataset.source_url));
  const list = items => h("ul", { class: "plain" }, items.map(text => h("li", null, text)));
  return h("article", { class: "dataset" }, h("div", null, h("h4", null, h("a", { href: url({ view: "dataset", id: dataset.id, metric: metric.id, driver: link.driver, q: question, ...ctx }) }, dataset.name)),
    h("div", { class: "tags" }, tag(engine.RELATIONSHIP[assessment.relationship].label, assessment.relationship), dataset.snapshot ? tag(assessment.freshness.label, assessment.freshness.state) : tag(...engine.TIERS[engine.tierOf(dataset)])),
    h("p", null, link.measures), assessment.cautions.length > 0 && h("p", { class: "small muted" }, assessment.cautions.join(" "))), reading,
  h("details", null, h("summary", null, "Why this dataset, and its limits"), h("dl", null, h("dt", null, "Suggested use"), h("dd", null, assessment.use), h("dt", null, "Financial link"), h("dd", null, link.financial),
    h("dt", null, "Would break the link"), h("dd", null, list(link.invalidators)), h("dt", null, "Cannot show"), h("dd", null, link.cannot_conclude)), assessmentTable(assessment)));
}
const assessmentTable = assessment => table("Suitability", ["Factor", "Judgement", "Reason"], assessment.factors.map(item => [item.name, h("span", { class: "grade " + item.grade }, item.grade[0].toUpperCase() + item.grade.slice(1)), item.reason]));

function uploadForm(company, ctx, question) {
  const field = (id, label, el) => h("div", null, h("label", { for: id }, label), (el.id = id, el));
  const name = h("input", { required: true, maxlength: 90 }), unit = h("input", { required: true, maxlength: 40, placeholder: "e.g. units, USD, %" }), source = h("input", { type: "url", placeholder: "https://", pattern: "https://.*" });
  const frequency = h("select", null, ["monthly", "quarterly", "annual"].map(item => h("option", null, item)));
  const driver = h("select", null, registry.drivers.map(item => h("option", { value: item.id, selected: company.industry?.primary[0] === item.id }, item.name)));
  const combine = h("select", null, [["sum", "Add up (flows such as sales)"], ["mean", "Average (rates, prices)"], ["last", "Last value (balances, members)"]].map(([value, label]) => h("option", { value }, label)));
  const file = h("input", { type: "file", accept: ".csv,.txt,text/csv", required: true });
  return h("details", { class: "section" }, h("summary", null, "Add your own data (CSV)"), h("form", { class: "panel form", onsubmit: async event => {
    event.preventDefault();
    try {
      if (file.files[0].size > 500_000) throw new Error("Files are limited to 500 KB.");
      const rows = stats.parseUpload(await file.files[0].text()), id = "upload-" + newId();
      const dataset = { id, uploaded: true, name: name.value.trim(), provider: "Your upload", provider_type: "industry_body", source_url: source.value, description: "Uploaded in this browser. Quartermark has not checked it.",
        metrics: [{ id: "value", label: name.value.trim(), unit: unit.value.trim(), aggregation: combine.value, seasonal: "n/a" }], geography: "As supplied", granularity: { level: "national", note: "As supplied by you." }, frequency: frequency.value, lag_days: 0, history_start: rows[0][0],
        access: { method: "File upload", auth: "none", cost: "yours" }, licence: { summary: "Check your own rights to use it.", redistribution: "check", url: "" }, comparability: "Check definitions against the company’s own disclosure.", limitations: ["Not verified by Quartermark."],
        links: [{ driver: driver.value, relationship: "context", metrics: ["value"], measures: "Data you supplied.", financial: "For you to establish.", invalidators: ["Definition or scope differs from what you expect"], cannot_conclude: "Anything about quality or coverage. You must check that." }],
        snapshot: { origin: "uploaded", retrieved_at: new Date().toISOString(), first_period: rows[0][0], latest_period: rows.at(-1)[0], next_expected: "9999-12-31", entities: [], observations: rows.length } };
      storage.setItem(UPLOADS, JSON.stringify([...uploads(), { dataset, snapshot: { series: [{ metric: "value", entity: null, observations: rows }], sources: [], retrieved_at: dataset.snapshot.retrieved_at } }]));
      go({ view: "dataset", id, metric: "value", driver: driver.value, q: question, ...ctx });
    } catch (error) { toast(error.message); }
  } }, h("p", { class: "full small muted" }, "Two columns: date (YYYY-MM or YYYY-MM-DD) and value. The file stays in this browser."), field("up-name", "Name", name), field("up-unit", "Unit", unit), field("up-frequency", "Frequency", frequency), field("up-combine", "Combine months into quarters by", combine),
  field("up-driver", "Driver", driver), field("up-source", "Source link (optional)", source), field("up-file", "File", file), h("div", { class: "full" }, h("button", null, "Add data"))));
}

// ---------- dataset ----------
async function datasetView(params, current) {
  const dataset = allDatasets().find(item => item.id === params.get("id"));
  if (!dataset) { main.replaceChildren(h("div", { class: "stack" }, h("h1", null, "Dataset not found"), h("p", null, h("a", { href: url({ view: "datasets" }) }, "Browse datasets")))); return; }
  document.title = dataset.name + " · Quartermark";
  main.replaceChildren(h("p", { role: "status" }, "Loading dataset…"));
  const company = await loadCompany(params) ?? { cik: null, industry: null, name: "", listed: false };
  let snapshot = null, failed = false;
  if (dataset.snapshot) try { snapshot = await snapshotOf(dataset); } catch { failed = true; }
  if (current !== generation) return;
  const ctx = context(company), question = params.get("q") ?? "", fresh = engine.freshness(dataset);
  const link = engine.linkFor(dataset, params.get("driver"), company), assessment = engine.assess(dataset, link, company, { named: true });
  const state = { metric: dataset.metrics.some(item => item.id === params.get("metric")) ? params.get("metric") : link.metrics[0], entity: null, view: "level", line: "revenue" };
  const explore = h("div", { class: "section" }), info = dataset.snapshot;
  main.replaceChildren(h("div", { class: "stack" }, company.name && h("p", { class: "small" }, h("a", { href: url({ ...ctx, q: question }) }, "Back to " + titleCase(company.name))), h("h1", null, dataset.name), h("p", null, dataset.description),
    h("div", { class: "tags" }, company.name && tag(engine.RELATIONSHIP[assessment.relationship].label, assessment.relationship), tag(fresh.label, fresh.state), tag(dataset.provider)),
    h("p", { class: "small muted" }, info ? `Latest period ${date(info.latest_period)}. Retrieved ${date(info.retrieved_at)}. ${info.published_at ? `Published ${date(info.published_at)}. ` : dataset.uploaded ? "" : "Release date not captured. "}${fresh.detail}` : fresh.detail),
    dataset.source_url && h("p", null, outside(info ? "Original source" : "Open the original source", dataset.source_url)), failed && h("p", { class: "notice" }, "The data could not be loaded. Reload to try again."),
    dataset.uploaded && h("button", { onclick: () => { storage.setItem(UPLOADS, JSON.stringify(uploads().filter(item => item.dataset.id !== dataset.id))); go(company.name ? { ...ctx, q: question } : {}); } }, "Delete this upload")), snapshot && explore,
  h("section", { class: "section" }, h("h2", null, "What this can and cannot show"), h("h3", null, driverOf(link.driver).name), h("dl", null, h("dt", null, "Measures"), h("dd", null, link.measures), h("dt", null, "Financial link"), h("dd", null, link.financial), h("dt", null, "Would break the link"), h("dd", null, h("ul", { class: "plain" }, link.invalidators.map(text => h("li", null, text)))),
    h("dt", null, "Cannot show"), h("dd", null, link.cannot_conclude), h("dt", null, "Compared with company figures"), h("dd", null, dataset.comparability), h("dt", null, "Limitations"), h("dd", null, h("ul", { class: "plain" }, dataset.limitations.map(text => h("li", null, text))))),
  company.name && assessmentTable(assessment)),
  h("section", { class: "section" }, h("h2", null, "About the source"), h("dl", null, [["Provider", dataset.provider], ["Coverage", dataset.geography], ["Detail", dataset.granularity.note], ["Frequency", dataset.uploaded ? dataset.frequency : `${dataset.frequency}, about ${dataset.lag_days} days after period end`], ["History at source", "From " + dataset.history_start], ["Access", `${dataset.access.method}. Cost: ${dataset.access.cost}. Key: ${dataset.access.auth}.`],
    ["Licence", [dataset.licence.summary + " ", dataset.licence.url && outside("Terms", dataset.licence.url)]], ["Status", dataset.uploaded ? "Uploaded by you. Dates and numbers were parsed, nothing else was checked" : snapshot ? "Ingested here and checked for gaps, duplicates and lost history" : engine.checkedText(dataset)], ["Files used", snapshot?.sources.length ? snapshot.sources.map(item => h("div", { class: "small" }, outside(item.series ?? new URL(item.url).pathname.split("/").at(-1) ?? item.url, item.url), item.sha256 && ` SHA-256 ${item.sha256.slice(0, 12)}…`)) : null]]
    .filter(([, value]) => value).map(([label, value]) => [h("dt", null, label), h("dd", null, value)]))));
  if (snapshot) renderExplorer(explore, { dataset, snapshot, company, link, assessment, question, state });
}

function renderExplorer(root, env) {
  const { dataset, snapshot, company, state } = env, again = change => { Object.assign(state, change); renderExplorer(root, env); };
  const metric = dataset.metrics.find(item => item.id === state.metric), all = snapshot.series.filter(item => item.metric === metric.id), total = all.find(item => !item.entity), members = all.filter(item => item.entity);
  const inside = members.some(item => item.entity.id === company.cik), choices = [];
  if (total) choices.push(["total", metric.label, total.observations]);
  if (total && inside) choices.push(["without", `Panel without ${titleCase(company.name)}`, stats.excluding(snapshot.series, metric.id, company.cik)]);
  for (const item of [...members].sort((a, b) => (b.entity.id === company.cik) - (a.entity.id === company.cik) || a.entity.name.localeCompare(b.entity.name))) choices.push([item.entity.id, titleCase(item.entity.name), item.observations]);
  const [key, seriesName, observations] = choices.find(item => item[0] === state.entity) ?? choices.find(item => item[0] === "without") ?? choices[0];
  const rows = stats.withChanges(observations, metric.unit, dataset.frequency), last = rows.at(-1), rate = stats.isRate(metric.unit);
  const shown = rows.map(row => ({ period: row.period, value: { level: row.value, yoy: row.yoy, seq: row.sequential }[state.view] })).filter(row => row.value !== null);
  const changeUnit = rate ? metric.unit === "%" ? "percentage points" : metric.unit : "% change";
  const format = state.view === "level" ? (value, axis) => amount(value, metric.unit, axis) : value => signed(value, metric.unit);
  const views = [["level", "Level"], ["yoy", "Year on year"], ["seq", "Sequential"]], maxGap = { monthly: 45, quarterly: 110, annual: 400 }[dataset.frequency] ?? 45;
  root.replaceChildren(h("h2", null, "Explore the data"), h("div", { class: "controls" }, dataset.metrics.length > 1 && h("div", null, h("label", { for: "metric" }, "Metric"), h("select", { id: "metric", onchange: event => again({ metric: event.target.value, entity: null }) }, dataset.metrics.map(item => h("option", { value: item.id, selected: item.id === metric.id }, item.label)))),
    choices.length > 1 && h("div", null, h("label", { for: "entity" }, "Series"), h("select", { id: "entity", onchange: event => again({ entity: event.target.value }) }, choices.map(([value, label]) => h("option", { value, selected: value === key }, label)))),
    h("div", { class: "seg", role: "group", "aria-label": "View" }, views.map(([value, label]) => h("button", { type: "button", "aria-pressed": String(state.view === value), onclick: () => again({ view: value }) }, label))),
    h("button", { type: "button", onclick: () => download(slug(dataset.id + "-" + seriesName) + ".csv", toCSV([["Period end", metric.label + " (" + metric.unit + ")", "Year on year, " + changeUnit, "Sequential, " + changeUnit, "Source URL", "Series", "Retrieved"], ...rows.map(row => [row.period, row.value, row.yoy, row.sequential, row.meta?.url ?? dataset.source_url, seriesName, snapshot.retrieved_at])]), "text/csv") }, "Download CSV")),
  shown.length > 1 ? lineChart({ rows: shown, format, dateLabel: date, title: seriesName, subtitle: state.view === "level" ? unitName(metric.unit) : `${metric.label}, ${state.view === "yoy" ? "change on a year earlier" : "change on the previous period"}`, zero: state.view !== "level", maxGap }) : h("p", { class: "notice" }, "Not enough history for this view."),
  h("p", { class: "small muted" }, [state.view === "level" ? "The vertical axis may not start at zero." : "", state.view === "seq" && metric.seasonal === "NSA" ? "Not seasonally adjusted, so sequential changes include normal seasonal swings." : metric.seasonal === "SA" ? "Seasonally adjusted by the provider." : ""].filter(Boolean).join(" ")),
  comparison(env, observations, seriesName, metric, key, again), contributionTable(total, members, metric), observationTable(rows, metric, dataset), evidenceForm(env, { rows, last, metric, seriesName }));
}

const LINES = [["revenue", "Revenue"], ["gross_margin", "Gross margin"], ["operating_margin", "Operating margin"], ["inventory", "Inventory"], ["capex", "Capital expenditure"]];
function companyLine(model, key) {
  if (key === "gross_margin" || key === "operating_margin") return { unit: "%", rows: stats.ratioSeries(stats.companySeries(model, key === "gross_margin" ? "gross_profit" : "operating_income"), stats.companySeries(model, "revenue")) };
  const rows = stats.companySeries(model, key);
  return { unit: rows[0]?.[2].unit ?? "USD", rows };
}
function comparison({ dataset, company, state }, observations, seriesName, metric, key, again) {
  if (!company.model || !["monthly", "quarterly"].includes(dataset.frequency)) return "";
  const available = LINES.filter(([id]) => companyLine(company.model, id).rows.length > 4);
  if (!available.length) return "";
  const [lineId, lineName] = available.find(([id]) => id === state.line) ?? available[0], line = companyLine(company.model, lineId);
  const mine = stats.withChanges(line.rows, line.unit, "quarterly"), aligned = stats.toFiscalQuarters(observations, dataset.frequency, metric.aggregation, line.rows.map(row => row[0]));
  const theirs = stats.withChanges(aligned, metric.unit, "quarterly"), periods = new Set(mine.filter(row => row.yoy !== null).map(row => row.period));
  const both = theirs.filter(row => row.yoy !== null && periods.has(row.period)).map(row => row.period), section = h("section", { class: "section" }, h("h2", null, `Beside ${titleCase(company.name)}’s reported figures`));
  const select = h("div", null, h("label", { for: "line" }, "Company figure"), h("select", { id: "line", onchange: event => again({ line: event.target.value }) }, available.map(([id, label]) => h("option", { value: id, selected: id === lineId }, label))));
  if (both.length < 2) { section.append(h("p", { class: "notice" }, "Fewer than two overlapping quarters have year-on-year growth, so there is nothing to compare yet.")); return section; }
  const domain = [both[0], both.at(-1)], pick = list => list.filter(row => both.includes(row.period)).map(row => ({ period: row.period, value: row.yoy })), match = stats.agreement(theirs, mine), offset = aligned.reduce((max, row) => Math.max(max, Math.abs(row[2].offset)), 0);
  const chart = (rows, title, unit, color) => lineChart({ rows, title, subtitle: `year on year, ${stats.isRate(unit) ? "change in points" : "%"}`, format: value => signed(value, unit), dateLabel: date, domain, zero: true, height: 190, color, maxGap: 110 });
  section.append(h("div", { class: "controls" }, select), chart(pick(theirs), seriesName, metric.unit, "var(--accent)"), chart(pick(mine), `${titleCase(company.name)}: ${lineName.toLowerCase()}`, line.unit, "var(--second)"),
    h("p", null, match.moves ? `Growth sped up or slowed down together in ${match.same} of ${match.moves} quarters. ${match.moves < 12 ? "That is too few to establish a relationship." : "Moving together does not show that one causes the other."}` : "There are too few consecutive quarters to compare direction."),
    h("div", { class: "small muted stack" }, h("p", null, "The two charts share dates but have separate vertical scales. Do not compare the size of their moves."), h("p", null, dataset.frequency === "monthly" ? `Monthly values are combined into the three calendar months nearest each fiscal quarter (${{ sum: "added", mean: "averaged", last: "last month used" }[metric.aggregation]}). Largest date mismatch: ${offset} days.` : `Each fiscal quarter is matched to the nearest calendar quarter. Largest date mismatch: ${offset} days.`), h("p", null, dataset.comparability),
      key === company.cik && dataset.provider_type === "issuer_filings" && h("p", null, "This series comes from the company’s own filings, so it is not independent evidence.")));
  return section;
}
function contributionTable(total, members, metric) {
  if (!total || members.length < 2 || metric.aggregation !== "sum") return "";
  const period = total.observations.at(-1)[0], rows = stats.contributions(members, period);
  if (!rows) return "";
  const sum = rows.reduce((value, row) => value + row.points, 0);
  return h("section", { class: "section" }, h("h2", null, "What drove the change"), table(`Contribution to year-on-year change, quarter ended ${date(period)}`, ["Member", "Latest", "Own growth", "Contribution"], [...rows.map(row => [titleCase(row.entity.name), amount(row.now, metric.unit), signed(row.growth, metric.unit), signed(row.points, "%")]), ["Panel", amount(total.observations.at(-1)[1], metric.unit), signed(sum, "USD"), signed(sum, "%")]], [1, 2, 3]), h("p", { class: "small muted" }, "Contributions are points of the panel’s total growth."));
}
function observationTable(rows, metric, dataset) {
  const flagged = rows.some(row => row.meta?.basis || row.meta?.flag), basis = { reported: "Reported", derived: "Calculated", derived_from_ytd: "Year to date less prior quarters", derived_q4: "Full year less nine months" };
  return h("details", { class: "section" }, h("summary", null, `All ${rows.length} observations with sources`), table(metric.label, ["Period ended", "Value", "Year on year", "Sequential", ...(flagged ? ["Basis"] : []), "Source"], [...rows].reverse().map(row => [date(row.period), amount(row.value, metric.unit), signed(row.yoy, metric.unit), signed(row.sequential, metric.unit),
    ...(flagged ? [row.meta?.flag === "P" ? "Preliminary" : row.meta?.flag ?? basis[row.meta?.basis] ?? ""] : []), outside(row.meta?.url ? "File" : "Provider", row.meta?.url ?? dataset.source_url)]), [1, 2, 3]));
}

function evidenceForm({ dataset, snapshot, company, link, assessment, question }, { rows, last, metric, seriesName }) {
  const change = last.yoy === null ? "" : `, ${last.yoy === 0 ? "unchanged" : (last.yoy > 0 ? "up " : "down ") + signed(Math.abs(last.yoy), metric.unit).replace("+", "")} from a year earlier`;
  const label = seriesName === metric.label ? seriesName : `${seriesName}, ${metric.label.toLowerCase()}`;
  const observation = `${label}: ${amount(last.value, metric.unit)} in the ${{ monthly: "month", quarterly: "quarter", annual: "year" }[dataset.frequency] ?? "period"} ended ${date(last.period)}${change}.`;
  const ask = h("input", { id: "ev-question", value: question, required: true, maxlength: 400 }), name = h("input", { id: "ev-company", value: titleCase(company.name || ""), required: true, maxlength: 120 });
  const stance = h("select", { id: "ev-stance", required: true }, h("option", { value: "" }, "Choose"), Object.entries(STANCE).map(([value, text]) => h("option", { value }, text))), note = h("textarea", { id: "ev-note", maxlength: 2000 });
  return h("section", { class: "section" }, h("h2", null, "Record as evidence"), h("form", { class: "panel form", onsubmit: event => {
    event.preventDefault();
    const thesis = store.match(name.value.trim(), ask.value.trim()) ?? { id: newId(), company: name.value.trim(), question: ask.value.trim(), notes: "", evidence: [], link: url({ ...context(company), q: ask.value.trim() }) };
    thesis.evidence.push({ id: newId(), stance: stance.value, observation, driver: driverOf(link.driver).name, relationship: engine.RELATIONSHIP[assessment.relationship].label, dataset: dataset.name, provider: dataset.provider, url: last.meta?.url ?? dataset.source_url, period: last.period, retrieved: snapshot.retrieved_at.slice(0, 10),
      cannot: link.cannot_conclude, limitations: dataset.limitations.join(" "), note: note.value.trim(), data: { series: label, unit: metric.unit, rows: rows.slice(-24).map(row => [row.period, row.value, row.meta?.url ?? ""]) } });
    if (store.save(thesis)) toast("Saved to your workspace. ", h("a", { href: url({ view: "workspace", id: thesis.id }) }, "Open it"));
    else toast("This browser could not save it. Storage may be full or blocked.");
  } }, h("p", { class: "full" }, observation), h("div", null, h("label", { for: "ev-company" }, "Company"), name), h("div", null, h("label", { for: "ev-stance" }, "Your reading"), stance), h("div", { class: "full" }, h("label", { for: "ev-question" }, "Thesis or question"), ask), h("div", { class: "full" }, h("label", { for: "ev-note" }, "Note (optional)"), note),
  h("div", { class: "full actions" }, h("button", { class: "primary" }, "Save evidence"), h("span", { class: "small muted" }, "The observation is calculated from source data. The reading is yours."))));
}

// Save something other than a dataset reading. The analyst sets the stance afterwards.
function thesisFor(company, question) {
  const name = titleCase(company.name), ask = question || "General research";
  return store.match(name, ask) ?? { id: newId(), company: name, question: ask, notes: "", evidence: [], link: url({ ...context(company), q: question }) };
}
function keep(thesis, message) {
  if (store.save(thesis)) toast(message + " ", h("a", { href: url({ view: "workspace", id: thesis.id }) }, "Open it")); else toast("This browser could not save it. Storage may be full or blocked.");
}
function record(company, question, item) {
  const thesis = thesisFor(company, question);
  thesis.evidence.push({ id: newId(), stance: "inconclusive", retrieved: (company.file?.collected_at ?? registry.built_at).slice(0, 10), note: "", ...item });
  keep(thesis, "Saved as inconclusive. Set your reading in the workspace.");
}
function addNote(company, question, text) {
  const thesis = thesisFor(company, question);
  thesis.notes = [thesis.notes, text].filter(Boolean).join("\n");
  keep(thesis, "Added to notes.");
}

// Assistant output keeps its cited facts, so a saved line can still be traced.
function saveClaims(company, question, claims, ledger, open) {
  const thesis = thesisFor(company, question), today = new Date().toISOString().slice(0, 10);
  for (const claim of claims) {
    const facts = claim.cites.map(id => ledger.get(id)), lead = facts.find(item => item.url) ?? facts[0];
    thesis.evidence.push({ id: newId(), stance: "inconclusive", observation: claim.text, driver: "Not set", relationship: `AI assistant, ${claim.kind}`, dataset: "AI assistant", provider: lead?.source ?? "No source", url: lead?.url ?? "", period: facts.map(item => item.period).find(value => /^\d{4}-\d\d-\d\d$/.test(value ?? "")) ?? "", retrieved: today, implication: claim.implication ?? "",
      cannot: "", limitations: "AI wording." + (facts.length ? " Facts cited: " + facts.map(item => `${item.label}: ${item.shown ?? item.text}${item.period ? ` (${item.period})` : ""}`).join("; ") + "." : " No fact cited."), note: claim.stance === "neutral" ? "" : `The assistant read this as ${claim.stance === "supports" ? "supporting" : "contradicting"}.` });
  }
  thesis.unresolved = [thesis.unresolved, ...open].filter(Boolean).join("\n");
  keep(thesis, "Saved. Set your own reading in the workspace.");
}
function savePlan(company, question, plan) {
  const thesis = thesisFor(company, question), label = { integrated: "verified, held here", external: "verified to exist", lead: "unverified", idea: "idea only" };
  thesis.assumptions = [...(thesis.assumptions ?? []), ...plan.assumptions.filter(row => !thesis.assumptions?.some(item => item.text === row.claim)).map(row => ({ id: newId(), text: row.claim, supports: row.supports, contradicts: row.contradicts, gap: row.gap,
    sources: [...row.sources.map(item => ({ name: item.dataset?.name ?? item.found.name, url: item.dataset?.source_url ?? item.found.url, id: item.dataset?.id ?? "", tier: label[item.tier] })), ...row.leads.map(item => ({ name: item.name, url: item.url ?? "", id: "", tier: label[item.tier] }))] }))];
  keep(thesis, "Plan saved.");
}

function datasetsView() {
  document.title = "Datasets · Quartermark";
  const list = h("div"), count = h("p", { class: "muted", role: "status" }), search = h("input", { id: "filter", type: "search", placeholder: "e.g. housing, EIA, airline" }), driver = h("select", { id: "filter-driver" }, h("option", { value: "" }, "All drivers"), registry.drivers.map(item => h("option", { value: item.id }, item.name))), held = h("select", { id: "filter-held" }, h("option", { value: "" }, "All"), h("option", { value: "held" }, "Data held here"), h("option", { value: "link" }, "Link only"));
  const draw = () => {
    const words = engine.normalize(search.value).split(" ").filter(Boolean);
    const rows = registry.datasets.filter(item => (!driver.value || item.links.some(link => link.driver === driver.value)) && (!held.value || (held.value === "held") === Boolean(item.snapshot)) &&
      words.every(word => engine.normalize([item.name, item.provider, item.description, item.geography, ...item.metrics.map(m => m.label), ...item.links.map(link => driverOf(link.driver).name)].join(" ")).includes(word))).sort((a, b) => Boolean(b.snapshot) - Boolean(a.snapshot) || a.name.localeCompare(b.name));
    count.textContent = `${rows.length} of ${registry.datasets.length} datasets. ${registry.datasets.filter(item => item.snapshot).length} have data held here.`;
    list.replaceChildren(...rows.map(item => { const fresh = engine.freshness(item); return h("article", { class: "dataset" }, h("div", null, h("h4", null, h("a", { href: url({ view: "dataset", id: item.id }) }, item.name)), h("p", null, item.description), h("p", { class: "small muted" }, [...new Set(item.links.map(link => driverOf(link.driver).name))].join(", "))),
      h("div", { class: "small" }, item.snapshot ? tag(fresh.label, fresh.state) : tag(...engine.TIERS[engine.tierOf(item)]), h("div", null, item.provider), h("div", { class: "muted" }, item.snapshot ? `Latest period ${date(item.snapshot.latest_period)}` : `${item.frequency}, from ${item.history_start}`))); }));
  };
  for (const el of [search, driver, held]) el.addEventListener("input", draw);
  main.replaceChildren(h("div", { class: "stack" }, h("h1", null, "Datasets"), h("div", { class: "controls" }, h("div", null, h("label", { for: "filter" }, "Search"), search), h("div", null, h("label", { for: "filter-driver" }, "Driver"), driver), h("div", null, h("label", { for: "filter-held" }, "Availability"), held)), count, list));
  draw();
}

// ---------- workspace ----------
function workspaceView(params) {
  document.title = "Workspace · Quartermark";
  const thesis = store.get(params.get("id"));
  if (thesis) return thesisView(thesis);
  const items = store.all(), file = h("input", { type: "file", accept: ".json", hidden: true, onchange: async () => { try { const n = store.restore(await file.files[0].text()); route(); toast(`Restored ${n} ${n === 1 ? "thesis" : "theses"}.`); } catch (error) { toast(error.message); } } });
  main.replaceChildren(h("div", { class: "stack" }, h("h1", null, "Workspace"), h("p", { class: "muted" }, "Saved in this browser only. Clearing site data deletes it, so keep a backup."),
    items.length ? table("Saved theses", ["Company", "Thesis or question", "Evidence", "Updated"], items.map(item => [item.company, h("a", { href: url({ view: "workspace", id: item.id }) }, item.question), String(item.evidence.length), date(item.updated)]), [2]) : h("p", null, "Nothing saved yet. ", h("a", { href: "/research/" }, "Start with a company and a question"), ", then save evidence from any dataset."),
    h("div", { class: "actions" }, items.length > 0 && h("button", { onclick: () => download("quartermark-workspace.json", store.backup(), "application/json") }, "Download backup"), h("button", { onclick: () => file.click() }, "Restore backup"), file)));
}
function thesisView(thesis) {
  const save = () => { if (!store.save(thesis)) toast("This browser could not save the change."); }, name = slug(thesis.company + "-evidence");
  const notes = h("textarea", { id: "notes", onchange: event => { thesis.notes = event.target.value; save(); toast("Notes saved."); } }, thesis.notes);
  const against = thesis.evidence.filter(item => item.stance === "contradicts").length, direct = thesis.evidence.filter(item => item.relationship === engine.RELATIONSHIP.direct.label).length;
  main.replaceChildren(h("div", { class: "stack" }, h("p", { class: "small" }, h("a", { href: url({ view: "workspace" }) }, "All theses")), h("h1", null, thesis.company), h("p", null, thesis.question), thesis.link?.startsWith("/research/?") && h("p", null, h("a", { href: thesis.link }, "Find more evidence")),
    h("div", { class: "actions" }, h("button", { class: "primary", onclick: () => download(name + ".xlsx", workbook(thesis), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") }, "Download Excel"), h("button", { onclick: () => download(name + ".md", toMarkdown(thesis), "text/markdown") }, "Download summary"), h("button", { onclick: () => download(name + "-assumptions.csv", toCSV(matrixRows(thesis)), "text/csv") }, "Download assumption table (CSV)"), h("button", { onclick: () => download(name + ".csv", toCSV(evidenceRows(thesis)), "text/csv") }, "Download all evidence (CSV)"),
      h("button", { onclick: () => { if (confirm("Delete this thesis and its evidence?")) { store.remove(thesis.id); go({ view: "workspace" }); } } }, "Delete")),
    thesis.evidence.length > 0 && !against && h("p", { class: "notice" }, "No contradicting evidence is recorded. Look for some before relying on this thesis."), thesis.evidence.length > 0 && !direct && h("p", { class: "notice" }, "None of this evidence measures the company directly.")),
  assumptionsSection(thesis, save),
  h("section", { class: "section" }, h("h2", null, "Evidence"), thesis.evidence.length ? table("Evidence recorded", ["Observation", "Assumption and implication", "Reading", "Relationship", "Cannot show", "Source", ""], thesis.evidence.map(item => [[item.observation, item.note && h("p", { class: "small muted" }, item.note)],
    [h("select", { "aria-label": "Assumption for " + item.observation, onchange: event => { item.assumption = event.target.value; save(); thesisView(thesis); } }, h("option", { value: "" }, "Not assigned"), (thesis.assumptions ?? []).map(row => h("option", { value: row.id, selected: row.id === item.assumption }, row.text.length > 60 ? row.text.slice(0, 57) + "…" : row.text))),
      h("textarea", { class: "short", "aria-label": "Implication of " + item.observation, placeholder: "What does it imply?", onchange: event => { item.implication = event.target.value.trim(); save(); } }, item.implication ?? "")],
    h("select", { "aria-label": "Reading for " + item.dataset, onchange: event => { item.stance = event.target.value; save(); thesisView(thesis); } }, Object.entries(STANCE).map(([value, text]) => h("option", { value, selected: value === item.stance }, text))), item.relationship, item.cannot, [outside(item.provider, item.url), h("div", { class: "small muted" }, "Retrieved " + date(item.retrieved))],
    h("button", { class: "quiet", "aria-label": "Remove " + item.observation, onclick: () => { thesis.evidence = thesis.evidence.filter(other => other.id !== item.id); save(); thesisView(thesis); } }, "Remove")])) : h("p", null, "No evidence left in this thesis.")),
  h("section", { class: "section" }, h("label", { for: "unresolved" }, "Unresolved questions, one per line"), h("textarea", { id: "unresolved", onchange: event => { thesis.unresolved = event.target.value; save(); toast("Saved."); } }, thesis.unresolved ?? "")),
  h("section", { class: "section" }, h("label", { for: "notes" }, "Notes"), notes));
}
function assumptionsSection(thesis, save) {
  const box = h("input", { id: "new-assumption", maxlength: 300, placeholder: "e.g. Ships served grow 5% a year" }), rows = thesis.assumptions ?? [];
  return h("section", { class: "section" }, h("h2", null, "Assumptions"), h("p", { class: "muted" }, "List what the thesis depends on, then attach evidence to each one below."), rows.map(row => {
    const held = thesis.evidence.filter(item => item.assumption === row.id), count = stance => held.filter(item => item.stance === stance).length;
    return h("article", { class: "dataset" }, h("div", null, h("h4", null, row.text), h("p", { class: "small" }, held.length ? `${count("supports")} supporting, ${count("contradicts")} contradicting, ${count("inconclusive")} inconclusive.` : "No evidence attached yet."), row.supports && h("p", { class: "small muted" }, "Supports it: " + row.supports), row.contradicts && h("p", { class: "small muted" }, "Contradicts it: " + row.contradicts),
      row.sources?.length > 0 && h("ul", { class: "plain small" }, row.sources.map(item => h("li", null, item.id ? h("a", { href: url({ view: "dataset", id: item.id }) }, item.name) : /^https:/.test(item.url) ? outside(item.name, item.url) : item.name, ` (${item.tier})`)))),
    h("div", { class: "reading small" }, h("button", { class: "quiet", "aria-label": "Remove assumption " + row.text, onclick: () => { thesis.assumptions = rows.filter(item => item.id !== row.id); save(); thesisView(thesis); } }, "Remove")));
  }), h("form", { class: "controls", onsubmit: event => { event.preventDefault(); const text = box.value.trim(); if (!text) return; thesis.assumptions = [...rows, { id: newId(), text }]; save(); thesisView(thesis); } }, h("div", { class: "grow" }, h("label", { for: "new-assumption" }, "Add an assumption"), box), h("button", null, "Add")));
}

function methodView() {
  document.title = "Method · Quartermark";
  const block = (title, ...content) => h("section", { class: "section" }, h("h2", null, title), content), counts = registry.datasets.filter(item => item.snapshot);
  main.replaceChildren(h("div", { class: "stack" }, h("h1", null, "Method"), h("p", null, "How Quartermark reads a question, picks datasets and calculates figures.")),
    block("Reading the question", h("p", null, `Words in your question are matched to ${registry.drivers.length} operating drivers. “A or B” questions are split into competing explanations. The same question always gives the same answer. This matching does not use AI, so unusual wording can be missed.`)),
    block("AI assistant", h("p", null, "The assistant is a language model that can only look things up through fixed tools: filed statements, ratio history, releases, ownership, peers, registered datasets and a public data catalogue. It chooses what to read. It does not supply figures."), h("ul", { class: "plain" }, ["Every figure in an answer is matched by code to a fact it cites. If one does not match, the assistant gets one chance to correct it. After that the statement is left out and you are told.", "Arithmetic is done by code, never by the model.", "Matching shows that a figure is real. It does not show that the reasoning is right, so check the cited facts.", "Datasets it names without looking them up are labelled unverified.", "Text from filings and catalogues is treated as data. Instructions inside it are not followed."].map(text => h("li", null, text))), h("p", null, assistant.enabled ? "Questions are sent to an AI provider through a server that holds the key and enforces a spending cap. Answers are not stored, except answers to the built-in examples, which are kept for a day." : "The assistant is not switched on for this site yet.")),
    block("Choosing an industry", h("p", null, `The company’s SEC industry code selects one of ${registry.industries.length} templates. SEC codes can be broad or dated, so you can change the template on any company page. Drivers for the company’s own end markets are added from its economic profile.`)),
    block("Debt and enterprise value", h("p", null, "Total debt is accepted only when the filing states it, or states every part of it. Otherwise it is shown as partial or not found, and enterprise value is not calculated until you supply a figure. A confirmed zero is labelled separately from a missing figure.")),
    block("Peers", h("p", null, "Peers share business model, customers, end markets, products and revenue drivers. Rare features count for more. Similar margins, capital intensity and growth raise the ranking slightly. Industry codes are not used. Many profiles are AI drafts, marked as such, until a 10-K reading replaces them.")),
    block("Insider dates", h("p", null, "The traded date is when the transaction took place. The filed date is when SEC received the report, usually within two business days. Both are shown, with the date the filing list was last checked.")),
    block("Three kinds of evidence", h("dl", null, Object.values(engine.RELATIONSHIP).map(item => [h("dt", null, item.label), h("dd", null, item.help)]))),
    block("Suitability", h("p", null, "Eight factors are judged strong, adequate or weak by fixed rules, each with its reason. They are not added into a score, because the weights would be arbitrary."), table("Rules", ["Factor", "Strong", "Adequate", "Weak"], [["Relevance", "Direct measure", "Indirect proxy", "Context only"], ["Source credibility", "Official source or company filing", "Industry body", "Your own upload"], ["Granularity", "Company", "Product or state", "National"], ["Timeliness", "Available within 60 days of period start", "Within 150 days", "Later, or overdue"], ["Historical depth", "5 years held", "2 years held", "Less"], ["Reproducibility", "Data held and downloadable", "File or API at source", "Web page only"], ["Comparability", "Not awarded", "Direct measure, definitions may differ", "Proxy or context"], ["Access and licence", "Free, no key, reusable", "Free with a key, or unclear terms", "Restricted"]])),
    block("Data labels", h("dl", null, [["Automatically refreshed", "Collected by a scheduled job. Not real-time."], ["Cached", "Collected or imported by a manually run job."], ["Overdue", "A newer period should have been published and collected by now."], ["Manually uploaded", "Added by you in this browser and not checked."], ["Verified to exist", "The publisher’s page was opened, or found on its own site. No data is held."], ["Unverified", "Listed for its relevance. The link has not been confirmed."]].map(([a, b]) => [h("dt", null, a), h("dd", null, b)])), h("p", null, `Nothing here is live or real-time, and no demonstration data is used. ${counts.length} of ${registry.datasets.length} datasets have data. Site built ${date(registry.built_at)}.`)),
    block("Calculations", h("ul", { class: "plain" }, ["Year-on-year compares the same period a year earlier. Rates and ratios are shown as a change in points.", "Missing periods stay missing. Nothing is interpolated or forecast.", "Panels publish a quarter only when every member has reported.", "A company inside a panel is removed before it is compared with that panel.", "Series on different scales are drawn in separate charts, never on two axes."].map(text => h("li", null, text)))));
}

// ---------- routing ----------
async function route() {
  const current = ++generation, params = new URLSearchParams(location.search), view = params.get("view") ?? (params.get("cik") || params.get("industry") || params.get("name") ? "company" : "home");
  document.querySelectorAll("[data-nav]").forEach(el => el.toggleAttribute("aria-current", el.dataset.nav === ({ dataset: "datasets", company: "research", home: "research" }[view] ?? view)));
  document.title = "Research · Quartermark";
  try {
    if (view === "company") await companyView(params, current);
    else if (view === "dataset") await datasetView(params, current);
    else ({ datasets: datasetsView, workspace: workspaceView, method: methodView }[view] ?? homeView)(params);
  } catch (error) {
    if (current !== generation) return;
    console.error(error);
    main.replaceChildren(h("div", { class: "stack" }, h("h1", null, "This page could not be shown"), h("p", null, "Reload to try again.")));
  }
  if (current === generation) scrollTo(0, 0);
}
document.addEventListener("click", event => {
  const link = event.target.closest("a[href^='/research/']");
  if (!link || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target) return;
  event.preventDefault();
  history.pushState(null, "", link.href);
  route().then(() => main.focus({ preventScroll: true }));
});
addEventListener("popstate", route);
Promise.all([getJSON("registry.json"), getJSON("/search/index.json"), getJSON("config.json").catch(() => ({}))]).then(([a, b, config]) => { registry = a; index = b; panels = createPanels({ h, table, date, amount, outside, tag, toast, storage, getJSON, registry, index, titleCase, download, toCSV, slug, record, addNote, url, companyPicker, loader: () => loader }); loader = createLoader({ getJSON, registry, index, tagsFor: panels.tagsFor });
  assistant = createAssistant({ h, date, outside, tag, toast, url, getJSON, registry, index, loader, endpoint: config.assistant ?? null, savedPeers: panels.savedPeers, tagsFor: panels.tagsFor, saveClaims, savePlan, examples: EXAMPLES }); return route(); })
  .catch(() => main.replaceChildren(h("p", { role: "alert" }, "Quartermark could not load its data. Reload to try again.")));
