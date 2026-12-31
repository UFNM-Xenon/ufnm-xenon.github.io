// Loads one company from the published files. Shared by the pages and by the assistant's tools, so both see the same data.
import { matchIndustry } from "./engine.js";
import { fillCost, withDebt } from "./fundamentals.js";

export const shardOf = cik => (Number(cik) % 256).toString(16).padStart(2, "0");
const capital = text => text.toLowerCase().replace(/(^|[\s(-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
// SEC names are often in capitals, sometimes with only the suffix in lower case ("PROCTER & GAMBLE Co").
export function titleCase(name) {
  return /[a-z]/.test(name) ? name.replace(/\b\p{Lu}{5,}\b/gu, capital) : capital(name).replace(/\s*\/\w+\/?$/i, "");
}

export function createLoader({ getJSON, registry, index, tagsFor = () => null }) {
  const industryOf = id => registry.industries.find(item => item.id === id) ?? null;

  // Drivers that follow from a company's own end markets and customers, whatever its industry code says.
  function profileDrivers(payload, cik) {
    const edited = tagsFor(cik), row = payload?.companies.find(item => item.cik === cik), tags = payload ? edited ? payload.tags.filter(item => edited.includes(item.id)) : (row?.tags ?? []).map(i => payload.tags[i]) : [];
    return [...new Set(tags.flatMap(item => item.drivers))];
  }

  async function load(params) {
    const cik = /^\d{10}$/.test(params.get("cik") ?? "") ? params.get("cik") : null;
    if (!cik) {
      const industry = industryOf(params.get("industry"));
      return industry || params.get("name") ? { cik: null, name: params.get("name") || "Unlisted company", ticker: "", industry, listed: false } : null;
    }
    const shard = shardOf(cik), held = await getJSON("companies.json").catch(() => []);
    const [peers, financials, filings, events, profiles, own] = await Promise.allSettled([getJSON("/search/peers/index.json"), getJSON(`/search/financials/${shard}.json`),
      getJSON(`/search/drivers/${shard}.json`), getJSON(`/search/events/${shard}.json`), getJSON("peers.json"), held.includes(cik) ? getJSON(`companies/${cik}.json`) : null]);
    const rows = index.filter(item => item[2] === cik), row = rows.find(item => item[0] === params.get("ticker")) ?? rows[0];
    if (!row) return null;
    const file = own.value ?? null, codes = peers.value, sic = codes?.by_cik[cik] ?? codes?.pending_sics?.[cik], filing = filings.value?.companies[cik];
    return { cik, listed: true, ticker: row[0], name: row[1], exchange: row[3], sic, sicName: codes?.sics[sic],
      industry: industryOf(params.get("industry")) ?? matchIndustry(sic, registry.industries),
      chosen: Boolean(industryOf(params.get("industry"))), file, model: fillCost(file?.statements ?? withDebt(financials.value?.companies[cik] ?? null), filing?.xbrl), facts: filing?.xbrl ?? null, release: filing?.release ?? null, collected: file?.collected_at ?? filing?.collected_at ?? null,
      peers: profiles.value ?? null, drivers: profileDrivers(profiles.value, cik),
      events: events.value?.companies?.[cik] ?? [], failed: [peers, financials].some(item => item.status === "rejected") };
  }

  // A ticker the model or a link names. Returns null rather than guessing a near match.
  function find(ticker) {
    const row = index.find(item => item[0] === String(ticker).trim().toUpperCase().replace(".", "-")) ?? index.find(item => item[0] === String(ticker).trim().toUpperCase());
    return row ? { ticker: row[0], name: row[1], cik: row[2] } : null;
  }
  const byTicker = ticker => { const row = find(ticker); return row ? load(new URLSearchParams({ cik: row.cik, ticker: row.ticker })) : Promise.resolve(null); };
  return { load, find, byTicker };
}

// Filed periodic reports newer than the financials held here.
export function staleness(company) {
  const latest = company.model?.columns.quarter[0];
  if (!latest) return null;
  const newer = company.events.filter(event => /^10-[QK]$/.test(event.title) && Date.parse(event.date) - Date.parse(latest) > 120 * 864e5)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  return newer ? { latest, ...newer } : null;
}
