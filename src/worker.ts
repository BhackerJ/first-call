// Cloudflare Worker: serves the agentic site (agentic/) and its paid-for assistant endpoint from
// one origin. Local: bun run serve:agentic. Files are served by Cloudflare itself; response headers
// for them are in agentic/_headers.
import network from "../agentic/first_call.network.json";
import { createAssistantProxy, type SpendState } from "./assistant-proxy";
import { createCallsApi } from "./calls-api";
import { Meko } from "./meko";
import { CallMemory } from "./memory";

type Env = {
  ANTHROPIC_API_KEY?: string;
  ASSISTANT_BUDGET_USD: string;
  ASSISTANT_CALLS_PER_VISITOR: string;
  MEKO_API_KEY?: string;
  MEKO_DATAPACK_ID?: string;
  MEMORY_CALLS_TOTAL: string;
  MEMORY_SEARCHES_TOTAL: string;
  ASSETS: { fetch(url: URL): Promise<Response> };
  ASSISTANT: { getByName(name: string): { fetch(req: Request): Promise<Response> } };
};
type Storage = { kv: { get<T>(key: string): T | undefined; put(key: string, value: unknown): void } };

const num = (name: string, value: string) => {
  const v = Number(value);
  if (!value || !Number.isFinite(v) || v < 0) throw new Error(`${name} must be a number, 0 or more`);
  return v;
};

/** The one object every assistant call and remembered call goes through, so each total is counted in a single place.
    Cloudflare sends nothing out of it until its writes are stored, so a hold is saved before it is spent. */
export class Assistant {
  private proxy;
  private calls;
  constructor(ctx: { storage: Storage }, env: Env) {
    this.calls = createCallsApi({
      // Lessons live in one datapack's knowledge base, so memory is on only when that datapack is named.
      memory: env.MEKO_API_KEY && env.MEKO_DATAPACK_ID ? new CallMemory(new Meko({ apiKey: env.MEKO_API_KEY, datapackId: env.MEKO_DATAPACK_ID })) : null,
      totalCalls: num("MEMORY_CALLS_TOTAL", env.MEMORY_CALLS_TOTAL),
      totalSearches: num("MEMORY_SEARCHES_TOTAL", env.MEMORY_SEARCHES_TOTAL),
      store: { load: key => ctx.storage.kv.get<number>(`memory-${key}`), save: (key, n) => ctx.storage.kv.put(`memory-${key}`, n) },
    });
    this.proxy = createAssistantProxy({
      apiKey: env.ANTHROPIC_API_KEY ?? "",
      model: network.llm_config.model_name,
      budgetUsd: num("ASSISTANT_BUDGET_USD", env.ASSISTANT_BUDGET_USD),
      callsPerVisitorPerDay: num("ASSISTANT_CALLS_PER_VISITOR", env.ASSISTANT_CALLS_PER_VISITOR),
      store: { load: () => ctx.storage.kv.get<SpendState>("spend"), save: s => ctx.storage.kv.put("spend", s) },
      priceIn: 0.1, priceOut: 0.5, // claude-haiku-5-5, prompts up to 100K tokens; the size limit keeps every prompt under that
    });
  }
  fetch(req: Request) {
    if (new URL(req.url).pathname.startsWith("/api/")) return this.calls.handle(req);
    return this.proxy.handle(req, req.headers.get("CF-Connecting-IP") ?? "unknown"); // set by Cloudflare, not by the visitor
  }
}

// Reached only when no file matches the path.
export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/v1/chat/completions" || url.pathname === "/api/calls" || url.pathname === "/api/memory") return env.ASSISTANT.getByName("total").fetch(req);
    if (url.pathname === "/") return env.ASSETS.fetch(new URL("/index.html", url));
    return new Response("Not found", { status: 404 });
  },
};
