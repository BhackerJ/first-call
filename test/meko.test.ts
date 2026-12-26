// The Meko client against a stand-in server. No test reaches the real Meko.
import { expect, test } from "bun:test";
import { Meko, MekoError } from "../src/meko";

type Sent = { headers: Record<string, string>; body: { id?: number; method: string; params?: any } };

/** A stand-in for Meko's MCP endpoint. `answer` gives the result of each tools/call. */
function server(answer: (name: string, args: any) => unknown, opts: { sse?: boolean; status?: number } = {}) {
  const sent: Sent[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    sent.push({ headers: init.headers as Record<string, string>, body });
    if (opts.status) return new Response("no", { status: opts.status });
    const headers: Record<string, string> = { "mcp-session-id": "s1" };
    if (body.id === undefined) return new Response(null, { status: 202, headers });
    const result = body.method === "tools/call" ? answer(body.params.name, body.params.arguments)
      : body.method === "tools/list" ? { tools: [{ name: "memory_add" }] } : {};
    const reply = JSON.stringify({ jsonrpc: "2.0", id: body.id, result });
    return opts.sse
      ? new Response(`event: message\ndata: ${reply}\n\n`, { headers: { ...headers, "content-type": "text/event-stream" } })
      : new Response(reply, { headers: { ...headers, "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { sent, fetchFn };
}
const text = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });

test("a tool call connects once, sends the key and the datapack, and returns the parsed answer", async () => {
  const s = server(() => text({ results: [{ id: "m1" }] }));
  const meko = new Meko({ apiKey: "k", datapackId: "dp", fetch: s.fetchFn });
  expect(await meko.call("memory_search", { query: "credit" })).toEqual({ results: [{ id: "m1" }] });
  await meko.call("memory_search", { query: "income" });
  expect(s.sent.map(m => m.body.method)).toEqual(["initialize", "notifications/initialized", "tools/call", "tools/call"]);
  expect(s.sent[0].headers.authorization).toBe("Bearer k");
  expect(s.sent[2].headers["mcp-session-id"]).toBe("s1");
  expect(s.sent[2].body.params).toEqual({ name: "memory_search", arguments: { datapack_id: "dp", query: "credit" } });
});

test("an event-stream answer is read the same way", async () => {
  const s = server(() => text({ ok: true }), { sse: true });
  expect(await new Meko({ apiKey: "k", datapackId: "dp", fetch: s.fetchFn }).call("memory_add", { text: "x" })).toEqual({ ok: true });
});

test("an error inside a normal result is thrown, not returned as an empty answer", async () => {
  const s = server(() => text({ error: "free_tier_limit_reached", metric_name: "memory_searches" }));
  const meko = new Meko({ apiKey: "k", datapackId: "dp", fetch: s.fetchFn });
  const err = await meko.call("memory_search", { query: "x" }).catch(e => e);
  expect(err).toBeInstanceOf(MekoError);
  expect(err.detail).toMatchObject({ metric_name: "memory_searches" });
});

test("a refused key is an error that names the status", async () => {
  const s = server(() => ({}), { status: 401 });
  await expect(new Meko({ apiKey: "bad", datapackId: "dp", fetch: s.fetchFn }).tools()).rejects.toThrow("Meko answered 401");
});

test("a missing key is refused before any request", () => {
  expect(() => new Meko({ apiKey: "", datapackId: "dp" })).toThrow("MEKO_API_KEY is not set");
});
