// The "Ask" tab: one research conversation per company, kept in memory while the page is open.
import * as engine from "./engine.js";
import { Conversation, PROBLEMS } from "./conversation.js";
import { Ledger } from "./ledger.js";
import { createTools } from "./tools.js";
import { staleness, titleCase } from "./company.js";

export const MODE_NAMES = { answer: "Answer a question", plan: "Find data for a thesis", challenge: "Challenge a thesis" };
const HINTS = { answer: "Ask about drivers, growth, margins, peers, ownership or valuation.", plan: "State a thesis. You get the assumptions behind it, and data that could support or contradict each one.", challenge: "State a thesis. You get the strongest company-specific case against it." };
export const PROMPTS = {
  answer: ["What are the most important operating drivers?", "What evidence is there that growth can last?", "Is growth coming from volume, price, acquisitions or mix?", "What margin assumptions does the company’s own history support?", "Which companies are economically comparable, and how do they differ?", "What growth does the current valuation need?", "What changed from the same quarter last year?", "Do any figures the company gives disagree with each other?"],
  plan: ["Revenue growth will continue because demand for the core product is rising.", "Margins will widen as the business grows."],
  challenge: ["Revenue growth will continue because demand for the core product is rising.", "Margins will widen as the business grows."],
};
const { TIERS } = engine;
const KINDS = { reported: ["Reported", "direct"], calculated: ["Calculated", "proxy"], estimate: ["Estimate", "context"], interpretation: ["AI interpretation", "context"], assumption: ["Assumption", "context"], unverified: ["Unverified", "overdue"] };
const STANCES = { supports: "Supports", contradicts: "Counts against" };
const PROVIDER = { anthropic: "Anthropic", openai: "OpenAI", gemini: "Google" };

export function createAssistant(ui) {
  const { h, date, outside, tag, toast, url, getJSON, registry, index, loader, endpoint, savedPeers, tagsFor, saveClaims, savePlan, examples } = ui, talks = new Map();
  let health = null;
  const checkHealth = () => health ??= endpoint ? fetch(endpoint + "/v1/status", { credentials: "omit", referrerPolicy: "no-referrer" }).then(reply => reply.json()).catch(() => { health = null; return { ready: false, reason: "network" }; }) : Promise.resolve({ ready: false, reason: "off" });

  function talkFor(company) {
    const key = company.cik ?? company.name;
    if (!talks.has(key)) {
      const ledger = new Ledger(), stale = staleness(company), today = new Date().toISOString().slice(0, 10);
      const context = `Company: ${titleCase(company.name)} (${company.ticker}, CIK ${company.cik}). Today is ${today}. Statements are held to ${company.model?.columns.quarter[0] ?? "no date"}.${stale ? ` A later ${stale.title} was filed on ${stale.date} and is not included.` : ""}`;
      talks.set(key, { ledger, turns: [], busy: null, chat: new Conversation({ endpoint, ledger, registry, context, tools: createTools({ getJSON, registry, index, loader, ledger, savedPeers, tagsFor }) }) });
    }
    return talks.get(key);
  }

  // ---------- results ----------
  function factLine(fact) {
    return h("li", null, h("span", null, `${fact.label}: `, h("strong", null, fact.shown ?? fact.text)), fact.period && ` (${/^\d{4}-\d\d-\d\d$/.test(fact.period) ? date(fact.period) : fact.period})`, ". ", fact.kind === "analyst" ? "Your figure or an assumption." : [fact.kind === "calculated" && `${fact.method ?? "Calculated"}. `, fact.url && outside(fact.kind === "calculated" ? "Source filing" : fact.source ?? "Source", fact.url)]);
  }
  function claimView(claim, talk) {
    const facts = claim.cites.map(id => talk.ledger.get(id)), [name, style] = KINDS[claim.kind];
    return h("li", { class: "claim" }, h("p", null, claim.text), h("div", { class: "tags" }, tag(name, style), STANCES[claim.stance] && tag(STANCES[claim.stance], "context")),
      facts.length > 0 && h("details", { open: facts.length < 4 }, h("summary", null, `${facts.length} ${facts.length === 1 ? "source fact" : "source facts"}`), h("ul", { class: "plain small" }, facts.map(factLine))));
  }
  const bullets = (title, rows) => rows.length > 0 && h("div", null, h("h4", null, title), h("ul", { class: "plain" }, rows.map(row => h("li", null, row))));
  const saveButton = (label, act) => h("button", { type: "button", onclick: act }, label);

  // Everything here except the "why" lines comes from the registry or the catalogue entry, not from the model.
  function sourceView(item, company, question) {
    const { dataset, found } = item, [name, style] = TIERS[item.tier], pairs = [];
    if (dataset) {
      const link = engine.linkFor(dataset, null, company), judged = engine.assess(dataset, link, company, { named: true }), metric = dataset.metrics.find(row => row.id === link.metrics[0]);
      pairs.push(["Measures", metric.label], ["Relationship", engine.RELATIONSHIP[judged.relationship].label], ["Frequency and lag", `${dataset.frequency}, about ${dataset.lag_days} days after period end`], ["History", "From " + dataset.history_start], ["Coverage", dataset.geography], ["Access", `${dataset.access.method}. Cost: ${dataset.access.cost}.`], ["Licence", dataset.licence.summary], ["Known limits", dataset.limitations.join(" ")]);
    } else pairs.push(["Columns", found.columns.join(", ") || "Not given"], ["Data updated", found.updated ? date(found.updated) : "Not given"], ["Relationship, history and licence", "Not reviewed. Check at the source."]);
    return h("article", { class: "dataset" }, h("div", null, h("h4", null, dataset ? h("a", { href: url({ view: "dataset", id: dataset.id, q: question, cik: company.cik, ticker: company.ticker }) }, dataset.name) : outside(found.name, found.url)), h("div", { class: "tags" }, tag(name, style)),
      h("p", null, item.why), item.adds && h("p", { class: "small" }, h("strong", null, "Beyond company disclosure: "), item.adds), item.timing && h("p", { class: "small" }, h("strong", null, "Timing: "), item.timing), item.method && h("p", { class: "small" }, h("strong", null, "How to use it: "), item.method), item.cannot && h("p", { class: "small" }, h("strong", null, "Cannot show: "), item.cannot)),
    h("div", { class: "reading small" }, h("div", null, dataset?.provider ?? found.provider), outside("Original source", dataset?.source_url ?? found.url)), h("details", null, h("summary", null, "Source details"), h("dl", null, pairs.map(([label, value]) => [h("dt", null, label), h("dd", null, value)]))));
  }
  const leadView = item => h("article", { class: "dataset" }, h("div", null, h("h4", null, item.name), h("div", { class: "tags" }, tag(...TIERS[item.tier])), h("p", null, item.why), item.cannot && h("p", { class: "small" }, h("strong", null, "Cannot show: "), item.cannot)),
    h("div", { class: "reading small" }, item.provider && h("div", null, item.provider), item.url && outside("Check " + new URL(item.url).hostname, item.url)));

  function resultView(turn, talk, company) {
    const { result, steps, dropped } = turn, ask = talk.turns[0].text;
    const footer = [dropped.length > 0 && h("p", { class: "notice" }, `${dropped.length} ${dropped.length === 1 ? "statement was" : "statements were"} left out because a figure could not be traced to a source.`),
      h("details", null, h("summary", null, "How this was researched"), h("ol", { class: "plain" }, steps.map(step => h("li", null, step.label + (step.failed ? ". Nothing usable was returned." : step.facts ? `. ${step.facts} facts.` : "."))))),
      h("p", { class: "small muted" }, "Written by AI. Every figure was matched to a fact it cites, but the reasoning was not checked. Open the sources before relying on it.")];
    if (result.type === "answer") return [h("p", { class: "lead" }, result.summary), h("ul", { class: "claims" }, result.claims.map(row => claimView(row, talk))), bullets("What this cannot settle", result.missing), bullets("Check next", result.next),
      result.claims.length > 0 && h("div", { class: "actions" }, saveButton("Save to workspace", () => saveClaims(company, ask, result.claims, talk.ledger, result.missing))), footer];
    if (result.type === "challenge") return [h("p", { class: "lead" }, result.summary), result.objections.map((row, i) => h("section", { class: "driver" }, h("h4", null, `${i + 1}. ${row.objection}`), h("div", { class: "tags" }, tag(row.basis === "factual_inconsistency" ? "Conflicts with filed figures" : "Interpretation", row.basis === "factual_inconsistency" ? "overdue" : "context"), tag(`${row.impact[0].toUpperCase() + row.impact.slice(1)} effect on value`, "context")),
      row.assumption && h("p", null, h("strong", null, "Assumption at risk: "), row.assumption), row.evidence.length > 0 && h("ul", { class: "claims" }, row.evidence.map(item => claimView(item, talk))), row.would_invalidate && h("p", null, h("strong", null, "What would settle it: "), row.would_invalidate))),
    bullets("What could not be checked", result.missing), h("div", { class: "actions" }, saveButton("Save to workspace", () => saveClaims(company, ask, result.objections.flatMap(row => row.evidence.length ? row.evidence.map(item => ({ ...item, implication: row.objection })) : [{ text: row.objection, kind: "interpretation", cites: [], stance: "contradicts" }]), talk.ledger, [...result.objections.map(row => row.would_invalidate).filter(Boolean), ...result.missing]))), footer];
    return [h("p", { class: "lead" }, result.summary), result.assumptions.map((row, i) => { const driver = registry.drivers.find(item => item.id === row.driver); return h("section", { class: "driver" }, h("h4", null, `${i + 1}. ${row.claim}`), h("p", null, row.matters), driver && h("p", { class: "small muted" }, "Operating driver: " + driver.name),
      h("dl", null, h("dt", null, "Supports it"), h("dd", null, row.supports), h("dt", null, "Contradicts it"), h("dd", null, row.contradicts), row.gap && [h("dt", null, "No data can show"), h("dd", null, row.gap)]),
      row.sources.length + row.leads.length ? h("div", null, row.sources.map(item => sourceView(item, company, ask)), row.leads.map(leadView)) : h("p", { class: "notice" }, "No reliable dataset was identified for this assumption.")); }),
    h("div", { class: "actions" }, saveButton("Save plan to workspace", () => savePlan(company, ask, result))), footer];
  }

  // ---------- tab ----------
  async function ask(company, ctx, question, { mode: asked, run = false } = {}) {
    if (!company.cik) return h("p", { class: "notice" }, "The assistant needs an SEC-registered company, because its figures come from SEC filings.");
    const state = await checkHealth(), instead = h("p", null, "You can still use ", h("a", { href: url({ ...ctx, q: question }) }, "matched evidence"), ", ", h("a", { href: url({ ...ctx, q: question, tab: "financials" }) }, "financials"), " and ", h("a", { href: url({ ...ctx, q: question, tab: "discover" }) }, "data search"), " without it.");
    if (!endpoint || !state.ready && !talks.get(company.cik)?.turns.length) return h("div", { class: "stack" }, h("p", { class: "notice" }, PROBLEMS[state.reason] ?? PROBLEMS.down), instead);
    const talk = talkFor(company), root = h("div", { class: "stack talk" });
    let mode = MODE_NAMES[asked] ? asked : talk.mode ?? "answer", draft = talk.turns.length ? "" : question;

    const submit = async text => {
      if (talk.busy || !text.trim()) return;
      if (text.length > 1500) return toast("Keep the question under 1,500 characters.");
      const turn = { text: text.trim(), mode, state: "running", now: "Planning the research", steps: [] }, control = new AbortController();
      talk.mode = mode; talk.turns.push(turn); talk.busy = control; draft = ""; draw();
      try {
        const builtin = PROMPTS[turn.mode].includes(turn.text) || examples.some(row => row[1] === turn.text && row[2] === turn.mode);
        Object.assign(turn, await talk.chat.ask(turn.text, turn.mode, { example: builtin, signal: control.signal, onStep: (now, steps) => { turn.now = now; turn.steps = [...steps]; talk.redraw?.(); } }), { state: "done" });
      } catch (error) { Object.assign(turn, { state: "failed", problem: error.name === "AbortError" ? "Stopped." : error.code ? error.message : "Something went wrong here. Try again." }); if (!error.code && error.name !== "AbortError") console.error(error); draft = turn.text; health = null; }
      talk.busy = null; talk.redraw?.();
    };
    function draw() {
      const box = h("textarea", { id: "ask", maxlength: 1500, placeholder: mode === "answer" ? "e.g. What explains the change in margins?" : "e.g. Margins will keep widening because of pricing power", oninput: event => { draft = event.target.value; }, onkeydown: event => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); submit(box.value); } } }, draft), first = !talk.turns.length;
      root.replaceChildren(...[talk.turns.map(turn => h("article", { class: "turn" }, h("p", { class: "small muted" }, MODE_NAMES[turn.mode]), h("h3", null, turn.text),
        turn.state === "running" ? h("div", null, h("p", { role: "status" }, turn.now + "…"), turn.steps.length > 0 && h("ul", { class: "plain small muted" }, turn.steps.map(step => h("li", null, step.label))), h("button", { type: "button", onclick: () => talk.busy?.abort() }, "Stop")) :
          turn.state === "failed" ? h("p", { class: "notice" }, turn.problem) : resultView(turn, talk, company))),
      !talk.busy && h("form", { class: "stack ask", onsubmit: event => { event.preventDefault(); submit(box.value); } }, h("div", { class: "seg", role: "group", "aria-label": "What you want" }, Object.entries(MODE_NAMES).map(([id, name]) => h("button", { type: "button", "aria-pressed": String(mode === id), onclick: () => { mode = id; draw(); root.querySelector("#ask")?.focus(); } }, name))),
        h("div", null, h("label", { for: "ask" }, first ? mode === "answer" ? "Your question" : "Your thesis" : "Follow up"), box, h("p", { class: "small muted" }, HINTS[mode])),
        h("div", { class: "actions" }, h("button", { class: "primary" }, "Ask"), !first && h("button", { type: "button", onclick: () => { talks.delete(company.cik); ask(company, ctx, "", { mode }).then(next => root.replaceWith(next)); } }, "New conversation")),
        first && h("div", null, h("h4", null, "Try one"), h("ul", { class: "plain" }, PROMPTS[mode].map(text => h("li", null, h("button", { type: "button", class: "quiet", onclick: () => submit(text) }, text))))),
        h("p", { class: "small muted" }, `Your question and the data looked up for it go to ${PROVIDER[state.provider] ?? "an AI provider"} (${state.model ?? "model not stated"}) through Quartermark’s server. Do not enter confidential information. Conversations are lost when you reload.`))].flat().filter(Boolean));
    }
    talk.redraw = draw; draw();
    if (run && question && !talk.busy) submit(question);
    return root;
  }
  return { ask, enabled: Boolean(endpoint) };
}
