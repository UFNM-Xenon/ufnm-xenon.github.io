"use strict";

const $ = (id) => document.getElementById(id);
const tabs = Array.from(document.querySelectorAll("[role=tab]"));
const state = {track: "cms", cms: "UNH", nj: "DKNG", tw: "comparison", metric: "igaming", range: "24"};
const trackerIds = {cms: "ma", nj: "nj", tw: "taiwan"};
const integer = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", {notation: "compact", maximumFractionDigits: 2});
const periodLabel = new Intl.DateTimeFormat("en-US", {month: "short", year: "numeric", timeZone: "UTC"});
let data;

function el(tag, content, attrs = {}) {
  const node = document.createElement(tag);
  if (content !== null) node.textContent = content;
  Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
  return node;
}

function month(period) {
  return periodLabel.format(new Date(period + "-01T00:00:00Z"));
}

function utc(stamp) {
  return new Date(stamp).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

function format(value, unit) {
  return (unit === "usd" ? "$" : unit === "twd" ? "NT$" : "") + compact.format(value);
}

function percent(value) {
  return (value > 0 ? "+" : "") + value.toFixed(1) + "%";
}

function yoy(point, points) {
  const prior = point.prior_year ?? points.find((p) => p.period === (Number(point.period.slice(0, 4)) - 1) + point.period.slice(4))?.value;
  return prior > 0 ? 100 * (point.value / prior - 1) : null;
}

function series(name) {
  return data.series[name] || [];
}

function selectFromHash() {
  const track = Object.keys(trackerIds).find((key) => window.location.hash === "#" + trackerIds[key]);
  if (track) state.track = track;
}

function headline(track, kicker, ident, unit, description) {
  const points = series(ident);
  const latest = points.at(-1);
  const change = latest ? yoy(latest, points) : null;
  const card = el("a", null, {class: "headline", href: "#" + trackerIds[track]});
  card.append(el("span", kicker, {class: "eyebrow"}), el("strong", latest ? format(latest.value, unit) : "Not yet captured"));
  if (latest) card.append(el("small", description + " · " + month(latest.period) + (change === null ? "" : " · " + percent(change) + " YoY")));
  card.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    state.track = track;
    if (track === "nj") {
      state.nj = "DKNG";
      state.metric = "igaming";
    }
    if (track === "cms") state.cms = "UNH";
    if (track === "tw") state.tw = "comparison";
    render();
  });
  return card;
}

function control(label, choices, field) {
  const wrapper = el("label", label);
  const select = el("select", null);
  Object.entries(choices).forEach(([value, name]) => {
    const option = el("option", name, {value});
    option.selected = value === state[field];
    select.append(option);
  });
  select.addEventListener("change", () => {
    state[field] = select.value;
    render();
    $("controls").querySelector(`[data-field="${field}"]`)?.focus();
  });
  select.dataset.field = field;
  wrapper.append(select);
  return wrapper;
}

function svgEl(tag, attrs, label) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
  if (label) node.textContent = label;
  return node;
}

function monthNumber(period) {
  const [year, number] = period.split("-").map(Number);
  return year * 12 + number - 1;
}

function lineChart(points, unit, title) {
  if (!points.length) return el("p", "No archived observations for this selection.", {class: "chart-notes"});
  const mobile = window.matchMedia("(max-width: 660px)").matches;
  const width = mobile ? 440 : 920, height = mobile ? 216 : 265;
  const left = 60, top = 16, right = width - 28, base = height - 33;
  const first = monthNumber(points[0].period), last = monthNumber(points.at(-1).period);
  const values = points.map((p) => p.value);
  const min = Math.min(...values), max = Math.max(...values);
  const margin = Math.max((max - min) * .13, Math.abs(max) * .035, 1);
  const low = unit === "members" ? Math.max(0, min - margin) : Math.min(0, min - margin);
  const high = max + margin;
  const x = (p) => first === last ? (left + right) / 2 : left + (monthNumber(p.period) - first) * (right - left) / (last - first);
  const y = (v) => base - ((v - low) / (high - low)) * (base - top);
  const svg = svgEl("svg", {viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title});
  const defs = svgEl("defs", {});
  const gradient = svgEl("linearGradient", {id: "plot-fill", x1: 0, x2: 0, y1: 0, y2: 1});
  gradient.append(svgEl("stop", {offset: "0%", "stop-color": "#9bd7b3", "stop-opacity": ".59"}),
    svgEl("stop", {offset: "100%", "stop-color": "#eef8ef", "stop-opacity": ".45"}));
  defs.append(gradient);
  svg.append(defs);
  for (let i = 0; i < 5; i++) {
    const value = low + (high - low) * i / 4;
    svg.append(svgEl("line", {x1: left, x2: right, y1: y(value), y2: y(value), class: "plot-grid"}),
      svgEl("text", {x: left - 9, y: y(value) + 4, "text-anchor": "end"}, format(value, unit)));
  }
  const groups = [];
  points.forEach((point, i) => {
    if (!i || monthNumber(point.period) !== monthNumber(points[i - 1].period) + 1) groups.push([]);
    groups.at(-1).push(point);
  });
  groups.forEach((group) => {
    const path = group.map((p, i) => `${i ? "L" : "M"}${x(p)},${y(p.value)}`).join(" ");
    svg.append(svgEl("path", {d: `${path} L${x(group.at(-1))},${base} L${x(group[0])},${base} Z`, class: "plot-area"}),
      svgEl("path", {d: path, class: "plot-line"}));
    if (group.length === 1) svg.append(svgEl("circle", {cx: x(group[0]), cy: y(group[0].value), r: 4, class: "plot-point"}));
  });
  const count = Math.min(mobile ? 3 : 6, points.length);
  for (let i = 0; i < count; i++) {
    const point = points[Math.round(i * (points.length - 1) / Math.max(count - 1, 1))];
    svg.append(svgEl("text", {x: x(point), y: height - 8, "text-anchor": "middle"}, month(point.period)));
  }
  const recent = points.at(-1);
  const dot = svgEl("circle", {cx: x(recent), cy: y(recent.value), r: 5, class: "plot-point"});
  const unitLabel = {usd: "USD", twd: "TWD", members: "members"}[unit];
  dot.append(svgEl("title", {}, `${month(recent.period)}: ${integer.format(recent.value)} ${unitLabel}`));
  svg.append(dot);
  const details = el("details", null, {class: "plot-values"});
  const table = el("table", null);
  const head = table.createTHead().insertRow();
  head.append(el("th", "Period", {scope: "col"}), el("th", "Value (" + unitLabel + ")", {scope: "col"}));
  const body = table.createTBody();
  points.forEach((point) => {
    body.insertRow().append(el("th", month(point.period), {scope: "row"}), el("td", integer.format(point.value)));
  });
  table.createCaption().textContent = title;
  details.append(el("summary", "View plotted values"), table);
  const plot = document.createDocumentFragment();
  plot.append(svg, details);
  return plot;
}

function latestCard(name, p, unit, detail = "") {
  const card = el("article", null, {class: "latest-item"});
  card.append(el("h3", name));
  if (!p) {
    card.append(el("small", "Not yet captured"));
    return card;
  }
  card.append(el("strong", format(p.value, unit)), el("small", month(p.period) + (detail ? " · " + detail : "")),
    el("a", "Source release ↗", {href: p.url, title: "First captured " + utc(p.first_seen_at)}));
  return card;
}

function renderTaiwan() {
  const entries = Object.entries(data.companies.tw).map(([id, [name, linkage]]) => {
    const records = series("tw:" + id);
    return {name, linkage, point: records.at(-1)};
  });
  const chartMonth = entries.map((item) => item.point?.period).filter(Boolean).sort().at(-1);
  $("chart-source").textContent = "TAIWAN OPEN GOVERNMENT DATA · FORWARD ARCHIVE";
  $("controls").append(control("View", {comparison: "Latest YoY comparison", ...Object.fromEntries(
    Object.entries(data.companies.tw).map(([id, [name]]) => [id, name + " history"]))}, "tw"));
  $("latest").replaceChildren(...entries.map(({name, point, linkage}) => latestCard(name, point, "twd", linkage)));
  if (state.tw !== "comparison") {
    const name = data.companies.tw[state.tw][0];
    const title = name + " · monthly operating revenue";
    $("chart-title").textContent = title;
    $("chart").replaceChildren(lineChart(series("tw:" + state.tw), "twd", title));
    $("chart-notes").textContent = "Forward captures only. This chart grows as new months are archived; it does not backfill prior months.";
    return;
  }
  $("chart-title").textContent = "Supplier revenue growth" + (chartMonth ? " · " + month(chartMonth) : "");
  $("chart-notes").textContent = "Bars compare the latest captured month with the year-ago comparator in the same release. Links are research mappings, not estimated customer exposure.";
  const rows = entries.filter(({point}) => point && point.period === chartMonth).map(({name, point}) => ({name, delta: yoy(point, [])})).filter(({delta}) => delta !== null).sort((a, b) => b.delta - a.delta);
  const bars = el("div", null, {class: "bar-chart"});
  const scale = Math.max(1, ...rows.map((item) => Math.abs(item.delta)));
  rows.forEach(({name, delta}) => {
    const row = el("div", null, {class: "bar-row"});
    const track = el("div", null, {class: "bar-track", "aria-hidden": "true"});
    const size = Math.abs(delta) / scale * 50;
    track.append(el("div", null, {class: "bar-fill" + (delta < 0 ? " negative" : ""), style: `width:${size}%;left:${delta < 0 ? 50 - size : 50}%`}));
    row.append(el("strong", name), track, el("span", percent(delta), {class: "bar-amount"}));
    bars.append(row);
  });
  $("chart").replaceChildren(rows.length ? bars : el("p", "No comparable supplier observations yet.", {class: "chart-notes"}));
}

function render() {
  const {track, metric, range} = state;
  tabs.forEach((tab) => {
    const active = tab.dataset.track === track;
    tab.setAttribute("aria-selected", active);
    tab.tabIndex = active ? 0 : -1;
  });
  $("tracker-panel").setAttribute("aria-labelledby", trackerIds[track]);
  $("controls").replaceChildren();
  if (track === "tw") {
    renderTaiwan();
    return;
  }
  const isCMS = track === "cms";
  const prefix = isCMS ? "cms" : metric;
  const unit = isCMS ? "members" : "usd";
  const companies = data.companies[track];
  const ticker = state[track];
  const ranges = {"24": "Last 24 months", "12": "Last 12 months", all: "All history"};
  $("controls").append(control("Company", companies, track));
  if (!isCMS) $("controls").append(control("Measure", {igaming: "iGaming win", sports: "Sportsbook gross revenue"}, "metric"));
  $("controls").append(control("Window", ranges, "range"));
  const all = series(prefix + ":" + ticker);
  const latest = all.at(-1);
  const points = latest && range !== "all" ? all.filter((p) => monthNumber(p.period) > monthNumber(latest.period) - Number(range)) : all;
  const title = companies[ticker] + " · " + (isCMS ? "Medicare Advantage members" : metric === "igaming" ? "NJ iGaming win" : "NJ sportsbook gross revenue");
  $("chart-title").textContent = title;
  $("chart-source").textContent = isCMS ? "CMS · MONTHLY ENROLLMENT BY CONTRACT" : "NEW JERSEY DGE · MONTHLY BRAND TABLES";
  $("chart").replaceChildren(lineChart(points, unit, title));
  $("chart-notes").textContent = (isCMS ? "Published MA contract counts; not company-reported membership. Historical captures are not original release timestamps."
    : "New Jersey only. Uses mapped brand gross revenue, not operator-reported revenue." + (latest?.brands ? " Latest mapped brands: " + latest.brands.join(", ") + "." : ""));
  $("latest").replaceChildren(...Object.entries(companies).map(([id, name]) => {
    const records = series(prefix + ":" + id);
    const point = records.at(-1);
    const change = point ? yoy(point, records) : null;
    return latestCard(name, point, unit, change === null ? "" : percent(change) + " YoY");
  }));
}

function renderReceipts() {
  const timing = {"unverified": "Print timing not yet verified", "late": "Late · not a pre-release forecast", "pre-release": "Committed before print"};
  const items = data.receipts.map((receipt) => {
    const card = el("article", null, {class: "receipt"});
    const links = el("div", null, {class: "receipt-links"});
    links.append(el("a", "Download sealed payload ↓", {href: "./" + receipt.payload_path, download: ""}));
    if (receipt.public_mirror) links.append(el("a", "Public mirror commit ↗", {href: receipt.public_mirror.commit_url}));
    card.append(el("span", timing[receipt.timing] + " · " + month(receipt.target_period), {class: "eyebrow"}), el("h3", receipt.company),
      el("span", (receipt.unit === "USD" ? "$" : "") + integer.format(receipt.value) + (receipt.unit === "members" ? " members" : ""), {class: "forecast"}),
      el("p", receipt.target), el("p", receipt.method),
      el("div", "Original Git seal " + receipt.git_commit.slice(0, 10) + " · " + utc(receipt.git_committed_at), {class: "receipt-meta"}),
      el("code", "SHA-256 " + receipt.sha256, {class: "receipt-meta"}), links);
    if (receipt.target_release) links.append(el("a", "Target print ↗", {href: receipt.target_release.source_url}));
    return card;
  });
  $("receipt-grid").replaceChildren(...(items.length ? items : [el("p", "No committed forecasts in this snapshot.")]));
}

tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => {
    if (!data) return;
    state.track = tab.dataset.track;
    render();
  });
  tab.addEventListener("keydown", (event) => {
    const key = event.key;
    const next = key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length :
      key === "ArrowRight" ? (index + 1) % tabs.length : key === "Home" ? 0 : key === "End" ? tabs.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    tabs[next].click();
    tabs[next].focus();
  });
});

window.addEventListener("hashchange", () => {
  if (!data) return;
  selectFromHash();
  render();
});

fetch("./data.json").then((response) => {
  if (!response.ok) throw new Error("Snapshot unavailable");
  return response.json();
}).then((snapshot) => {
  data = snapshot;
  selectFromHash();
  if (data.snapshot_at) $("snapshot-date").textContent = "Archive updated " + utc(data.snapshot_at);
  $("headlines").append(headline("cms", "01 · MEDICARE ADVANTAGE", "cms:UNH", "members", "UnitedHealth members"),
    headline("nj", "02 · NEW JERSEY GAMING", "igaming:DKNG", "usd", "DraftKings mapped iGaming win"),
    headline("tw", "03 · TAIWAN SUPPLY CHAIN", "tw:2330", "twd", "TSMC monthly revenue"));
  render();
  renderReceipts();
}).catch(() => {
  $("load-error").hidden = false;
  $("chart-title").textContent = "Observations unavailable";
});
