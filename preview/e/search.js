const query = document.querySelector("#query");
const results = document.querySelector("#results");
const searchStatus = document.querySelector("#search-status");
const company = document.querySelector("#company");
const companyStatus = document.querySelector("#company-status");
const metrics = ["Revenue", "Operating income", "Net income", "Diluted EPS"];
const sections = ["Quarter", "Annual"];
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
let index;
let request = 0;

function elem(tag, value, className) {
  const el = document.createElement(tag);
  if (value !== undefined) el.textContent = value;
  if (className) el.className = className;
  return el;
}

function link(text, href) {
  const el = elem("a", text);
  el.href = /^\/components\/(?:company|receipts)\//.test(href) ? "/preview/e" + href : href;
  return el;
}

function date(value) {
  return dateFormat.format(new Date(value + "T00:00:00Z"));
}

function formatValue(value, unit, short = true) {
  const formatter = short && Math.abs(value) >= 100_000 && !unit.endsWith("/shares") ? compact : amount;
  return formatter.format(value) + " " + unit.replace("/shares", "/share");
}

function describe([ticker, , , exchange]) {
  return exchange ? ticker + " · " + exchange : ticker;
}

function normalize(value) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

async function getJSON(path, options) {
  const response = await fetch(path.startsWith("/") ? path : "/search/" + path, options);
  if (!response.ok) throw new Error("Company data request failed");
  return response.json();
}

async function activeEstimates(estimates) {
  if (!estimates?.length) return [];
  try {
    const scoreboard = await getJSON("/api/v1/scoreboard.json", { cache: "no-cache" });
    const active = new Set(scoreboard.receipts
      .filter(receipt => receipt.headline && receipt.status === "Pending" && receipt.estimate)
      .map(receipt => "/components/receipts/" + receipt.id + "/"));
    return estimates.filter(estimate => active.has(estimate.receipt));
  } catch {
    return [];
  }
}

function renderResults() {
  results.replaceChildren();
  results.hidden = true;
  const term = normalize(query.value);
  if (!term || !index) {
    if (index) searchStatus.textContent = "";
    return;
  }
  const terms = term.split(" ");
  const matches = new Map();
  for (const row of index) {
    const [ticker, name, cik] = row;
    const symbol = normalize(ticker);
    const title = normalize(name);
    const rank = symbol === term ? 0 : title === term ? 1 : symbol.startsWith(term) ? 2 :
      title.startsWith(term) ? 3 : terms.every(part => (title + " " + symbol).includes(part)) ? 4 : 5;
    if (rank < (matches.get(cik)?.rank ?? 5)) matches.set(cik, { row, rank });
  }
  const ranked = [...matches.values()];
  const hasExactTicker = ranked.some(match => match.rank === 0);
  const ordered = (hasExactTicker ? ranked.filter(match => match.rank < 4) : ranked)
    .sort((a, b) => a.rank - b.rank || a.row[1].localeCompare(b.row[1]));
  for (const { row } of ordered.slice(0, 10)) {
    const [ticker, name, cik] = row;
    const item = elem("li");
    const params = new URLSearchParams({ cik, ticker });
    item.append(link(name + " — " + describe(row), "?" + params));
    results.append(item);
  }
  results.hidden = !ordered.length;
  searchStatus.textContent = !ordered.length ? "No match in the SEC company ticker list." :
    ordered.length > 10 ? "Showing 10 of " + ordered.length + " matches. Refine your search to see more." :
    ordered.length + (ordered.length === 1 ? " match." : " matches.");
}

function filingLink(fact) {
  const [value, unit, concept, path] = fact;
  const el = link(formatValue(value, unit), "https://www.sec.gov" + path);
  el.title = formatValue(value, unit, false) + " · " + concept + " · Original filing";
  el.className = "amount";
  return el;
}

const revenueLabels = {
  Revenues: "Filer’s total line",
  Revenue: "Filer’s total line",
  RevenueFromContractWithCustomerExcludingAssessedTax: "Customer contracts, excluding tax",
  RevenueFromContractWithCustomerIncludingAssessedTax: "Customer contracts, including tax",
  RevenueFromContractsWithCustomers: "Customer contracts",
  SalesRevenueNet: "Net sales",
};

function appendFact(target, metric, fact) {
  target.append(filingLink(fact));
  if (metric === "Revenue") {
    const tag = fact[2].split(":")[1];
    target.append(elem("small", revenueLabels[tag] ?? tag, "revenue-concept"));
  }
}

function table(kind, rows) {
  const caption = kind === "Quarter" ? "Quarterly results" : "Annual results";
  const wrap = elem("div", undefined, "table-scroll");
  wrap.tabIndex = 0;
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", caption);
  const grid = elem("table");
  const head = grid.createTHead().insertRow();
  grid.createCaption().textContent = caption;
  for (const label of ["Period ended", ...metrics]) {
    const th = elem("th", label);
    th.scope = "col";
    head.append(th);
  }
  const body = grid.createTBody();
  for (const [end, data] of rows) {
    const row = body.insertRow();
    const th = elem("th", date(end));
    th.scope = "row";
    row.append(th);
    for (const metric of metrics) {
      const cell = row.insertCell();
      if (data[metric]) appendFact(cell, metric, data[metric]);
      else cell.textContent = "—";
    }
  }
  wrap.append(grid);
  return wrap;
}

function card(title) {
  const el = elem("section", undefined, "card");
  el.append(elem("h3", title));
  return el;
}

function renderCompany(data, cik, ticker, estimates) {
  const aliases = data.aliases.map(([symbol, name, exchange]) => [symbol, name, cik, exchange]);
  const chosen = aliases.find(row => row[0] === ticker) || aliases.find(row => row[3]) || aliases[0];
  const title = elem("h2", chosen[1]);
  title.id = "company-title";
  title.tabIndex = -1;
  const listing = elem("p", aliases.map(describe).join("  /  "), "listing");
  const cards = elem("div", undefined, "cards");
  const earnings = card("Next earnings date");
  const valid = data.earnings && data.earnings >= new Date().toISOString().slice(0, 10);
  if (valid) earnings.append(elem("strong", date(data.earnings) + " (estimated)"),
    elem("p", "Based on filing cadence; not a confirmed release date.", "note"));
  else earnings.append(elem("p", "No current estimate from SEC filing cadence.", "note"));
  if (valid && data.period) earnings.append(elem("p", "Expected period end: " + date(data.period), "note"));

  const baseline = card("Trend baseline");
  baseline.append(elem("p", "Same period last year", "note"));
  for (const kind of sections) {
    if (!data.baseline[kind]) continue;
    const [end, values] = data.baseline[kind];
    baseline.append(elem("h4", kind + " ended " + date(end)));
    const list = elem("ul");
    for (const metric of metrics) {
      if (!values[metric]) continue;
      const item = elem("li", metric + ": ");
      appendFact(item, metric, values[metric]);
      list.append(item);
    }
    baseline.append(list);
  }
  if (!Object.keys(data.baseline).length) baseline.append(elem("p", "No comparable reported period.", "note"));

  const early = operatingDataCard(data, estimates, cik);
  cards.append(earnings, baseline, early);
  company.replaceChildren(elem("p", "Company profile", "eyebrow"), title, listing, cards, elem("h3", "Reported KPI history"));
  if (Object.keys(data.history).length) {
    company.append(elem("p", "First reported values from original SEC periodic filings. Select a value to open its filing. A dash means no comparable tagged value.", "note"));
    for (const kind of sections) if (data.history[kind]) company.append(table(kind, data.history[kind]));
    company.append(elem("p", "Revenue labels identify the SEC concept used. A filer’s total line can include other income.", "note"));
  } else {
    company.append(elem("p", "No comparable KPI history in the supported SEC filings.", "note"));
  }
  company.hidden = false;
  document.title = chosen[1] + " · Quartermark · Preview E";
  title.focus({ preventScroll: true });
}

async function loadCompany() {
  const generation = ++request;
  const params = new URLSearchParams(location.search);
  const cik = params.get("cik");
  company.hidden = true;
  companyStatus.textContent = "";
  document.title = "Company search · Quartermark · Preview E";
  if (cik === null) return;
  if (!/^\d{10}$/.test(cik)) {
    companyStatus.textContent = "Company not found. Search by name or ticker above.";
    return;
  }
  companyStatus.textContent = "Loading company…";
  try {
    const shard = (Number(cik) % 256).toString(16).padStart(2, "0");
    const data = (await getJSON("data/" + shard + ".json"))[cik];
    const estimates = await activeEstimates(data?.estimates);
    if (generation !== request) return;
    companyStatus.textContent = "";
    if (data) renderCompany(data, cik, params.get("ticker"), estimates);
    else companyStatus.textContent = "Company not found. Search by name or ticker above.";
  } catch {
    if (generation === request) companyStatus.textContent = "Company data could not be loaded. Try again.";
  }
}

function selectCompany(selected) {
  history.pushState(null, "", selected.href);
  query.value = "";
  renderResults();
  loadCompany();
}

document.querySelector("#search-form").addEventListener("submit", event => {
  event.preventDefault();
  renderResults();
  const choices = results.querySelectorAll("a");
  const exact = [...choices].filter(choice => normalize(new URL(choice.href).searchParams.get("ticker")) === normalize(query.value));
  if (exact.length === 1 || choices.length === 1) selectCompany(exact[0] || choices[0]);
});
results.addEventListener("click", event => {
  const selected = event.target.closest("a");
  if (!selected || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  selectCompany(selected);
});
query.addEventListener("input", updateSearchQuery);
window.addEventListener("popstate", restoreSearch);
restoreSearch();
searchStatus.textContent = "Loading search index…";
getJSON("index.json").then(data => {
  index = data;
  renderResults();
}).catch(() => {
  searchStatus.textContent = "Search could not be loaded. Refresh to try again.";
});

const operatingCoverage = {"/components/company/alhc/": {"name": "Alignment", "measure": "monthly enrollment"}, "/components/company/cnc/": {"name": "Centene", "measure": "monthly enrollment"}, "/components/company/cvs/": {"name": "CVS / Aetna", "measure": "monthly enrollment"}, "/components/company/elv/": {"name": "Elevance", "measure": "monthly enrollment"}, "/components/company/hum/": {"name": "Humana", "measure": "monthly enrollment"}, "/components/company/unh/": {"name": "UnitedHealth", "measure": "monthly enrollment"}, "/components/company/czr/": {"name": "Caesars", "measure": "New Jersey gaming revenue"}, "/components/company/dkng/": {"name": "DraftKings", "measure": "New Jersey gaming revenue"}, "/components/company/flut/": {"name": "Flutter / FanDuel", "measure": "New Jersey gaming revenue"}, "/components/company/betmgm/": {"name": "BetMGM joint venture", "measure": "New Jersey gaming revenue"}, "sec:0001046179": {"name": "TSMC", "supplier": true}};
// Appended to the preview's SEC search bundle; canonical search stays untouched.
function operatingDataCard(data, estimates, cik) {
  const panel = card("Tracked operating data");
  const coverage = operatingCoverage[data.tracker] || operatingCoverage['sec:' + cik];
  if (coverage && coverage.supplier) {
    const attribution = elem('p');
    attribution.append(link('Source attribution and limits →', '/preview/e/taiwan/'));
    const download = link('Download published observations (JSON) →', '/components/data.json');
    download.download = 'quartermark-observations.json';
    panel.append(elem('p', coverage.name + '’s monthly supplier revenue observations are published in the data downloads. Forward captures only; not backtested. No timestamped call.', 'note'),
      download, attribution);
  } else if (coverage) {
    panel.append(elem("p", coverage.name + "’s " + coverage.measure + " is available.", "note"));
    const next = elem("p");
    next.append(link("Explore " + coverage.name + "’s " + coverage.measure + " →", data.tracker));
    panel.append(next);
    if (!estimates.length) panel.append(elem("p", "No timestamped call has been issued for this company. Source data alone is not a forecast.", "note"));
  } else {
    panel.append(elem("p", "No operating-data signal is published for this company. Reported SEC financials are available below where the filings contain supported data.", "note"));
    panel.append(link("Browse tracked companies →", "/preview/e/companies/"));
  }
  for (const estimate of estimates) {
    const label = estimate.receipt.includes('humana-ma') ? 'Pending CMS-based estimate' : estimate.receipt.includes('draftkings-nj') ? 'Pending NJ gross-revenue estimate' : 'Pending estimate';
    panel.append(elem('p', label, 'kind'),
      elem("strong", formatValue(estimate.value, estimate.unit, false)),
      elem("p", estimate.target + " · " + estimate.period),
      elem("p", estimate.kind + ' · not a reported result', "note"),
      link("Read the timestamped call →", estimate.receipt));
  }
  return panel;
}

// Keep the URL as the source of truth without adding an entry per keystroke.
function updateSearchQuery() {
  const url = new URL(location.href);
  if (query.value.trim()) url.searchParams.set('q', query.value);
  else url.searchParams.delete('q');
  history.replaceState(history.state, '', url);
  renderResults();
}

function restoreSearch() {
  query.value = new URLSearchParams(location.search).get("q") || "";
  renderResults();
  loadCompany();
}
