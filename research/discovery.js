// AI-assisted dataset discovery without a key or a server. The app writes a grounded request, the analyst runs it in any
// assistant, and the reply is checked here. Nothing from a reply is treated as data or as a verified source.

const list = value => Array.isArray(value) ? value : [];
const text = (value, limit) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "";
export const RELATIONS = ["direct", "proxy", "context"];

export function buildRequest({ company, question, industry, drivers, datasets, notes = [] }) {
  const relevant = datasets.map(item => `- ${item.id}: ${item.name} (${item.provider})${item.snapshot ? "" : " [listed only]"}`);
  return `You are helping an equity analyst find public data that could test a thesis.

Company: ${company}
Industry template: ${industry || "not set"}
Thesis or question: ${question}
${notes.length ? "\nFacts from the company's filings:\n" + notes.map(note => "- " + note).join("\n") + "\n" : ""}
Operating drivers already defined (use these ids where they fit):
${drivers.map(item => `- ${item.id}: ${item.name}`).join("\n")}

Datasets already registered (refer to them by id, do not repeat them as new):
${relevant.join("\n")}

Rules:
- Suggest free, public, original sources only. Prefer the organisation that collects the data.
- Do not state any figures, growth rates or forecasts.
- Do not claim you have checked a source unless you opened it in this conversation. Set "opened" truthfully.
- Say what each dataset cannot show about this company. Industry growth is not company growth.
- If you are unsure of a web address, give the organisation's home page and say so in "doubt".

Reply with JSON only, in this shape:
{"drivers":[{"id":"existing id, or null","name":"","why":""}],
 "registered":[{"id":"registered dataset id","why":""}],
 "suggestions":[{"name":"","provider":"","url":"https://","measures":"","relationship":"direct | proxy | context","frequency":"","driver":"","cannot_show":"","opened":false,"doubt":""}]}`;
}

export function parseReply(raw, drivers, datasets) {
  const body = raw.match(/\{[\s\S]*\}/)?.[0];
  let data;
  try { data = JSON.parse(body); } catch { throw new Error("No JSON was found in that reply. Ask the assistant for JSON only."); }
  const byDriver = new Map(drivers.map(item => [item.id, item])), byDataset = new Map(datasets.map(item => [item.id, item])), rejected = [];
  const found = { drivers: [], registered: [], suggestions: [], rejected };
  for (const item of list(data.drivers).slice(0, 12)) {
    const known = byDriver.get(item?.id), name = known?.name ?? text(item?.name, 90);
    if (name) found.drivers.push({ id: known?.id ?? null, name, why: text(item.why, 300) });
  }
  for (const item of list(data.registered).slice(0, 20)) {
    if (byDataset.has(item?.id)) found.registered.push({ id: item.id, why: text(item.why, 300) });
    else rejected.push(`${text(item?.id, 60) || "A dataset"} is not in the registry.`);
  }
  for (const item of list(data.suggestions).slice(0, 20)) {
    const name = text(item?.name, 120);
    if (!name) { rejected.push("A suggestion had no name."); continue; }
    let host;
    try { const url = new URL(item.url); if (url.protocol !== "https:" || url.username || !url.hostname.includes(".")) throw 0; host = url.hostname; } catch { rejected.push(`${name} has no valid https address.`); continue; }
    const same = datasets.find(known => known.name.toLowerCase() === name.toLowerCase());
    if (same) { found.registered.push({ id: same.id, why: text(item.measures, 300) }); continue; }
    const cannot = text(item.cannot_show, 400);
    found.suggestions.push({ name, provider: text(item.provider, 90) || host, url: item.url, host, measures: text(item.measures, 300), relationship: RELATIONS.includes(item.relationship) ? item.relationship : "context", frequency: text(item.frequency, 40),
      driver: byDriver.get(item.driver)?.name ?? text(item.driver, 90), cannot: cannot || "The assistant did not say. Treat this as a gap.", opened: item.opened === true, doubt: text(item.doubt, 300) });
  }
  if (!found.drivers.length && !found.registered.length && !found.suggestions.length) throw new Error("The reply had no usable drivers or datasets.");
  return found;
}
