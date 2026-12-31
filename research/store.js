// Research workspace, kept in this browser only. Nothing is sent anywhere.

const KEY = "quartermark.research.v1";

function valid(item) {
  return item && typeof item.id === "string" && typeof item.company === "string" && typeof item.question === "string" && Array.isArray(item.evidence) &&
    item.evidence.every(e => e && typeof e.id === "string" && ["supports", "contradicts", "inconclusive"].includes(e.stance) &&
      ["observation", "driver", "relationship", "dataset", "provider", "url", "period"].every(k => typeof e[k] === "string") && /^(https:\/\/|$)/.test(e.url) &&
      ["assumption", "implication"].every(k => e[k] === undefined || typeof e[k] === "string") && (!e.data || (Array.isArray(e.data.rows) && e.data.rows.every(row => Array.isArray(row) && typeof row[0] === "string" && Number.isFinite(row[1]))))) &&
    (item.unresolved === undefined || typeof item.unresolved === "string") &&
    (item.assumptions === undefined || Array.isArray(item.assumptions) && item.assumptions.every(row => row && typeof row.id === "string" && typeof row.text === "string"));
}

export class Store {
  constructor(storage) { this.storage = storage; }

  all() {
    try {
      const saved = JSON.parse(this.storage.getItem(KEY) ?? "[]");
      return Array.isArray(saved) ? saved.filter(valid) : [];
    } catch { return []; }
  }

  write(items) {
    try { this.storage.setItem(KEY, JSON.stringify(items)); return true; } catch { return false; }
  }

  get(id) { return this.all().find(item => item.id === id) ?? null; }
  match(company, question) { return this.all().find(item => item.company === company && item.question === question) ?? null; }

  save(thesis) {
    const items = this.all(), at = items.findIndex(item => item.id === thesis.id);
    const next = { ...thesis, updated: new Date().toISOString() };
    if (at < 0) items.unshift(next); else items[at] = next;
    return this.write(items);
  }

  remove(id) { return this.write(this.all().filter(item => item.id !== id)); }
  backup() { return JSON.stringify({ format: KEY, theses: this.all() }, null, 1); }

  restore(text) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error("This is not a Quartermark backup file."); }
    if (data?.format !== KEY || !Array.isArray(data.theses) || !data.theses.every(valid)) throw new Error("This is not a Quartermark backup file.");
    const incoming = new Set(data.theses.map(item => item.id));
    if (!this.write([...data.theses, ...this.all().filter(item => !incoming.has(item.id))])) throw new Error("This browser could not save the backup.");
    return data.theses.length;
  }
}

export const newId = () => crypto.randomUUID?.() ?? String(Date.now()) + Math.random().toString(16).slice(2);
