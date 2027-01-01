// Historical ratios, valuation inputs and statement checks from filed figures. A missing input gives no result, never zero.

const DAY = 864e5;
const gap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const FLOWS = new Set(["income", "cash_flow"]);

function cellOf(model, line, frequency, i) {
  const cell = line?.values[frequency]?.[i];
  if (!cell) return null;
  const [concept, accession, basis, unit] = model.tags[cell[1]], filing = model.filings[accession];
  return { key: line.key, label: line.label, value: cell[0], concept, basis, unit, period: model.columns[frequency][i], form: filing?.[0] ?? null, filed: filing?.[1] ?? null,
    url: filing ? "https://www.sec.gov" + filing[2] : null };
}
const lineOf = (model, key) => model?.lines.find(line => line.key === key);

// The same input one year earlier. Needs an adjacent fiscal year, or quarters five to eight.
function prior(model, key, period) {
  if (period !== "ttm") {
    const i = model.columns.annual.indexOf(period), before = model.columns.annual[i + 1];
    return i >= 0 && before && Math.abs(gap(before, period) - 365) < 14 ? input(model, key, before) : null;
  }
  const line = lineOf(model, key), ends = model.columns.quarter;
  if (!line || !FLOWS.has(line.statement) || ends.length < 8 || Math.abs(gap(ends[7], ends[0]) - 640) > 24) return null;
  const four = [4, 5, 6, 7].map(i => cellOf(model, line, "quarter", i));
  return four.some(cell => !cell || cell.unit !== four[0].unit) ? null : { ...four[0], value: four.reduce((sum, cell) => sum + cell.value, 0), basis: "ttm" };
}

// Total debt only where the debt check established it.
function settledDebt(model, end) {
  const row = model.debt?.[end];
  if (!row || !["reported", "confirmed_zero"].includes(row.state)) return null;
  const filing = model.filings[row.parts[0]?.[3]];
  return { key: "settled_debt", label: "Total debt", value: row.value, concept: row.parts.map(part => part[1]).join(" & "), basis: "derived", unit: row.unit, period: end, form: filing?.[0] ?? null, filed: filing?.[1] ?? null, url: filing ? "https://www.sec.gov" + filing[2] : null };
}

// One input for a period: a fiscal year, or "ttm" for the last four quarters with the latest balance sheet.
export function input(model, key, period) {
  if (key.startsWith("prior:")) { const cell = prior(model, key.slice(6), period); return cell && { ...cell, key, label: cell.label + " a year earlier" }; }
  if (key === "settled_debt") return settledDebt(model, period === "ttm" ? model.columns.quarter[0] : period);
  const line = lineOf(model, key);
  if (period !== "ttm") {
    const i = model.columns.annual.indexOf(period);
    if (key === "current_debt") return currentDebt(model, period);
    return i < 0 ? null : cellOf(model, line, "annual", i);
  }
  const ends = model.columns.quarter;
  if (key === "current_debt") return currentDebt(model, ends[0]);
  if (!line) return null;
  if (!FLOWS.has(line.statement)) return line.statement === "balance_sheet" ? cellOf(model, line, "quarter", 0) : null;
  const four = [0, 1, 2, 3].map(i => cellOf(model, line, "quarter", i));
  if (four.some(cell => !cell || cell.unit !== four[0].unit) || Math.abs(gap(ends[3], ends[0]) - 274) > 16) return null;
  return { ...four[0], value: four.reduce((sum, cell) => sum + cell.value, 0), basis: "ttm", quarters: four };
}

function currentDebt(model, period) {
  const row = model.debt?.[period];
  if (row?.current === undefined) return null;
  const accession = row.parts[0]?.[3], filing = model.filings[accession];
  return { key: "current_debt", label: "Debt due within a year", value: row.current, concept: row.parts.map(part => part[1]).join(" & "), basis: "derived", unit: row.unit, period,
    form: filing?.[0] ?? null, filed: filing?.[1] ?? null, url: filing ? "https://www.sec.gov" + filing[2] : null };
}

const share = (id, name, group, top, bottom, formula, note) => ({ id, name, group, unit: "%", needs: [top, bottom], formula, note, compute: v => v[bottom] > 0 ? v[top] / v[bottom] * 100 : null });
const FIXED = "Uses period-end balances, so a seasonal peak or trough moves it.";

export const RATIOS = [
  { id: "revenue_growth", name: "Revenue growth", group: "Growth and returns", unit: "%", needs: ["revenue", "prior:revenue"], formula: "Revenue ÷ revenue a year earlier − 1", note: "As filed, so it includes acquisitions, disposals and exchange rates.", compute: v => v["prior:revenue"] > 0 ? (v.revenue / v["prior:revenue"] - 1) * 100 : null },
  { id: "roic", name: "Return on invested capital", group: "Growth and returns", unit: "%", needs: ["operating_income", "income_tax", "pretax_income", "settled_debt", "equity", "cash"], optional: ["short_term_investments"],
    formula: "Operating income × (1 − effective tax rate) ÷ (total debt + equity − cash − short-term investments)", note: "Uses capital at the period end, including goodwill. Not calculated in loss years, or where debt is not established.",
    compute: v => { const capital = v.settled_debt + v.equity - v.cash - (v.short_term_investments ?? 0); return capital > 0 && v.pretax_income > 0 ? v.operating_income * (1 - v.income_tax / v.pretax_income) / capital * 100 : null; } },
  { id: "trade_working_capital", name: "Trade working capital / revenue", group: "Working capital", unit: "%", needs: ["receivables", "inventory", "payables", "revenue"],
    formula: "(Receivables + inventory − payables) ÷ revenue", note: FIXED, compute: v => v.revenue > 0 ? (v.receivables + v.inventory - v.payables) / v.revenue * 100 : null },
  { id: "operating_working_capital", name: "Operating working capital / revenue", group: "Working capital", unit: "%", needs: ["current_assets", "cash", "current_liabilities", "current_debt", "revenue"], optional: ["short_term_investments"],
    formula: "(Current assets − cash − short-term investments − current liabilities + debt due within a year) ÷ revenue", note: FIXED + " Includes prepaid costs, accruals and lease liabilities.",
    compute: v => v.revenue > 0 ? (v.current_assets - v.cash - (v.short_term_investments ?? 0) - v.current_liabilities + v.current_debt) / v.revenue * 100 : null },
  { id: "receivable_days", name: "Receivable days", group: "Working capital", unit: "days", needs: ["receivables", "revenue"], formula: "Receivables ÷ revenue × 365", note: FIXED, compute: v => v.revenue > 0 ? v.receivables / v.revenue * 365 : null },
  { id: "inventory_days", name: "Inventory days", group: "Working capital", unit: "days", needs: ["inventory", "cost_of_revenue"], formula: "Inventory ÷ cost of revenue × 365", note: FIXED, compute: v => v.cost_of_revenue > 0 ? v.inventory / v.cost_of_revenue * 365 : null },
  { id: "payable_days", name: "Payable days", group: "Working capital", unit: "days", needs: ["payables", "cost_of_revenue"], formula: "Payables ÷ cost of revenue × 365", note: FIXED, compute: v => v.cost_of_revenue > 0 ? v.payables / v.cost_of_revenue * 365 : null },
  share("capex_revenue", "Capital expenditure / revenue", "Investment", "capex", "revenue", "Capital expenditure ÷ revenue", "Cash paid, so it lags the assets being used."),
  { id: "capex_depreciation", name: "Capital expenditure / depreciation", group: "Investment", unit: "x", needs: ["capex", "depreciation"], formula: "Capital expenditure ÷ depreciation and amortisation", note: "Amortisation of acquired intangibles lowers this ratio.", compute: v => v.depreciation > 0 ? v.capex / v.depreciation : null },
  share("depreciation_revenue", "Depreciation and amortisation / revenue", "Investment", "depreciation", "revenue", "Depreciation and amortisation ÷ revenue", "Includes amortisation of acquired intangibles."),
  share("gross_margin", "Gross margin", "Margins", "gross_profit", "revenue", "Gross profit ÷ revenue", "Companies draw the line between cost of revenue and overhead differently."),
  share("operating_margin", "Operating margin", "Margins", "operating_income", "revenue", "Operating income ÷ revenue", "As filed. Impairments and one-off items are not removed."),
  share("ebitda_margin", "EBITDA margin", "Margins", "ebitda", "revenue", "(Operating income + depreciation and amortisation) ÷ revenue", "Not the company’s adjusted EBITDA."),
  share("sga_revenue", "SG&A / revenue", "Margins", "sga", "revenue", "Selling, general and administrative ÷ revenue", ""),
  share("sbc_revenue", "Stock compensation / revenue", "Margins", "stock_compensation", "revenue", "Stock-based compensation ÷ revenue", ""),
  { id: "tax_rate", name: "Effective tax rate", group: "Tax and cash", unit: "%", needs: ["income_tax", "pretax_income"], formula: "Income tax ÷ pretax income", note: "Not calculated in loss years.", compute: v => v.pretax_income > 0 ? v.income_tax / v.pretax_income * 100 : null },
  { id: "cash_conversion", name: "Free cash flow / net income", group: "Tax and cash", unit: "%", needs: ["free_cash_flow", "net_income"], formula: "(Cash from operations − capital expenditure) ÷ net income", note: "Not calculated in loss years.", compute: v => v.net_income > 0 ? v.free_cash_flow / v.net_income * 100 : null },
  share("fcf_margin", "Free cash flow margin", "Tax and cash", "free_cash_flow", "revenue", "(Cash from operations − capital expenditure) ÷ revenue", ""),
];

function evaluate(model, ratio, period) {
  const inputs = [...ratio.needs, ...(ratio.optional ?? [])].map(key => input(model, key, period)), values = {}, missing = [];
  ratio.needs.forEach((key, i) => { if (inputs[i]) values[key] = inputs[i].value; else missing.push(key); });
  (ratio.optional ?? []).forEach((key, i) => { const cell = inputs[ratio.needs.length + i]; if (cell) values[key] = cell.value; });
  const found = inputs.filter(Boolean), mixed = new Set(found.map(cell => cell.unit)).size > 1;
  const label = period === "ttm" ? model.columns.quarter[0] : period;
  return { period, end: label, value: missing.length || mixed ? null : ratio.compute(values), missing, inputs: found };
}

export function benchmark(model, id) {
  const ratio = RATIOS.find(item => item.id === id);
  if (!ratio || !model) return null;
  const years = [...model.columns.annual].reverse().map(period => evaluate(model, ratio, period)), ttm = evaluate(model, ratio, "ttm");
  const known = years.filter(row => row.value !== null).map(row => row.value), sorted = [...known].sort((a, b) => a - b), mid = sorted.length >> 1;
  return { ratio, years, ttm, count: known.length, summary: known.length ? { low: sorted[0], high: sorted.at(-1), median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2, latest: known.at(-1) } : null };
}

// Where an analyst's assumption sits in the company's own history. A description, not an endorsement.
export function placeAssumption(result, value) {
  if (!result?.summary || !Number.isFinite(value)) return null;
  const { low, high, median } = result.summary, inside = value >= low && value <= high;
  return { inside, side: value < low ? "below" : value > high ? "above" : value === median ? "at" : value < median ? "lower" : "upper", enough: result.count >= 3 };
}

const last = (model, key) => cellOf(model, lineOf(model, key), "quarter", 0);

// Does the balance sheet add up from the lines held here? If it does, nothing is hidden in an untagged line.
export function balanceCheck(model) {
  const assets = last(model, "assets"), liabilities = last(model, "liabilities"), equity = last(model, "equity");
  if (!assets || !liabilities || !equity) return { state: "unknown", missing: [["Total assets", assets], ["Total liabilities", liabilities], ["Equity", equity]].filter(row => !row[1]).map(row => row[0]) };
  const nci = last(model, "noncontrolling_interest"), difference = assets.value - liabilities.value - equity.value;
  const tolerance = Math.max(1000, assets.value * 1e-5);
  if (Math.abs(difference) <= tolerance) return { state: "agrees", difference: 0, period: assets.period };
  if (nci && Math.abs(difference - nci.value) <= tolerance) return { state: "agrees_with_nci", difference: 0, period: assets.period };
  return { state: "differs", difference: difference - (nci?.value ?? 0), period: assets.period };
}

export function cashCheck(model) {
  const [end, before] = model.columns.annual, at = (key, i) => cellOf(model, lineOf(model, key), "annual", i)?.value ?? null;
  const values = [at("cfo", 0), at("cfi", 0), at("cff", 0), at("cash", 0), at("cash", 1)];
  if (!before || values.some(value => value === null)) return null;
  return { period: end, difference: values[0] + values[1] + values[2] - (values[3] - values[4]) };
}

const CORE = [["revenue", "Revenue"], ["cost_of_revenue", "Cost of revenue"], ["gross_profit", "Gross profit"], ["operating_income", "Operating income"], ["depreciation", "Depreciation and amortisation"], ["interest_expense", "Interest expense"], ["net_income", "Net income"],
  ["cfo", "Cash from operations"], ["capex", "Capital expenditure"], ["cash", "Cash and equivalents"], ["receivables", "Receivables"], ["inventory", "Inventory"], ["payables", "Payables"], ["current_assets", "Current assets"], ["current_liabilities", "Current liabilities"], ["equity", "Equity"]];

export function coverage(model) {
  return CORE.map(([key, name]) => {
    const cell = last(model, key);
    return { key, name, state: !cell ? "missing" : cell.value === 0 ? "zero" : cell.basis === "reported" ? "stated" : "calculated", cell };
  });
}

// Market value to enterprise value. Debt that is not established blocks the total unless the analyst supplies it.
export function valuation(model, price, override = {}) {
  if (!model) return null;
  const end = model.columns.quarter[0], debt = model.debt?.[end] ?? null, cash = last(model, "cash"), check = balanceCheck(model), blocked = [];
  const shares = model.cover_shares, rows = [], link = accession => model.filings[accession] ? "https://www.sec.gov" + model.filings[accession][2] : null;
  const unit = cash?.unit ?? debt?.unit ?? "USD";
  if (unit !== "USD") blocked.push(`Statements are in ${unit} and the price is in USD`);
  const own = key => Number.isFinite(override[key]) && override[key] >= 0;
  const add = (id, name, value, state, note, url, sign = 1) => { rows.push({ id, name, value, state, note, url, sign }); };
  add("price", "Share price", price?.value ?? null, price ? "stated" : "missing", price ? price.note : "No price is held for this ticker.", price?.url);
  add("shares", "Shares outstanding", shares?.[0] ?? null, shares ? "stated" : "missing", shares ? `Cover page, as of ${shares[1]}. Excludes dilution.` : "No current cover-page count.", shares && link(shares[2]));
  if (!price) blocked.push("No share price");
  if (!shares) blocked.push("No current share count");
  const cap = price && shares ? price.value * shares[0] : null;
  add("market_cap", "Market value", cap, cap === null ? "missing" : "calculated", "Price × shares.", null);
  const known = debt && ["reported", "confirmed_zero"].includes(debt.state);
  let debtValue = known ? debt.value : null;
  if (own("debt")) { debtValue = override.debt; add("debt", "Total debt", debtValue, "yours", "Your figure. Check it against the filing.", null); }
  else if (known) add("debt", "Total debt", debt.value, debt.state === "confirmed_zero" ? "zero" : "stated", debt.note, link(debt.parts[0]?.[3]));
  else { add("debt", "Total debt", debt?.value ?? null, debt?.state === "at_least" ? "partial" : "missing", debt?.note ?? "Debt has not been resolved for this company.", link(debt?.parts[0]?.[3]) ?? cash?.url); blocked.push(debt?.state === "at_least" ? "Debt may be incomplete" : "Debt was not found"); }
  const settled = check.state === "agrees" || check.state === "agrees_with_nci";
  for (const [key, name] of [["preferred", "Preferred stock"], ["noncontrolling_interest", "Noncontrolling interests"]]) {
    const cell = last(model, key);
    // Preferred stock sits inside equity, so the balance check says nothing about it.
    if (cell) add(key, name, cell.value, cell.value ? "stated" : "zero", key === "preferred" ? "Balance sheet value, which may be below its claim." : "Balance sheet value, not market value.", cell.url);
    else if (key === "noncontrolling_interest" && check.state === "agrees") add(key, name, 0, "none", "Not tagged. Assets equal liabilities plus shareholders’ equity, so none is left out.", null);
    else add(key, name, null, "missing", "Not tagged, so not included. Check the balance sheet.", null);
  }
  add("cash", "Cash and equivalents", cash?.value ?? null, cash ? "stated" : "missing", cash ? "Excludes restricted cash." : "No cash figure.", cash?.url, -1);
  if (!cash) blocked.push("No cash figure");
  const securities = last(model, "short_term_investments");
  if (securities) add("short_term_investments", "Short-term investments", securities.value, "stated", "", securities.url, -1);
  const ev = blocked.length ? null : cap + debtValue + (last(model, "preferred")?.value ?? 0) + (last(model, "noncontrolling_interest")?.value ?? 0) - cash.value - (securities?.value ?? 0);
  const leases = last(model, "operating_leases"), ttm = key => input(model, key, "ttm")?.value ?? null, ratio = (a, b) => a !== null && b > 0 ? a / b : null;
  const net = debtValue !== null && cash ? debtValue - cash.value - (securities?.value ?? 0) : null;
  return { end, rows, ev, blocked, cap, net, settled, leases, multiples: [
    ["EV / revenue", ratio(ev, ttm("revenue")), "x"], ["EV / EBITDA", ratio(ev, ttm("ebitda")), "x"], ["EV / operating income", ratio(ev, ttm("operating_income")), "x"],
    ["Price / earnings", ratio(cap, ttm("net_income")), "x"], ["Free cash flow yield", cap && ttm("free_cash_flow") !== null ? ttm("free_cash_flow") / cap * 100 : null, "%"], ["Net debt / EBITDA", ratio(net, ttm("ebitda")), "x"]] };
}

// Published statements that have not been through the debt check: accept a stated total, otherwise say what is known.
export function withDebt(model) {
  if (!model || model.debt) return model;
  const total = lineOf(model, "total_debt"), later = lineOf(model, "debt_noncurrent"), current = lineOf(model, "debt_current"), debt = {};
  model.columns.quarter.forEach((end, i) => {
    const cells = [total, later, current].map(line => line?.values.quarter[i]), tag = cell => model.tags[cell[1]], part = (role, cell) => [role, tag(cell)[0], cell[0], tag(cell)[1]];
    // "Current portion of long-term debt" leaves out commercial paper and other short-term borrowings.
    const whole = !cells[0] || /DebtCurrent|CurrentBorrowings|DebtLongtermAndShortterm|:Borrowings/.test(tag(cells[0])[0].replace(/LongTermDebtCurrent/g, ""));
    if (cells[0] && !whole) debt[end] = { state: "at_least", value: cells[0][0], unit: tag(cells[0])[3], current: undefined, parts: [part("Long-term debt", cells[0])], note: "Long-term debt with its current portion. These older statements do not show whether there are other short-term borrowings." };
    else if (cells[0]) debt[end] = { state: cells[0][0] ? "reported" : "confirmed_zero", value: cells[0][0], unit: tag(cells[0])[3], current: cells[2]?.[0], parts: [part("Total debt", cells[0])], note: "Current and noncurrent debt are both stated." };
    else if (cells[1] || cells[2]) debt[end] = { state: "at_least", value: (cells[1] ?? cells[2])[0], unit: tag(cells[1] ?? cells[2])[3], parts: [part("Part of debt", cells[1] ?? cells[2])], note: "Only part of the debt is held in these older statements." };
    else debt[end] = { state: "not_found", value: null, unit: null, parts: [], note: "No debt is held in these older statements. That does not mean the company has none." };
  });
  return { ...model, debt };
}

// Cost of revenue split by product in the 10-K, summed only when the same split adds up to total revenue.
export function fillCost(model, facts) {
  if (!model || lineOf(model, "cost_of_revenue") || !facts) return model;
  const rows = facts.filter(fact => fact.form === "10-K" && fact.members.length === 1 && fact.members[0].startsWith("Product: ") && fact.start && Math.abs(gap(fact.start, fact.end) - 364) < 14), revenue = lineOf(model, "revenue");
  const sum = (end, test) => { const map = new Map(rows.filter(fact => fact.end === end && test.test(fact.concept)).map(fact => [fact.members[0], fact])); return map; };
  const tags = [...model.tags], filings = { ...model.filings }, cost = [], profit = [];
  model.columns.annual.forEach((end, i) => {
    const sales = sum(end, /:(Revenues|RevenueFromContractWithCustomer(Ex|In)cludingAssessedTax)$/), costs = sum(end, /:(CostOfRevenue|CostOfGoodsAndServicesSold)$/), stated = revenue?.values.annual[i]?.[0];
    const add = map => [...map.values()].reduce((total, fact) => total + fact.value, 0);
    const complete = costs.size > 1 && [...costs.keys()].every(name => sales.has(name)) && sales.size === costs.size && stated && Math.abs(add(sales) - stated) <= stated * .002;
    if (!complete) { cost.push(null); profit.push(null); return; }
    const path = new URL([...costs.values()][0].url).pathname, key = "split:" + path;
    filings[key] = ["10-K", null, path];
    tags.push(["CostOfRevenue, sum of " + [...costs.keys()].map(name => name.slice(9)).join(" + "), key, "derived", "USD"]);
    cost.push([add(costs), tags.length - 1]); profit.push([stated - add(costs), tags.length - 1]);
  });
  if (!cost.some(Boolean)) return model;
  const empty = model.columns.quarter.map(() => null), line = (key, label, annual) => ({ key, label, statement: "income", values: { annual, quarter: empty, ytd: empty } });
  const lines = model.lines.filter(item => item.key !== "gross_profit");
  return { ...model, tags, filings, lines: [...lines, line("cost_of_revenue", "Cost of revenue", cost), lineOf(model, "gross_profit") ?? line("gross_profit", "Gross profit", profit)] };
}

// What revenue growth today's enterprise value needs, given the analyst's own exit multiple, margin, horizon and return.
export function impliedGrowth(model, ev, { basis = "ebitda", multiple, margin, years, required }) {
  const revenue = input(model, "revenue", "ttm"), scale = basis === "revenue" ? 1 : margin / 100;
  if (!(ev > 0) || !(revenue?.value > 0) || !(multiple > 0) || !(years >= 1 && years <= 15) || !(required > -50 && required < 100) || !(scale > 0 && scale <= 1)) return null;
  const solve = (m, s) => ((ev * (1 + required / 100) ** years / (m * s) / revenue.value) ** (1 / years) - 1) * 100;
  const tests = [["Multiple one turn lower", multiple > 1 ? solve(multiple - 1, scale) : null], ["Multiple one turn higher", solve(multiple + 1, scale)],
    ...(basis === "revenue" ? [] : [["Margin one point lower", margin > 1 ? solve(multiple, (margin - 1) / 100) : null], ["Margin one point higher", margin < 100 ? solve(multiple, (margin + 1) / 100) : null]])];
  // If exit value is the same share of revenue as today, growth equals the required return for any company. That is not a finding.
  return { growth: solve(multiple, scale), unchanged: Math.abs(multiple * scale * revenue.value / ev - 1) < .02, future: ev * (1 + required / 100) ** years / (multiple * scale), revenue, tests: tests.filter(row => row[1] !== null) };
}

// Costs that sit in lines not held here, such as an insurer's medical costs. Without this, "cost of revenue" could pass for all of it.
export function costGap(model) {
  const end = model?.columns.annual[0], at = key => end ? input(model, key, end)?.value ?? null : null, revenue = at("revenue"), profit = at("operating_income"), cost = at("cost_of_revenue");
  if (!(revenue > 0) || profit === null || cost === null) return null;
  const other = revenue - profit - cost - ["sga", "research_development", "depreciation"].reduce((sum, key) => sum + (at(key) ?? 0), 0);
  return other / revenue > .1 ? { end, value: other, share: other / revenue * 100 } : null;
}

const WATCH = [["revenue", "Revenue"], ["gross_profit", "Gross profit"], ["operating_income", "Operating income"], ["net_income", "Net income"], ["receivables", "Receivables"], ["inventory", "Inventory"], ["payables", "Payables"], ["cash", "Cash and equivalents"]];
// A revenue fall this large is often a disposal that the year-earlier figure still includes.
export const RECAST = "Revenue fell by 30% or more. The year-earlier figure is as first reported, so it may include a business since sold or separated. Check the comparison in the latest filing.";
// The latest quarter beside the same quarter a year earlier. Lines missing from either are left out.
export function latestChanges(model) {
  const ends = model?.columns.quarter ?? [], year = ends.findIndex(end => Math.abs(gap(end, ends[0]) - 365) < 14);
  if (year < 0) return null;
  const rows = WATCH.map(([key, name]) => { const line = lineOf(model, key), now = cellOf(model, line, "quarter", 0), before = cellOf(model, line, "quarter", year); return now && before && now.unit === before.unit ? { key, name, now, before, growth: before.value > 0 ? (now.value / before.value - 1) * 100 : null } : null; }).filter(Boolean);
  const at = (i, key) => cellOf(model, lineOf(model, key), "quarter", i)?.value ?? null;
  const margin = (i, key) => at(i, key) !== null && at(i, "revenue") > 0 ? at(i, key) / at(i, "revenue") * 100 : null;
  const margins = [["gross_profit", "Gross margin"], ["operating_income", "Operating margin"]].map(([key, name]) => ({ key, name, now: margin(0, key), before: margin(year, key) })).filter(row => row.now !== null && row.before !== null);
  return { end: ends[0], before: ends[year], rows, margins, recast: rows.some(row => row.key === "revenue" && row.growth <= -30) };
}
