// One research conversation: sends turns to the assistant service, runs the tools it asks for, and checks the finish.
// No page code here, so the whole loop can be tested without a browser.
import { checkResult } from "./ledger.js";
import { FINISH } from "./tool-specs.js";

export const PROBLEMS = {
  off: "The assistant is not switched on for this site yet.", day: "The assistant has reached its spending limit for today. It resets at midnight UTC.", month: "The assistant has reached its spending limit for this month.",
  visitor: "You have reached today’s limit for one visitor. It resets at midnight UTC.", pace: "Too many requests in a minute. Wait a moment, then try again.", busy: "The AI provider is busy. Try again in a minute.", slow: "The AI provider took too long to reply. Try a narrower question.", down: "The AI provider could not be reached. Try again shortly.",
  key: "The assistant is set up incorrectly, so it cannot reach the AI provider.", rejected: "The AI provider did not accept this request. Start a new conversation and try again.", length: "The reply was too long to finish. Ask a narrower question.", refused: "The AI provider declined this request. Try wording it differently.", expired: "This conversation can no longer be continued. Start a new one.",
  conversation_long: "This conversation has reached its limit. Start a new one to continue.", size: "This conversation has grown too long. Start a new one to continue.", rounds: "The assistant used all its look-ups without finishing. Ask a narrower question.", network: "The assistant could not be reached. Check your connection and try again.", unfinished: "The assistant did not return a usable answer. Try again or narrow the question.",
};
export class AssistantError extends Error { constructor(code) { super(PROBLEMS[code] ?? "The assistant could not complete this. Try again."); this.code = code; } }

const LABELS = { company_overview: "Reading the company overview", statement_lines: "Reading filed statements", assumption_history: "Checking ratio history", recent_changes: "Comparing the latest quarter", operating_metrics: "Reading operating metrics", enterprise_value: "Working out enterprise value", implied_growth: "Working out the growth the price needs", ownership: "Reading insider and fund filings",
  comparable_companies: "Finding comparable companies", compare_companies: "Comparing companies", find_datasets: "Looking up registered datasets", read_dataset: "Reading a dataset", search_public_catalogue: "Searching the public data catalogue", calculate: "Calculating" };
export function describe({ name, input }) {
  const detail = [input?.ticker, ...(input?.tickers ?? []), input?.words, input?.dataset, ...(input?.lines ?? []), input?.ratio, ...(input?.drivers ?? [])].filter(item => typeof item === "string").map(item => item.replaceAll("_", " ")).join(", ");
  return (LABELS[name] ?? name) + (detail ? `: ${detail}` : "");
}

export class Conversation {
  constructor({ endpoint, tools, ledger, registry, context, send = (...args) => fetch(...args), waits = [3000, 12000] }) { Object.assign(this, { endpoint, tools, ledger, registry, context, send, waits, messages: [], cost: 0 }); }

  // Providers have short busy spells. Wait and try twice more before giving up.
  async post(example, signal, onWait) {
    for (const wait of [...this.waits, null]) {
      try { return await this.attempt(example, signal); }
      catch (error) {
        if (!["busy", "down"].includes(error.code) || wait === null) throw error;
        onWait?.();
        await new Promise((resolve, reject) => { const stop = () => { clearTimeout(timer); reject(new DOMException("Stopped", "AbortError")); }, timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, wait); signal?.addEventListener("abort", stop, { once: true }); });
      }
    }
  }
  async attempt(example, signal) {
    let response;
    try { response = await this.send(this.endpoint + "/v1/turn", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: this.messages, ...(example ? { example: true } : {}) }), signal, credentials: "omit", referrerPolicy: "no-referrer" }); }
    catch (error) { throw error.name === "AbortError" ? error : new AssistantError("network"); }
    const reply = await response.json().catch(() => ({ error: "down" }));
    if (!response.ok || reply.error) throw new AssistantError(reply.error ?? "down");
    this.cost += reply.cost_usd ?? 0;
    return reply;
  }

  // Returns { result, steps, dropped }. A failed question is rolled back so the conversation can go on.
  async ask(text, mode, { example = false, onStep = () => {}, signal } = {}) {
    const mark = this.messages.length, steps = [], seen = new Map();
    let repaired = false, nudged = false, empty = 0;
    this.ledger.addQuestion(text);
    this.messages.push({ role: "user", text, mode, context: mark ? "" : this.context });
    try {
      for (let round = 0; round < 9; round++) {
        onStep(round ? "Weighing the evidence" : "Planning the research", steps);
        const reply = await this.post(example && !mark, signal, () => onStep("The AI provider is busy, trying again", steps)), finish = reply.calls.find(call => FINISH.has(call.name));
        this.messages.push({ role: "assistant", raw: reply.raw, sig: reply.sig });
        if (!reply.calls.length) {
          if (nudged) throw new AssistantError("unfinished");
          nudged = true;
          this.messages.push({ role: "user", text: "Finish now with the finishing tool, using the facts already returned.", mode });
          continue;
        }
        const results = [];
        let done = null;
        for (const call of reply.calls) {
          if (call === finish) {
            const checked = checkResult(call.name, call.input, this.ledger, this.registry);
            const usable = checked.result.claims?.length || checked.result.objections?.length || checked.result.assumptions?.length || checked.result.type === "answer" && checked.result.summary;
            // One chance to correct. After that, anything still untraced is left out and counted.
            if (checked.problems.length && !repaired && round < 7) { repaired = true; results.push({ id: call.id, name: call.name, failed: true, text: `Not shown yet. Fix these and call ${call.name} again:\n${checked.problems.slice(0, 14).join("\n")}\nCite the fact that holds each figure, use the figure as returned, or remove it.` }); }
            else if (!usable) throw new AssistantError("unfinished");
            else { done = checked; results.push({ id: call.id, name: call.name, failed: false, text: "Shown to the person." }); }
          } else if (finish) results.push({ id: call.id, name: call.name, failed: true, text: "Not run, because a finishing tool was called in the same turn." });
          else {
            const key = JSON.stringify([call.name, call.input]);
            onStep(describe(call), steps);
            const output = seen.get(key) ?? await this.tools.call(call.name, call.input);
            if (!seen.has(key)) { seen.set(key, output); steps.push({ label: describe(call), failed: output.failed, facts: output.facts }); }
            empty = output.failed ? empty + 1 : 0;
            results.push({ id: call.id, name: call.name, failed: output.failed, text: output.text });
          }
        }
        if (!done && (round >= 5 || empty > 5)) results.at(-1).text += "\nNote: no more look-ups are available. Finish now with what you have.";
        this.messages.push({ role: "tool", results });
        if (done) return { result: done.result, steps, dropped: done.dropped };
      }
      throw new AssistantError("rounds");
    } catch (error) { this.messages.length = mark; throw error; }
  }
}
