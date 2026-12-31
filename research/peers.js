// Peer suggestions from economic profiles: business model, customers, end markets, offer and revenue drivers. Industry codes play no part.

export const FACETS = { model: "Business model", customers: "Customers", markets: "End markets", offer: "Products and services", drivers: "Revenue drivers" };
const FINANCIAL = [["gross_margin", "Gross margin", 15], ["ebitda_margin", "EBITDA margin", 8], ["capex_revenue", "Capital expenditure / revenue", 4], ["inventory_revenue", "Inventory / revenue", 6], ["growth", "Revenue growth", 12]];

// Rare tags say more than common ones, so sharing "Cruise travel" counts for more than sharing "Consumers".
function weights(payload) {
  const count = payload.tags.map(() => 0);
  for (const company of payload.companies) for (const tag of company.tags) count[tag]++;
  return count.map(n => Math.log((payload.companies.length + 1) / (n + 1)) + .2);
}

export function compareCompanies(a, b, payload, weight = weights(payload)) {
  const left = new Set(a.tags), right = new Set(b.tags), shared = a.tags.filter(tag => right.has(tag)), union = new Set([...left, ...right]);
  const total = list => [...list].reduce((sum, tag) => sum + weight[tag], 0), facets = {}, missing = {};
  for (const facet of Object.keys(FACETS)) {
    const names = list => list.filter(tag => payload.tags[tag].facet === facet).map(tag => payload.tags[tag].name);
    facets[facet] = names(shared); missing[facet] = names(a.tags.filter(tag => !right.has(tag)));
  }
  const financial = FINANCIAL.map(([key, name, width]) => ({ key, name, a: a[key] ?? null, b: b[key] ?? null, close: a[key] == null || b[key] == null ? null : Math.abs(a[key] - b[key]) <= width }));
  const known = financial.filter(row => row.close !== null), alike = known.filter(row => row.close).length;
  const size = a.revenue > 0 && b.revenue > 0 ? Math.max(a.revenue, b.revenue) / Math.min(a.revenue, b.revenue) : null, overlap = total(union) ? total(shared) / total(union) : 0;
  // A company selling what our customers are in business to sell is a customer, not a peer.
  const offers = new Set(b.tags.map(tag => payload.tags[tag].id)), customer = a.tags.some(tag => payload.tags[tag].supplied_by && offers.has(payload.tags[tag].supplied_by));
  return { overlap, score: overlap * (1 + .3 * (known.length ? alike / known.length : 0)), facets, missing, financial, size, customer, matched: Object.values(facets).filter(list => list.length).length };
}

export function suggest(own, payload, limit = 8) {
  if (!own?.tags.length) return { peers: [], customers: [] };
  const weight = weights(payload), rows = payload.companies.filter(item => item.cik !== own.cik).map(company => ({ company, ...compareCompanies(own, company, payload, weight) }))
    .sort((a, b) => b.score - a.score || a.company.ticker.localeCompare(b.company.ticker));
  // Two kinds of overlap at least, one of them about what is sold or to which market.
  const relevant = rows.filter(row => row.matched >= 3 && (row.facets.markets.length || row.facets.offer.length));
  return { peers: relevant.filter(row => !row.customer && row.overlap >= .15).slice(0, limit), customers: relevant.filter(row => row.customer).slice(0, 8) };
}

export function explainPeer(row) {
  return { strength: row.overlap >= .45 ? "Close match" : "Loose match", shared: Object.entries(row.facets).filter(([, items]) => items.length).map(([facet, items]) => `${FACETS[facet]}: ${items.join(", ").toLowerCase()}`),
    different: Object.entries(row.facets).filter(([facet, items]) => !items.length && row.missing[facet].length).map(([facet]) => FACETS[facet].toLowerCase()),
    alike: row.financial.filter(item => item.close).map(item => item.name), apart: row.financial.filter(item => item.close === false).map(item => item.name), size: row.size > 10 ? `Revenue differs about ${Math.round(row.size)}-fold.` : "" };
}

// The analyst's own choices, kept in this browser: peers added or removed, and an edited profile.
export class PeerSets {
  constructor(storage) { this.storage = storage; }
  read() { try { const saved = JSON.parse(this.storage.getItem("quartermark.peers.v1") ?? "{}"); return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {}; } catch { return {}; } }
  get(key) {
    const row = this.read()[key] ?? {}, list = (value, test) => Array.isArray(value) ? value.filter(test) : [], cik = item => /^\d{10}$/.test(item);
    return { added: list(row.added, cik), removed: list(row.removed, cik), tags: Array.isArray(row.tags) ? row.tags.filter(item => typeof item === "string") : null };
  }
  set(key, change) { try { this.storage.setItem("quartermark.peers.v1", JSON.stringify({ ...this.read(), [key]: { ...this.get(key), ...change } })); return true; } catch { return false; } }
  add(key, peer) { const row = this.get(key); return this.set(key, { added: [...new Set([...row.added, peer])], removed: row.removed.filter(item => item !== peer) }); }
  remove(key, peer) { const row = this.get(key); return this.set(key, { added: row.added.filter(item => item !== peer), removed: [...new Set([...row.removed, peer])] }); }
  reset(key) { return this.set(key, { added: [], removed: [], tags: null }); }
}
