// Serves the agentic site (agentic/) and its paid-for assistant endpoint from one origin.
// Run: bun run serve:agentic
import { mkdirSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { createAssistantProxy } from "./assistant-proxy";

const num = (name: string, fallback: number) => {
  const v = process.env[name] ? Number(process.env[name]) : fallback;
  if (!Number.isFinite(v) || v < 0) throw new Error(`${name} must be a number, 0 or more`);
  return v;
};
const ROOT = resolve(import.meta.dir, "../agentic");
const model: string = JSON.parse(readFileSync(ROOT + "/first_call.network.json", "utf8")).llm_config.model_name;
const DATA = process.env.ASSISTANT_DATA_DIR || resolve(import.meta.dir, "../data");
mkdirSync(DATA, { recursive: true });

const proxy = createAssistantProxy({
  apiKey: process.env.ANTHROPIC_API_KEY ?? "",
  model,
  budgetUsd: num("ASSISTANT_BUDGET_USD", 5),
  ledgerFile: DATA + "/assistant-spend.json",
  callsPerVisitorPerDay: num("ASSISTANT_CALLS_PER_VISITOR", 150),
  priceIn: 0.1, priceOut: 0.5, // claude-haiku-5-5, prompts up to 100K tokens; the size limit keeps every prompt under that
});

// Files other agent sites may read (agentic-web spec, "Static hosting").
const PUBLIC = new Set(["/agent-manifest.json", "/first_call.network.json", "/links.json", "/agent-mcp.json", "/.well-known/nsdeploy.json", "/.well-known/nsdeploy-agent.json"]);
const NOT_SERVED = /^\/(scripts|templates|tests)(\/|$)/;

async function asset(pathname: string): Promise<Response> {
  const path = pathname === "/" ? "/index.html" : pathname;
  let full: string;
  try { full = resolve(ROOT, "." + decodeURIComponent(path)); } catch { return new Response("Not found", { status: 404 }); }
  const rel = full.slice(ROOT.length).split(sep).join("/");
  const file = Bun.file(full);
  if (!full.startsWith(ROOT + sep) || NOT_SERVED.test(rel) || !(await file.exists())) return new Response("Not found", { status: 404 });
  const headers: Record<string, string> = { "Cache-Control": rel.startsWith("/vendor/") ? "public, max-age=86400" : "no-cache" };
  if (PUBLIC.has(rel)) headers["Access-Control-Allow-Origin"] = "*";
  if (rel === "/runtime/sandbox-worker.js") headers["Content-Security-Policy"] = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";
  return new Response(file, { headers });
}

// Behind a reverse proxy, name the header it sets with the visitor's address. Unset, the socket's
// address is used, because a visitor could write that header themselves.
const IP_HEADER = process.env.CLIENT_IP_HEADER;
const server = Bun.serve({
  hostname: process.env.HOST || "127.0.0.1", port: num("PORT", 8080), idleTimeout: 120,
  fetch(req, srv) {
    const { pathname } = new URL(req.url);
    if (pathname === "/v1/chat/completions") return proxy.handle(req, (IP_HEADER && req.headers.get(IP_HEADER)) || srv.requestIP(req)?.address || "unknown");
    return asset(pathname);
  },
});
console.log(`First Call on ${server.url} | assistant key ${process.env.ANTHROPIC_API_KEY ? "set" : "NOT set"} | spent $${proxy.spent().toFixed(4)} of $${num("ASSISTANT_BUDGET_USD", 5)}`);
