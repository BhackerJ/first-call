// Pays for visitors' assistant messages, up to a hard total. The browser calls it with no key;
// this adds the site's key and asks Claude. Anyone can reach it, so everything that costs money is
// decided here: the model, the output length, the request size and the spending cap.
// The agentic-web runtime speaks the OpenAI chat format, so requests and replies are translated.
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync, renameSync, writeFileSync } from "node:fs";

export type ProxyOptions = {
  apiKey: string;
  model: string;               // the one model this site pays for
  budgetUsd: number;           // total for the life of the ledger file, not per day
  ledgerFile: string;
  callsPerVisitorPerDay: number;
  priceIn: number;             // USD per million tokens
  priceOut: number;
  fetch?: typeof fetch;
  now?: () => Date;
};

const MAX_BODY_BYTES = 100_000;
const MAX_OUTPUT_TOKENS = 4_000;
const TOOL_OVERHEAD_TOKENS = 1_000; // what the API adds to the prompt when tools are sent
const OWN_KEY = "To keep going, add your own key in AI model settings.";

/** Money spent so far, on disk, so a restart does not reset the cap. */
class Ledger {
  private spent: number;
  constructor(private file: string) {
    let text = '{"spentUsd":0}';
    try { text = readFileSync(file, "utf8"); } catch (e: any) { if (e.code !== "ENOENT") throw e; }
    this.spent = JSON.parse(text).spentUsd;
    // An unreadable total must stop the server, not start again from zero.
    if (!Number.isFinite(this.spent) || this.spent < 0) throw new Error(`${file} has no valid spentUsd`);
    this.add(0); // fails now, not on the first visitor, if the file cannot be written
  }
  get total() { return this.spent; }
  add(usd: number) {
    this.spent = Math.max(0, this.spent + usd);
    writeFileSync(this.file + ".tmp", JSON.stringify({ spentUsd: this.spent }));
    renameSync(this.file + ".tmp", this.file);
  }
}

// The runtime shows a plain-text error to the visitor as written.
const refuse = (status: number, text: string) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** OpenAI chat messages and function tools as a Claude request, or null for anything but text. */
function toClaude(raw: any, model: string): Anthropic.MessageCreateParamsStreaming | null {
  if (!Array.isArray(raw.messages)) return null;
  const system: string[] = [];
  const messages: Array<{ role: "user" | "assistant"; content: Anthropic.ContentBlockParam[] }> = [];
  const add = (role: "user" | "assistant", block: Anthropic.ContentBlockParam) => {
    const last = messages.at(-1);
    if (last?.role === role) last.content.push(block); else messages.push({ role, content: [block] });
  };
  try {
    for (const m of raw.messages) {
      const text = m.content ?? "";
      if (typeof text !== "string") return null;
      if (m.role === "system") system.push(text);
      else if (m.role === "tool") add("user", { type: "tool_result", tool_use_id: m.tool_call_id, content: text });
      else if (m.role === "user" || m.role === "assistant") {
        if (text.trim()) add(m.role, { type: "text", text });
        for (const c of m.role === "assistant" ? m.tool_calls ?? [] : [])
          add("assistant", { type: "tool_use", id: c.id, name: c.function.name, input: JSON.parse(c.function.arguments || "{}") });
      } else return null;
    }
    const tools = (raw.tools ?? []).map((t: any) => {
      if (t.type !== "function") throw new Error("not a function tool");
      return { name: t.function.name, description: t.function.description, input_schema: t.function.parameters };
    });
    if (messages[0]?.role !== "user") return null;
    return {
      model, max_tokens: MAX_OUTPUT_TOKENS, stream: true, messages,
      // Thinking blocks must be sent back with tool results, and the chat format has no place for them.
      thinking: { type: "disabled" },
      ...(system.length ? { system: system.join("\n\n") } : {}), ...(tools.length ? { tools } : {}),
    };
  } catch { return null; }
}

/** Claude's stream as OpenAI chat chunks. `settle` gets the token counts only if the reply finished. */
async function* toChatChunks(events: AsyncIterable<Anthropic.RawMessageStreamEvent>, model: string, noArgs: Set<string>, settle: (input: number, output: number) => void) {
  const chunk = (delta: object, finish: string | null = null, usage?: object) =>
    `data: ${JSON.stringify({ object: "chat.completion.chunk", model, choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`;
  let input = 0, output = 0, tool = -1, skipArgs = false, spoke = false, stop: string | null = null;
  for await (const e of events) {
    if (e.type === "message_start") {
      const u = e.message.usage;
      input = u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    } else if (e.type === "content_block_start" && e.content_block.type === "tool_use") {
      skipArgs = noArgs.has(e.content_block.name); // the model sometimes makes up an argument for these
      yield chunk({ tool_calls: [{ index: ++tool, id: e.content_block.id, type: "function", function: { name: e.content_block.name, arguments: "" } }] });
    } else if (e.type === "content_block_delta" && e.delta.type === "text_delta") {
      spoke = true;
      yield chunk({ content: e.delta.text });
    } else if (e.type === "content_block_delta" && e.delta.type === "input_json_delta") {
      if (!skipArgs) yield chunk({ tool_calls: [{ index: tool, function: { arguments: e.delta.partial_json } }] });
    } else if (e.type === "message_delta") {
      output = e.usage.output_tokens;
      stop = e.delta.stop_reason;
    } else if (e.type === "message_stop") {
      settle(input, output);
      if (stop === "refusal" && !spoke) yield chunk({ content: "I can't help with that here. Ask me about these listings or your next call." });
      yield chunk({}, stop === "tool_use" ? "tool_calls" : stop === "max_tokens" ? "length" : "stop", { prompt_tokens: input, completion_tokens: output, total_tokens: input + output });
      yield "data: [DONE]\n\n";
    }
  }
}

export function createAssistantProxy(o: ProxyOptions) {
  const ledger = new Ledger(o.ledgerFile);
  // No automatic retries: each attempt may be billed, and only one is held for.
  const client = o.apiKey ? new Anthropic({ apiKey: o.apiKey, maxRetries: 0, ...(o.fetch ? { fetch: o.fetch } : {}) }) : null;
  const now = o.now ?? (() => new Date());
  let day = "", calls = new Map<string, number>();

  async function handle(req: Request, visitor: string): Promise<Response> {
    if (req.method !== "POST") return refuse(405, "Use POST.");
    // JSON only: a cross-site page then needs a CORS preflight, which this server never grants.
    if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return refuse(415, "Send JSON.");
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return refuse(413, "This chat is too long. Select New chat to start again.");
    const text = await req.text();
    if (Buffer.byteLength(text) > MAX_BODY_BYTES) return refuse(413, "This chat is too long. Select New chat to start again.");
    let raw: any;
    try { raw = JSON.parse(text); } catch { return refuse(400, "That request is not valid JSON."); }
    if (raw?.model !== o.model) return refuse(400, `This site does not pay for that model. ${OWN_KEY}`);
    const ask = toClaude(raw, o.model);
    if (!ask) return refuse(400, "This site only pays for text messages.");
    if (!client) return refuse(503, `The free assistant is not set up here. ${OWN_KEY}`);

    const today = now().toISOString().slice(0, 10);
    if (today !== day) { day = today; calls = new Map(); }
    const used = calls.get(visitor) ?? 0;
    if (used >= o.callsPerVisitorPerDay) return refuse(429, `You have used today's free messages. ${OWN_KEY}`);

    // Hold the most this call could cost before sending it, so calls in flight at the same time
    // cannot pass the cap together. A token is at least one byte, so bytes bound the input.
    const hold = ((Buffer.byteLength(JSON.stringify(ask)) + TOOL_OVERHEAD_TOKENS) * o.priceIn + MAX_OUTPUT_TOKENS * o.priceOut) / 1e6;
    if (ledger.total + hold > o.budgetUsd) return refuse(429, `This site's free allowance is used up. ${OWN_KEY}`);
    ledger.add(hold);
    calls.set(visitor, used + 1);

    let events;
    try {
      events = await client.messages.create(ask, { signal: req.signal });
    } catch (e) {
      const status = e instanceof Anthropic.APIError ? e.status : undefined;
      console.error("assistant upstream", status, String(e).slice(0, 300));
      if (status && status < 500) ledger.add(-hold); // refused, so not billed; anything else keeps the hold
      return refuse(502, "The AI provider did not answer. Try again later, or add your own key in AI model settings.");
    }
    const noArgs = new Set((ask.tools ?? []).flatMap(t => "input_schema" in t && !Object.keys(t.input_schema.properties ?? {}).length ? [t.name] : []));
    const chunks = toChatChunks(events, o.model, noArgs, (input, output) => ledger.add((input * o.priceIn + output * o.priceOut) / 1e6 - hold));
    const encoder = new TextEncoder();
    // A reply cut short, by the visitor or the provider, never settles, so it keeps the full hold.
    return new Response(new ReadableStream({
      async pull(c) {
        const { value, done } = await chunks.next();
        if (done) c.close(); else c.enqueue(encoder.encode(value));
      },
      cancel() { events.controller.abort(); },
    }), { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
  }

  return { handle, spent: () => ledger.total };
}
