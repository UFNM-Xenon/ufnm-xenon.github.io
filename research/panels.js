// Company tabs beyond evidence: financials, disclosures, peers and data discovery. `ui` carries the shared helpers from app.js.
import * as fin from "./fundamentals.js";
import * as gaps from "./discrepancies.js";
import * as peering from "./peers.js";
import * as discovery from "./discovery.js";
import * as engine from "./engine.js";
import * as stats from "./stats.js";
import { searchCatalogue } from "./catalogue.js";

export const TABS = [["", "Evidence"], ["ask", "Ask the assistant"], ["financials", "Financials and valuation"], ["disclosures", "Insiders and disclosures"], ["peers", "Peers"], ["discover", "Find data"]];
const filed = "https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&owner=include&count=40";

// Small per-company choices kept in this browser.
export function shelf(storage, name) {
  const key = `quartermark.${name}.v1`;
  const all = () => { try { const saved = JSON.parse(storage.getItem(key) ?? "{}"); return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {}; } catch { return {}; } };
  return { get: (id, empty) => all()[id] ?? empty, set: (id, value) => { try { storage.setItem(key, JSON.stringify({ ...all(), [id]: value })); return true; } catch { return false; } } };
}

export function createPanels(ui) {
  const { h, table, date, amount, outside, tag, toast, storage, getJSON, registry, index, titleCase, download, toCSV, slug, record, url } = ui;
  const own = shelf(storage, "inputs"), figures = shelf(storage, "figures"), found = shelf(storage, "suggestions"), sets = new peering.PeerSets(storage);
  const shardOf = cik => (Number(cik) % 256).toString(16).padStart(2, "0");
  const field = (id, label, el, note) => h("div", null, h("label", { for: id }, label), (el.id = id, el), note && h("p", { class: "small muted" }, note));
  const percent = (value, unit) => value === null || value === undefined ? "n/a" : unit === "%" ? value.toFixed(1) + "%" : unit === "x" ? value.toFixed(1) + "x" : value.toFixed(1) + " days";
  const number = value => { const text = String(value).replace(/[,\s$%]/g, ""); return text && Number.isFinite(Number(text)) ? Number(text) : null; };
  const statementNote = company => company.file ? `Read from SEC on ${date(company.file.collected_at)}. Latest quarter ${date(company.model.columns.quarter[0])}.` :
    `From Quartermark’s last published statements, to ${date(company.model.columns.quarter[0])}. Debt checks are weaker here than for directly collected companies.`;

  // ---------- financials ----------
  const STATES = { stated: "In filing", zero: "Confirmed zero", none: "None", partial: "Partial", missing: "Not found", yours: "Your figure", calculated: "Calculated" };
  const LINES = { receivables: "receivables", inventory: "inventory", payables: "payables", revenue: "revenue", cost_of_revenue: "cost of revenue", current_debt: "debt due within a year", current_assets: "current assets", current_liabilities: "current liabilities" };

  async function financials(company, ctx, question) {
    if (!company.model) return h("p", { class: "notice" }, "No SEC statements are held for this company.");
    const root = h("div"), prices = company.cik && await getJSON(`/search/prices/${shardOf(company.cik)}.json`).catch(() => null);
    const draw = () => root.replaceChildren(valuationSection(company, prices, draw), growthSection(company, prices), assumptionSection(company, question), checksSection(company));
    draw();
    return root;
  }

  function priceOf(company, prices, mine) {
    if (mine.price > 0) return { value: mine.price, note: "Your price." };
    const moves = prices?.companies[company.cik]?.[company.ticker]?.moves ?? [], last = [...moves].sort((a, b) => b.date.localeCompare(a.date))[0];
    return last ? { value: last.price, note: `IEX, ${date(last.date)}. Not an official close.`, url: prices.terms_url, iex: true } : null;
  }

  function valuationSection(company, prices, draw) {
    const mine = own.get(company.cik, {}), price = priceOf(company, prices, mine), result = fin.valuation(company.model, price, mine);
    const priceBox = h("input", { inputmode: "decimal", value: mine.price ?? "", placeholder: price?.iex ? String(price.value) : "USD" }), debtBox = h("input", { inputmode: "decimal", value: mine.debt === undefined ? "" : mine.debt / 1e6, placeholder: "USD millions" });
    const money = row => row.value === null ? "n/a" : (row.state === "partial" ? "At least " : "") + (row.id === "price" ? "USD " + row.value.toFixed(2) : row.id === "shares" ? amount(row.value, "shares") : amount(row.value, "USD"));
    return h("section", { class: "section" }, h("h2", null, "Enterprise value"), h("p", { class: "small muted" }, statementNote(company)),
      result.ev === null ? h("p", { class: "notice" }, h("strong", null, "Not calculated. "), result.blocked.join(". ") + ". Missing figures are never treated as zero.") :
        h("p", null, `Enterprise value is about ${amount(result.ev, "USD")}${mine.debt === undefined ? "" : ", using your debt figure"}.`),
      table(`Inputs at ${date(result.end)}`, ["Item", "Value", "Status", "Basis"], result.rows.map(row => [row.sign < 0 ? "Less: " + row.name.toLowerCase() : row.name, money(row), h("span", { class: "state " + row.state }, row.id === "price" && row.state === "stated" ? "Quoted" : STATES[row.state]), [row.note, " ", row.url && outside(row.id === "price" ? "Terms" : "Filing", row.url)]]), [1]),
      result.leases && h("p", { class: "small muted" }, `Operating lease liabilities of ${amount(result.leases.value, "USD")} are left out of enterprise value.`),
      result.ev !== null && table("Multiples, last four quarters", ["Measure", "Value"], result.multiples.map(([name, value, unit]) => [name, percent(value, unit)]), [1]),
      result.ev !== null && h("p", { class: "small muted" }, "EBITDA is operating income plus depreciation and amortisation, not the company’s adjusted figure. Shares exclude options and other dilution."),
      h("form", { class: "panel form", onsubmit: event => {
        event.preventDefault();
        const next = {}, debt = number(debtBox.value), value = number(priceBox.value);
        if (debtBox.value.trim() && !(debt >= 0) || priceBox.value.trim() && !(value > 0)) return toast("Enter plain numbers.");
        if (debt !== null) next.debt = debt * 1e6;
        if (value !== null) next.price = value;
        own.set(company.cik, next); draw();
      } }, field("own-price", "Your share price (USD)", priceBox), field("own-debt", "Your total debt (USD millions)", debtBox, "Used instead of the figure above and labelled as yours."), h("div", { class: "full" }, h("button", null, "Recalculate"))),
      price?.iex && h("p", { class: "small muted" }, prices.attribution + " " + prices.market_scope + " ", outside("IEX terms", prices.terms_url)));
  }

  // The analyst's own exit assumptions, solved for the growth that today's enterprise value needs.
  function growthSection(company, prices) {
    const mine = own.get(company.cik, {}), { ev, multiples } = fin.valuation(company.model, priceOf(company, prices, mine), mine);
    if (ev === null) return "";
    const margin = fin.benchmark(company.model, "ebitda_margin").ttm.value, current = multiples[1][1], past = fin.benchmark(company.model, "revenue_growth"), usable = margin > 0 && current > 0, start = (value, digits = 1) => value === null || value === undefined ? "" : Number(value.toFixed(digits));
    const basis = h("select", null, h("option", { value: "ebitda", selected: usable }, "EBITDA"), h("option", { value: "revenue", selected: !usable }, "Revenue")), boxes = { multiple: h("input", { inputmode: "decimal", value: start(usable ? current : multiples[0][1]) }), margin: h("input", { inputmode: "decimal", value: start(margin) }), years: h("input", { inputmode: "numeric", value: 5 }), required: h("input", { inputmode: "decimal", value: 10 }) }, out = h("div", { class: "stack" });
    const draw = () => {
      const result = fin.impliedGrowth(company.model, ev, { basis: basis.value, ...Object.fromEntries(Object.entries(boxes).map(([key, box]) => [key, number(box.value)])) }), signed = value => (value < 0 ? "−" : "") + Math.abs(value).toFixed(1) + "%";
      boxes.margin.disabled = basis.value === "revenue";
      out.replaceChildren(...(result ? [result.unchanged ? h("p", { class: "notice" }, h("strong", null, "Enter your own exit multiple or margin. "), `With today’s multiple and margin, the answer is about the required return (${signed(result.growth)}) for any company, so it tells you nothing yet.`) : h("p", null, h("strong", null, `Revenue would need to grow ${signed(result.growth)} a year`), `, from ${amount(result.revenue.value, "USD")} to ${amount(result.future, "USD")}. `, past.summary && `Reported growth ranged from ${signed(past.summary.low)} to ${signed(past.summary.high)} over ${past.count} years, median ${signed(past.summary.median)}.`), result.unchanged && past.summary && h("p", null, `Reported growth ranged from ${signed(past.summary.low)} to ${signed(past.summary.high)} over ${past.count} years, median ${signed(past.summary.median)}.`),
        table("If one input changes", ["Change", "Growth needed a year"], result.tests.map(([name, value]) => [name, signed(value)]), [1])] : [h("p", { class: "notice" }, "Those inputs do not give a result. Use positive numbers, and 1 to 15 years.")]));
    };
    for (const box of [basis, ...Object.values(boxes)]) box.addEventListener("input", draw);
    draw();
    return h("section", { class: "section" }, h("h2", null, "Growth the price needs"), h("p", { class: "muted" }, "Set your own exit assumptions. They start from today’s multiple and margin."),
      h("div", { class: "controls fields" }, field("exit-basis", "Exit multiple of", basis), field("exit-multiple", "Multiple (x)", boxes.multiple), field("exit-margin", "EBITDA margin (%)", boxes.margin), field("exit-years", "Years", boxes.years), field("exit-return", "Required return (%)", boxes.required)), out,
      h("p", { class: "small muted" }, "Enterprise value grown at the required return, divided by multiple × margin. Cash paid out along the way is ignored, which overstates the growth needed for companies that return a lot of cash. Not a forecast or price target."));
  }

  function assumptionSection(company, question) {
    const results = fin.RATIOS.map(ratio => fin.benchmark(company.model, ratio.id)), usable = results.filter(item => item.summary), out = h("div", { class: "stack" });
    const pick = h("select", null, [...new Set(fin.RATIOS.map(item => item.group))].map(group => h("optgroup", { label: group }, results.filter(item => item.ratio.group === group).map(item => h("option", { value: item.ratio.id, disabled: !item.summary && item.ttm.value === null }, item.ratio.name)))));
    const box = h("input", { inputmode: "decimal", placeholder: "e.g. 8" });
    pick.value = (usable[0] ?? results[0]).ratio.id;
    const draw = () => {
      const result = results.find(item => item.ratio.id === pick.value), { ratio } = result, value = number(box.value), place = value === null ? null : fin.placeAssumption(result, value), shown = item => percent(item, ratio.unit);
      const rows = [...result.years, { ...result.ttm, ttm: true }], sum = result.summary;
      const reading = place && `${shown(value)} is ${place.inside ? "inside" : place.side + " the"} ${place.inside ? "the " : ""}${result.count}-year range of ${shown(sum.low)} to ${shown(sum.high)}. The median is ${shown(sum.median)} and the latest year is ${shown(sum.latest)}.`;
      out.replaceChildren(...[h("p", null, h("strong", null, ratio.formula + ". "), ratio.note),
        sum ? h("p", null, reading ?? `${result.count} ${result.count === 1 ? "year" : "years"} available: ${shown(sum.low)} to ${shown(sum.high)}, median ${shown(sum.median)}.`) : h("p", { class: "notice" }, "No year has all the inputs."),
        place && !place.enough && h("p", { class: "small muted" }, "Fewer than three years, so the range is weak support."),
        table(ratio.name + " and its inputs", ["Period", "Ratio", "Inputs as filed"], rows.map(row => [row.ttm ? `Four quarters to ${date(row.end)}` : `Year to ${date(row.end)}`, shown(row.value),
          [row.inputs.map((cell, i) => [i ? "; " : "", outside(`${cell.label} ${amount(cell.value, cell.unit)}`, cell.url)]), row.missing.length > 0 && h("div", { class: "small muted" }, "Missing: " + row.missing.map(key => LINES[key] ?? key.replaceAll("_", " ")).join(", "))]]), [1]),
        h("div", { class: "actions" }, sum && h("button", { onclick: () => {
          const latest = result.years.filter(row => row.value !== null).at(-1), known = result.years.filter(row => row.value !== null);
          record(company, question, { observation: `${ratio.name}: ${reading ?? `${shown(sum.low)} to ${shown(sum.high)} over ${result.count} years, median ${shown(sum.median)}`}`.replace(/\.?$/, "."), driver: "Model assumption", relationship: "Direct measure", dataset: "Company statements", provider: "SEC filing", url: latest.inputs[0]?.url ?? "", period: latest.end,
            cannot: "Whether the ratio will hold in future.", limitations: ratio.formula + ". " + ratio.note, data: { series: ratio.name, unit: ratio.unit, rows: known.map(row => [row.end, Number(row.value.toFixed(4)), row.inputs[0]?.url ?? ""]) } });
        } }, "Save to workspace"),
        h("button", { onclick: () => download(slug(company.ticker + "-" + ratio.name) + ".csv", toCSV([["Period end", "Basis", ratio.name, "Unit", "Input", "Value", "Input unit", "XBRL concept", "Filing"], ...rows.flatMap(row => row.inputs.map(cell => [row.end, row.ttm ? "Last four quarters" : "Fiscal year", row.value, ratio.unit, cell.label, cell.value, cell.unit, cell.concept, cell.url]))]), "text/csv") }, "Download CSV"))].filter(Boolean));
    };
    pick.addEventListener("change", draw); box.addEventListener("input", draw); draw();
    return h("section", { class: "section" }, h("h2", null, "Check a model assumption"), h("p", { class: "muted" }, "Compare your assumption with what the company has reported."),
      h("div", { class: "controls" }, field("ratio", "Metric", pick), field("assumption", "Your assumption", box)), out);
  }

  function checksSection(company) {
    const rows = fin.coverage(company.model), balance = fin.balanceCheck(company.model), cash = fin.cashCheck(company.model), missing = rows.filter(row => row.state === "missing"), short = fin.costGap(company.model);
    return h("section", { class: "section" }, h("h2", null, "Statement checks"),
      h("ul", { class: "plain" }, h("li", null, balance.state === "unknown" ? `The balance sheet could not be checked. Not found: ${balance.missing.join(", ").toLowerCase()}.` : balance.state === "differs" ? `Assets differ from liabilities plus equity by ${amount(balance.difference, "USD")}. An item is missing or tagged differently.` : "Assets equal liabilities plus equity."),
        h("li", null, cash ? `In the year to ${date(cash.period)}, cash flows and the change in cash differ by ${amount(cash.difference, "USD")}. Exchange rates and restricted cash usually explain this.` : "Cash flows could not be compared with the change in cash."),
        short && h("li", null, `In the year to ${date(short.end)}, ${amount(short.value, "USD")} of costs (${short.share.toFixed(0)}% of revenue) are in lines not held here. Cost of revenue below is therefore not the full cost of what was sold.`),
        h("li", null, missing.length ? `Not found in the latest quarter: ${missing.map(row => row.name.toLowerCase()).join(", ")}. This means not tagged in a form read here, not zero.` : "All main lines were found in the latest quarter.")),
      h("details", null, h("summary", null, "Latest quarter, line by line"), table("Main lines", ["Line", "Value", "Status", "XBRL concept"], rows.map(row => [row.name, row.cell ? amount(row.cell.value, row.cell.unit) : "n/a", h("span", { class: "state " + row.state }, STATES[row.state]), row.cell ? [row.cell.concept + " ", outside("Filing", row.cell.url)] : ""]), [1])));
  }

  // ---------- disclosures ----------
  const CODES = { P: "Bought", S: "Sold", A: "Award", M: "Option exercised", F: "Withheld for tax", G: "Gift", D: "Returned to company", C: "Converted", J: "Other", X: "Option exercised", I: "Plan transaction", V: "Early report" };

  async function disclosures(company, ctx, question) {
    if (!company.cik) return h("p", { class: "notice" }, "Choose an SEC-registered company to see its filings.");
    const root = h("div"), ownership = await getJSON(`/search/ownership/${shardOf(company.cik)}.json`).catch(() => null);
    const draw = () => root.replaceChildren(insiderSection(company, ownership?.companies[company.cik]?.insiders ?? null), holderSection(company, ownership?.companies[company.cik]?.institutions?.[company.ticker]), ...figureSections(company, question, draw));
    draw();
    return root;
  }

  function insiderSection(company, published) {
    const file = company.file, data = file?.insiders ?? published, rows = data?.rows ?? [], latest = list => list.filter(Boolean).sort().at(-1) ?? null;
    const readTo = file?.insiders ? file.insiders.checked_at.slice(0, 10) : published?.through ?? null, unread = file && !file.insiders ? file.insider_filings.filter(item => !readTo || item.filed > readTo) : (file?.insiders?.unread ?? []).map(item => ({ form: "4", url: item })), planned = file ? file.insider_filings.filter(item => item.form.startsWith("144")) : [];
    const forms = unread.filter(item => item.form.startsWith("4")), age = readTo ? Math.round((Date.now() - Date.parse(readTo)) / 864e5) : null, search = `${filed}&CIK=${company.cik}&type=4`;
    return h("section", { class: "section" }, h("h2", null, "Insider transactions"),
      h("dl", null, h("dt", null, "SEC filing list checked"), h("dd", null, file ? date(file.insiders?.checked_at ?? file.collected_at) : "Not checked for this company"),
        h("dt", null, "Transactions read for filings to"), h("dd", null, readTo ? date(readTo) : "None read"), h("dt", null, "Latest transaction held"), h("dd", null, latest(rows.map(row => row.date)) ? date(latest(rows.map(row => row.date))) : "None"),
        h("dt", null, "Latest filing held"), h("dd", null, latest(rows.map(row => row.filed)) ? date(latest(rows.map(row => row.filed))) : "None")),
      forms.length > 0 && h("p", { class: "notice" }, `${forms.length} later Form 4 ${forms.length === 1 ? "filing has" : "filings have"} not been read, so the totals below are incomplete. Open them from the list.`),
      !file && age > 45 && h("p", { class: "notice" }, `Transactions here stop at ${date(readTo)}. Later filings are not listed for this company. `, outside("Check SEC", search)),
      forms.length > 0 && h("details", { open: true }, h("summary", null, "Form 4 filings not yet read"), table("Later Form 4 filings", ["Filed", "Transaction date", "Form", ""], forms.map(item => [item.filed ? date(item.filed) : "n/a", item.period ? date(item.period) : "n/a", item.form, outside("Open filing", item.url)]))),
      data && h("p", null, `Open-market trades since ${date(data.since)}: ${data.buys.trades} ${data.buys.trades === 1 ? "purchase" : "purchases"} (${amount(data.buys.value, "USD")}) and ${data.sells.trades} ${data.sells.trades === 1 ? "sale" : "sales"} (${amount(data.sells.value, "USD")}). `, h("span", { class: "muted" }, "Awards, option exercises and tax withholding are excluded.")),
      rows.length ? table("Transactions read, latest first", ["Traded", "Filed", "Person", "Type", "Shares", "Price", "Value", ""], rows.map(row => [date(row.date), date(row.filed), [titleCase(row.owner), h("div", { class: "small muted" }, row.role)], [CODES[row.code] ?? `Code ${row.code}`, row.plan && h("div", { class: "small muted" }, "Pre-set plan (10b5-1)")], amount(row.shares, "shares"),
        row.price ? "USD " + row.price.toFixed(2) : "n/a", row.price ? amount(row.price * row.shares, "USD") : "n/a", outside("Filing", row.url)]), [4, 5, 6]) : h("p", null, "No transactions are held. ", outside("Check SEC", search)),
      planned.length > 0 && h("details", null, h("summary", null, `${planned.length} notices of planned sales (Form 144) in the past year`), h("p", { class: "small muted" }, "A Form 144 says an insider intends to sell. It does not show that a sale took place."), table("Form 144 notices", ["Filed", "Form", ""], planned.map(item => [date(item.filed), item.form, outside("Open filing", item.url)]))));
  }

  function holderSection(company, fund) {
    if (!fund) return h("section", { class: "section" }, h("h2", null, "Institutional holders"), h("p", null, "No Form 13F holdings are held for this ticker."));
    const change = (now, before) => before > 0 ? ((now / before - 1) * 100).toFixed(1) + "%" : "New";
    return h("section", { class: "section" }, h("h2", null, "Institutional holders"), h("p", null, `${fund.holders.toLocaleString("en-US")} managers reported ${amount(fund.shares, "shares")} at ${date(fund.period)}. A quarter earlier it was ${fund.prior_holders?.toLocaleString("en-US") ?? "n/a"} managers and ${fund.prior_shares ? amount(fund.prior_shares, "shares") : "n/a"}.`),
      table("Largest reported holders", ["Manager", "Shares", "Change in quarter", ""], fund.top.slice(0, 10).map(row => [titleCase(row.manager), amount(row.shares, "shares"), change(row.shares, row.prior_shares), outside("Filing", row.url)]), [1, 2]),
      h("p", { class: "small muted" }, "From Form 13F, filed up to 45 days after quarter end. It leaves out short positions, smaller managers and most non-US managers."));
  }

  function figureSections(company, question, draw) {
    const releases = company.file?.releases.length ? company.file.releases : company.release ? [company.release] : [], rows = gaps.operatingRows(releases, company.model?.columns.annual[0]);
    const mine = figures.get(company.cik, []), all = [...gaps.countFigures(rows), ...(company.file?.quoted ?? []), ...mine.map(item => ({ ...item, own: true }))], groups = gaps.compare(all);
    return [discrepancySection(company, question, groups, mine, draw), metricSection(releases, rows)];
  }

  function side(figure) {
    return h("div", null, h("strong", { class: "figure" }, (figure.approximate ? "About " : "") + figure.value.toLocaleString("en-US")), h("dl", { class: "tight" }, h("dt", null, "Definition"), h("dd", null, figure.measure === "count" ? `${figure.name} at a date` : `${figure.name}, ${figure.measure}`), h("dt", null, "Type"), h("dd", null, figure.basis === "guidance" ? "Guidance or forecast" : "Reported"),
      h("dt", null, "For"), h("dd", null, figure.period ? date(figure.period) : "Date not stated"), h("dt", null, "Published"), h("dd", null, figure.filed ? date(figure.filed) : "Not given"), h("dt", null, "Source"), h("dd", null, outside(figure.source, figure.url)), figure.quote && [h("dt", null, "As written"), h("dd", null, figure.quote)]));
  }

  function discrepancySection(company, question, groups, mine, draw) {
    const metric = h("input", { required: true, maxlength: 40, placeholder: "e.g. ship" , list: "metric-options" }), value = h("input", { required: true, inputmode: "decimal" }), period = h("input", { type: "date" }), source = h("input", { required: true, maxlength: 120, placeholder: "e.g. Q3 earnings call, CFO" }), link = h("input", { type: "url", placeholder: "https://", pattern: "https://.*" });
    const basis = h("select", null, h("option", { value: "actual" }, "Reported"), h("option", { value: "guidance" }, "Guidance or forecast"));
    return h("section", { class: "section" }, h("h2", null, "Figures that differ"), h("p", { class: "muted" }, "Figures the company gives for the same thing. Quartermark does not decide which is right."),
      groups.length ? groups.map(group => h("div", { class: "driver" }, h("h3", null, group.name), group.pairs.slice(0, 4).map(pair => h("article", { class: "pair" }, side(pair.a), side(pair.b), h("p", { class: "full" }, h("strong", null, pair.reasons[0] === "none" ? "Unexplained: " : "Possible reason: "), pair.reasons.map(gaps.reasonText).join(" ")),
        h("div", { class: "full" }, h("button", { class: "quiet", onclick: () => record(company, question, { observation: `${group.name}: ${pair.a.value.toLocaleString("en-US")} (${pair.a.source}, ${pair.a.period ? "for " + date(pair.a.period) : "undated"}) against ${pair.b.value.toLocaleString("en-US")} (${pair.b.source}, ${pair.b.period ? "for " + date(pair.b.period) : "undated"}).`, driver: "Disclosure check", relationship: "Direct measure", dataset: "Company disclosures", provider: "Company", url: pair.a.url || pair.b.url || "", period: pair.a.period ?? pair.b.period ?? "", cannot: "Which figure is right.", limitations: pair.reasons.map(gaps.reasonText).join(" "), note: pair.b.url && pair.b.url !== pair.a.url ? "Second source: " + pair.b.url : "" }) }, "Save to workspace")))))) :
        h("p", null, "None found in the filings held here. That is not proof of consistency, as only some counts are compared."),
      !company.file?.quoted.length && h("p", { class: "small muted" }, "Filing text and earnings calls have not been read for this company. Add a figure from them below to compare it."),
      mine.length > 0 && table("Figures you added", ["Metric", "Value", "For", "Source", ""], mine.map((item, i) => [item.name, item.value.toLocaleString("en-US"), item.period ? date(item.period) : "Not stated", outside(item.source, item.url), h("button", { class: "quiet", "aria-label": `Remove ${item.name} ${item.value}`, onclick: () => { figures.set(company.cik, mine.filter((_, at) => at !== i)); draw(); } }, "Remove")]), [1]),
      h("details", { open: mine.length > 0 }, h("summary", null, "Add a figure you have seen"), h("form", { class: "panel form", onsubmit: event => {
        event.preventDefault();
        const amountOf = number(value.value), key = metric.value.trim().toLowerCase().replace(/\s+counts?$/, "").replace(/s$/, "");
        if (amountOf === null || !key) return toast("Enter a metric and a plain number.");
        figures.set(company.cik, [...mine, { metric: key, name: key[0].toUpperCase() + key.slice(1) + " count", measure: "count", value: amountOf, period: period.value || null, basis: basis.value, approximate: false, filed: null, source: source.value.trim(), url: link.value, quote: "" }]); draw();
      } }, field("fig-metric", "What is counted", metric), field("fig-value", "Figure", value), field("fig-date", "Date it refers to (if stated)", period), field("fig-basis", "Type", basis), field("fig-source", "Where you saw it", source), field("fig-link", "Link (optional)", link),
        h("datalist", { id: "metric-options" }, ["ship", "resort", "store", "location", "restaurant", "club", "aircraft", "employee", "customer"].map(item => h("option", { value: item }))), h("div", { class: "full" }, h("button", null, "Compare")))));
  }

  function metricSection(releases, rows) {
    if (!releases.length) return h("section", { class: "section" }, h("h2", null, "Operating metrics"), h("p", null, "No earnings release tables are held for this company."));
    const actual = rows.filter(row => row.basis === "actual" && row.months === 3), end = actual.map(row => row.period).sort().at(-1), year = end && `${Number(end.slice(0, 4)) - 1}${end.slice(4, 7)}`, seen = new Set();
    const now = actual.filter(row => row.period === end && !seen.has(row.label) && seen.add(row.label)), before = label => actual.find(row => row.label === label && row.period.startsWith(year)), guidance = rows.filter(row => row.basis === "guidance"), text = row => row ? row.printed + (row.scale ? " " + row.scale : "") : "n/a";
    const body = list => table(end ? `Quarter ended ${date(end)}` : "Latest quarter", ["Metric", "Reported", "Year earlier", "Change"], list.map(row => { const old = before(row.label), rate = /%/.test(row.printed); return [row.label, text(row), text(old), row.value === null || !old || !(old.value > 0) ? "n/a" : rate ? `${(row.value - old.value).toFixed(1)} pts` : `${((row.value / old.value - 1) * 100).toFixed(1)}%`]; }), [1, 2, 3]);
    return h("section", { class: "section" }, h("h2", null, "Operating metrics"), h("p", { class: "small muted" }, `Copied from the earnings release filed ${date(releases[0].filed)}. `, outside("Open release", releases[0].url)),
      now.length ? [body(now.slice(0, 14)), now.length > 14 && h("details", null, h("summary", null, `${now.length - 14} more`), body(now.slice(14)))] : h("p", null, "The release has no quarterly operating table that could be read."),
      guidance.length > 0 && table("Company guidance", ["Metric", "Period", "Guidance"], guidance.slice(0, 20).map(row => [row.label, `${row.months === 3 ? "Quarter" : "Year"} to ${date(row.period)}`, text(row)]), [2]));
  }

  // ---------- peers ----------
  const ordered = payload => new Map(payload.tags.map((item, i) => [item.id, i]));
  function shape(company) {
    const ttm = id => { const value = company.model && fin.benchmark(company.model, id)?.ttm.value; return value === null || value === undefined ? null : Number(value.toFixed(1)); }, revenue = company.model && fin.input(company.model, "revenue", "ttm")?.value;
    return { cik: company.cik, ticker: company.ticker, name: company.name, revenue: revenue ?? null, gross_margin: ttm("gross_margin"), ebitda_margin: ttm("ebitda_margin"), capex_revenue: ttm("capex_revenue"), inventory_revenue: null, growth: null };
  }

  async function peers(company, ctx, question) {
    const root = h("div"), payload = company.peers;
    if (!payload || !company.cik) return h("p", { class: "notice" }, "Peer comparison needs an SEC-registered company.");
    const order = ordered(payload), extra = new Map(), held = payload.companies.find(item => item.cik === company.cik);
    const fetchOne = async cik => {
      if (payload.companies.some(item => item.cik === cik) || extra.has(cik)) return;
      const row = index.find(item => item[2] === cik), shard = await getJSON(`/search/financials/${shardOf(cik)}.json`).catch(() => null);
      if (row) extra.set(cik, { ...shape({ cik, ticker: row[0], name: row[1], model: shard?.companies[cik] ?? null }), tags: [], basis: "none" });
    };
    const draw = async () => {
      const saved = sets.get(company.cik);
      await Promise.all(saved.added.map(fetchOne));
      const tags = saved.tags ? saved.tags.map(id => order.get(id)).filter(i => i !== undefined).sort((a, b) => a - b) : held?.tags ?? [], me = { ...(held ?? shape(company)), tags }, all = { ...payload, companies: [...payload.companies.filter(item => item.cik !== me.cik), me] };
      const result = peering.suggest(me, all, 8), gone = new Set(saved.removed), mine = saved.added.map(cik => payload.companies.find(item => item.cik === cik) ?? extra.get(cik)).filter(Boolean);
      const chosen = [...result.peers.filter(row => !gone.has(row.company.cik) && !saved.added.includes(row.company.cik)).map(row => ({ ...row, auto: true })), ...mine.map(item => ({ company: item, ...peering.compareCompanies(me, item, all) }))];
      const change = act => { if (!act()) toast("This browser could not save the change."); draw(); };
      const picker = ui.companyPicker(item => { picked = item; }, "", "peer"); let picked = null;
      const why = row => { const text = peering.explainPeer(row); return h("article", { class: "dataset" }, h("div", null, h("h4", null, h("a", { href: url({ cik: row.company.cik, ticker: row.company.ticker }) }, `${titleCase(row.company.name)} (${row.company.ticker})`)),
        h("div", { class: "tags" }, tag(row.auto ? "Suggested" : "Added by you", row.auto ? "proxy" : "context"), row.auto && tag(text.strength, "context")),
        text.shared.length ? h("ul", { class: "plain" }, text.shared.map(item => h("li", null, item))) : h("p", null, row.company.tags.length ? "No shared profile features." : "No business profile is held, so only financials are compared."),
        text.different.length > 0 && h("p", { class: "small muted" }, "No overlap in: " + text.different.join(", ") + "."), text.apart.length > 0 && h("p", { class: "small muted" }, "Financially different on: " + text.apart.join(", ").toLowerCase() + "."), text.size && h("p", { class: "small muted" }, text.size)),
        h("div", { class: "reading small" }, h("button", { class: "quiet", "aria-label": "Remove " + row.company.ticker, onclick: () => change(() => sets.remove(company.cik, row.company.cik)) }, "Remove"))); };
      const cell = (item, key) => item[key] === null || item[key] === undefined ? "n/a" : item[key].toFixed(1) + "%", columns = [me, ...chosen.map(row => row.company)], basis = saved.tags ? "Edited by you." : held?.basis === "10-K" ? ["Read from the business section of the 10-K by word matching. ", outside("Open 10-K", held.url)] : held ? "Drafted with AI from general knowledge and not checked against filings. Check it before relying on the peers." : "No profile is held for this company. Describe it below to get suggestions.";
      const boxes = payload.tags.map((item, i) => h("input", { type: "checkbox", id: "tag-" + item.id, value: item.id, checked: tags.includes(i) }));
      const facetList = (facet, i) => { const names = tags.filter(at => payload.tags[at].facet === facet).map(at => payload.tags[at].name); return [h("dt", null, peering.FACETS[facet]), h("dd", null, names.join(", ") || "Not set")]; };
      root.replaceChildren(h("section", { class: "section" }, h("h2", null, "Economic profile"), h("p", { class: held?.basis === "10-K" || saved.tags ? "small muted" : "notice" }, basis), h("dl", null, Object.keys(peering.FACETS).map(facetList)),
        h("details", { open: !tags.length }, h("summary", null, "Edit this profile"), h("form", { class: "panel", onsubmit: event => { event.preventDefault(); change(() => sets.set(company.cik, { tags: boxes.filter(box => box.checked).map(box => box.value) })); } },
          Object.entries(peering.FACETS).map(([facet, name]) => h("fieldset", null, h("legend", null, name), payload.tags.map((item, i) => item.facet === facet && h("label", { class: "check", for: "tag-" + item.id }, boxes[i], item.name)))), h("div", { class: "actions" }, h("button", { class: "primary" }, "Update suggestions"))))),
      h("section", { class: "section" }, h("h2", null, "Peers"), h("p", { class: "muted" }, `Suggested from shared economics, not industry codes. Only ${payload.companies.length} companies have a profile, so better peers may be missing.`), chosen.length ? h("div", null, chosen.map(why)) : h("p", null, tags.length ? "No profiled company shares enough of these features." : "Nothing to compare yet."),
        h("form", { class: "controls", onsubmit: event => { event.preventDefault(); const item = picked ?? picker.resolve(); if (!item || item.cik === company.cik) return toast("Choose another company from the list."); change(() => sets.add(company.cik, item.cik)); } }, picker.el, h("button", null, "Add peer"), (saved.added.length || saved.removed.length || saved.tags) && h("button", { type: "button", onclick: () => change(() => sets.reset(company.cik)) }, "Reset to suggestions"))),
      result.customers.length > 0 && h("section", { class: "section" }, h("h2", null, "Customer industries, not peers"), h("p", { class: "muted" }, "These companies are in industries this company sells to. They may not be its customers. Use them to study demand, not to set a multiple."), h("ul", { class: "plain" }, result.customers.map(row => h("li", null, h("a", { href: url({ cik: row.company.cik, ticker: row.company.ticker }) }, `${titleCase(row.company.name)} (${row.company.ticker})`))))),
      chosen.length > 0 && h("section", { class: "section" }, h("h2", null, "Financial comparison"), table("Last four quarters", ["Company", "Revenue", "Growth", "Gross margin", "EBITDA margin", "Capex / revenue"], columns.map((item, i) => [i ? item.ticker : h("strong", null, item.ticker), item.revenue ? amount(item.revenue, "USD") : "n/a", cell(item, "growth"), cell(item, "gross_margin"), cell(item, "ebitda_margin"), cell(item, "capex_revenue")]), [1, 2, 3, 4, 5]),
        h("p", { class: "small muted" }, "From published SEC statements. Quarter ends differ. “n/a” means an input was not found.")),
      chosen.length > 0 && multiplesSection(company, columns));
    };
    await draw();
    return root;
  }

  // Valuation and returns side by side. Loaded on request, because each company needs two more files.
  function multiplesSection(company, columns) {
    const out = h("div", { class: "stack" }), load = async event => {
      event.target.disabled = true; out.replaceChildren(h("p", { role: "status" }, "Loading…"));
      const rows = await Promise.all(columns.slice(0, 13).map(async item => {
        const full = item.cik === company.cik ? company : await ui.loader().byTicker(item.ticker).catch(() => null);
        if (!full?.model) return { item, note: "No statements held" };
        const prices = await getJSON(`/search/prices/${shardOf(item.cik)}.json`).catch(() => null), mine = own.get(item.cik, {}), result = fin.valuation(full.model, priceOf(full, prices, mine), mine), ratio = id => fin.benchmark(full.model, id).ttm.value, places = stats.segmentMix(full.facts, "Geography");
        return { item, result, note: result.blocked.join(". "), roic: ratio("roic"), working: ratio("trade_working_capital"), place: places?.items.length > 1 ? `${places.items[0].name} ${Math.round(places.items[0].value / places.items.reduce((sum, row) => sum + row.value, 0) * 100)}%` : "Not tagged" };
      }));
      const x = value => value === null || value === undefined ? "n/a" : value.toFixed(1) + "x", p = value => value === null || value === undefined ? "n/a" : value.toFixed(1) + "%";
      out.replaceChildren(table("Valuation and returns, last four quarters", ["Company", "Enterprise value", "EV / revenue", "EV / EBITDA", "Return on capital", "Trade working capital / revenue", "Largest region", "If missing, why"], rows.map(({ item, result, note, roic, working, place }) => [item.ticker, result?.ev ? amount(result.ev, "USD") : "n/a", x(result?.multiples[0][1]), x(result?.multiples[1][1]), p(roic), p(working), place ?? "n/a", note || ""]), [1, 2, 3, 4, 5]),
        h("p", { class: "small muted" }, "Enterprise value uses the same rules for every company and is left out when debt, cash, shares or price is missing. EBITDA is operating income plus depreciation. Open a company to see each input."));
    };
    return h("section", { class: "section" }, h("h2", null, "Valuation comparison"), h("div", null, h("button", { type: "button", onclick: load }, "Compare valuation")), out);
  }

  // ---------- discovery ----------
  function discover(company, ctx, question, read) {
    if (!question) return h("p", { class: "notice" }, "Enter a thesis above first. The search for data starts from it.");
    const root = h("div"), key = `${company.cik ?? company.name}|${question}`, drivers = [...new Set([...read.named.map(hit => hit.driver), ...read.added])], datasets = registry.datasets, fits = datasets.filter(item => item.links.some(link => drivers.includes(link.driver) && (!link.industries || link.industries.includes(company.industry?.id))));
    const notes = [company.peers?.companies.find(item => item.cik === company.cik)?.basis === "10-K" && "Profile read from the 10-K: " + company.peers.companies.find(item => item.cik === company.cik).tags.map(i => company.peers.tags[i].name).join(", ")].filter(Boolean);
    const request = discovery.buildRequest({ company: `${titleCase(company.name)}${company.ticker ? ` (${company.ticker})` : ""}`, question, industry: company.industry?.name, drivers: registry.drivers, datasets: fits, notes });
    const row = (item, note) => h("li", null, h("a", { href: url({ view: "dataset", id: item.id, driver: item.links.find(link => drivers.includes(link.driver))?.driver, q: question, ...ctx }) }, item.name), !item.snapshot && [" ", tag(...engine.TIERS[engine.tierOf(item)])], h("div", { class: "small muted" }, note ?? item.links.find(link => drivers.includes(link.driver)).cannot_conclude.replace(/^./, c => "Cannot show: " + c.toLowerCase())));
    const draw = () => {
      const saved = found.get(key, null), box = h("textarea", { id: "reply", class: "tall" }), out = h("textarea", { id: "request", readonly: true, class: "tall" }, request), has = fits.filter(item => item.snapshot), listed = fits.filter(item => !item.snapshot);
      root.replaceChildren(h("section", { class: "section" }, h("h2", null, "1. Held and checked"), h("p", { class: "muted" }, "Quartermark holds this data and can reproduce it."), has.length ? h("ul", { class: "plain" }, has.map(item => row(item))) : h("p", null, "None for this thesis.")),
        h("section", { class: "section" }, h("h2", null, "2. Listed, not collected"), h("p", { class: "muted" }, "No data is held for these. You need to open them yourself."), listed.length ? h("ul", { class: "plain" }, listed.map(item => row(item))) : h("p", null, "None for this thesis.")),
        catalogueSection(company, question, read),
        h("section", { class: "section" }, h("h2", null, "4. AI suggestions, not validated"), h("p", { class: "muted" }, "Copy the request into any AI assistant, then paste its reply here. Nothing is sent from this page, and no figures from the reply are used."),
          h("details", { open: !saved }, h("summary", null, "Request and reply"), h("div", { class: "stack" }, h("div", null, h("label", { for: "request" }, "Request"), out), h("div", { class: "actions" }, h("button", { class: "primary", onclick: async () => { try { await navigator.clipboard.writeText(request); toast("Request copied."); } catch { out.select(); toast("Press Ctrl+C or ⌘C to copy."); } } }, "Copy request")),
            h("div", null, h("label", { for: "reply" }, "Assistant’s reply"), box), h("div", { class: "actions" }, h("button", { onclick: () => { try { found.set(key, discovery.parseReply(box.value, registry.drivers, datasets)); draw(); } catch (error) { toast(error.message); } } }, "Check reply")))),
          saved && [saved.drivers.length > 0 && h("div", null, h("h3", null, "Drivers it named"), h("ul", { class: "plain" }, saved.drivers.map(item => h("li", null, h("strong", null, item.name), item.id ? "" : " (not a driver defined here)", item.why && ". " + item.why)))),
            saved.registered.length > 0 && h("div", null, h("h3", null, "Already in Quartermark"), h("ul", { class: "plain" }, saved.registered.map(item => row(datasets.find(set => set.id === item.id), item.why)))),
            saved.suggestions.map(item => h("article", { class: "dataset" }, h("div", null, h("h4", null, item.name), h("div", { class: "tags" }, tag("AI suggestion, not validated", "overdue"), tag("Claimed: " + item.relationship, "context")), h("p", null, item.measures), h("p", { class: "small muted" }, "Cannot show: " + item.cannot), h("p", { class: "small muted" }, (item.opened ? "The assistant says it opened this source. That is not proof. " : "The assistant did not open this source. ") + item.doubt)),
              h("div", { class: "reading small" }, h("div", null, item.provider), outside("Check " + item.host, item.url), h("div", null, h("button", { class: "quiet", onclick: () => ui.addNote(company, question, `To check: ${item.name}, ${item.provider}, ${item.url} (AI suggestion, not validated)`) }, "Add to notes"))))),
            saved.rejected.length > 0 && h("p", { class: "small muted" }, "Left out: " + saved.rejected.join(" ")), h("div", { class: "actions" }, h("button", { onclick: () => { found.set(key, null); draw(); } }, "Clear suggestions"))]));
    };
    draw();
    return root;
  }

  function catalogueSection(company, question, read) {
    const driver = registry.drivers.find(item => item.id === (read.named[0]?.driver ?? read.added[0])), box = h("input", { id: "catalogue", type: "search", maxlength: 80, value: driver?.terms.find(term => term.length > 5) ?? driver?.name ?? "" }), out = h("div", { role: "status" });
    return h("section", { class: "section" }, h("h2", null, "3. Search public catalogues"), h("p", { class: "muted" }, "Searches datasets published by US federal, state and city bodies. Entries are real, but nobody has checked that they suit this company."),
      h("form", { class: "controls", onsubmit: async event => {
        event.preventDefault(); out.replaceChildren(h("p", null, "Searching…"));
        try {
          const rows = await searchCatalogue(box.value);
          out.replaceChildren(rows.length ? h("div", null, rows.map(item => h("article", { class: "dataset" }, h("div", null, h("h4", null, outside(item.name, item.url)), h("div", { class: "tags" }, tag("Verified to exist, relevance not checked", "proxy")), h("p", null, item.description)), h("div", { class: "reading small" }, h("div", null, item.provider), h("div", { class: "muted" }, item.updated ? `Updated ${date(item.updated)}` : "Update date not given"),
            h("div", null, h("button", { class: "quiet", "aria-label": "Add to notes: " + item.name, onclick: () => ui.addNote(company, question, `To check: ${item.name}, ${item.provider}, ${item.url}`) }, "Add to notes")))))) : h("p", null, "Nothing found. Try fewer or simpler words."));
        } catch (error) { out.replaceChildren(h("p", { class: "notice" }, "The catalogue could not be searched. " + (error.message.startsWith("Give") ? error.message : "Try again later."))); }
      } }, h("div", { class: "grow" }, h("label", { for: "catalogue" }, "Search words"), box), h("button", null, "Search")), out, h("p", { class: "small muted" }, "Your search words go to data.transportation.gov, which runs the shared catalogue."));
  }

  return { financials, disclosures, peers, discover, tagsFor: cik => sets.get(cik).tags, savedPeers: cik => sets.get(cik) };
}
