import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAssistantProxy, type ProxyOptions } from "../src/assistant-proxy";

spyOn(console, "error").mockImplementation(() => {});
let sent: Array<{ url: string; init: any; body: any }> = [];
afterEach(() => { sent = []; });
const sse = (...events: any[]) => events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
const start = (input: number) => ({ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-x", content: [], stop_reason: null, usage: { input_tokens: input, output_tokens: 1 } } });
const end = (output: number, stop = "end_turn") => [{ type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: output } }, { type: "message_stop" }];
const words = (t: string) => [{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: t } }, { type: "content_block_stop", index: 0 }];
const reply = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": status === 200 ? "text/event-stream" : "application/json" } });
const hi = (input = 900, output = 100) => reply(sse(start(input), ...words("hi"), ...end(output)));
const file = () => join(mkdtempSync(join(tmpdir(), "fc-")), "spend.json");
const make = (o: Partial<ProxyOptions> = {}, answer: () => Response | Promise<Response> = () => hi()) => createAssistantProxy({
  apiKey: "site-secret", model: "claude-x", budgetUsd: 1, ledgerFile: file(), callsPerVisitorPerDay: 100, priceIn: 1, priceOut: 1,
  fetch: (async (url: any, init: any) => { sent.push({ url: String(url), init, body: JSON.parse(init.body) }); return answer(); }) as any, ...o,
});
const chunks = async (r: Response) => (await r.text()).split("\n\n").filter(x => x.startsWith("data: {")).map(x => JSON.parse(x.slice(6)));
const post = (body: any, headers = {}) => new Request("http://site/v1/chat/completions", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const ask = (extra = {}) => post({ model: "claude-x", messages: [{ role: "user", content: "hello" }], stream: true, ...extra });

test("the reply arrives as chat chunks and is charged by its token counts", async () => {
  const p = make();
  const c = await chunks(await p.handle(ask(), "a"));
  expect(c.map(x => x.choices[0].delta.content ?? "").join("")).toBe("hi");
  expect(c.at(-1)).toMatchObject({ choices: [{ finish_reason: "stop" }], usage: { prompt_tokens: 900, completion_tokens: 100 } });
  expect(p.spent()).toBeCloseTo(0.001, 9);
});

test("a tool round trip keeps its ids, arguments and order both ways", async () => {
  const toolReply = reply(sse(start(10), { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t9", name: "website_x", input: {} } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"a":' } }, { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "1}" } }, ...end(5, "tool_use")));
  const parameters = { type: "object", properties: { a: { type: "number" } } };
  const call = (id: string) => ({ id, type: "function", function: { name: "website_x", arguments: '{"b":2}' } });
  const c = await chunks(await make({}, () => toolReply).handle(ask({
    tools: [{ type: "function", function: { name: "website_x", description: "d", parameters } }],
    messages: [{ role: "system", content: "S" }, { role: "user", content: "u" }, { role: "assistant", content: null, tool_calls: [call("t1"), call("t2")] },
      { role: "tool", tool_call_id: "t1", name: "website_x", content: "r1" }, { role: "tool", tool_call_id: "t2", content: "r2" }, { role: "user", content: "more" }],
  }), "a"));
  const calls = c.flatMap(x => x.choices[0].delta.tool_calls ?? []);
  expect(calls[0]).toMatchObject({ index: 0, id: "t9", function: { name: "website_x" } });
  expect(calls.map(x => x.function.arguments).join("")).toBe('{"a":1}');
  expect(c.at(-1).choices[0].finish_reason).toBe("tool_calls");
  expect(sent[0].body).toMatchObject({ system: "S", tools: [{ name: "website_x", description: "d", input_schema: parameters }], messages: [
    { role: "user", content: [{ type: "text", text: "u" }] },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", input: { b: 2 } }, { type: "tool_use", id: "t2" }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "r1" }, { type: "tool_result", tool_use_id: "t2", content: "r2" }, { type: "text", text: "more" }] },
  ] });
});

test("made-up arguments for a tool that takes none are dropped", async () => {
  const body = sse(start(10), { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t9", name: "website_x", input: {} } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"$PARAMETER_NAME":""}' } }, ...end(5, "tool_use"));
  const c = await chunks(await make({}, () => reply(body)).handle(ask({ tools: [{ type: "function", function: { name: "website_x", description: "d", parameters: { type: "object", properties: {} } } }] }), "a"));
  expect(c.flatMap(x => x.choices[0].delta.tool_calls ?? []).map(x => x.function.arguments).join("")).toBe("");
});

test("the site's key goes only to Claude, and a visitor's key goes nowhere", async () => {
  const r = await make().handle(post({ model: "claude-x", messages: [{ role: "user", content: "x" }] }, { Authorization: "Bearer visitor" }), "a");
  expect(sent[0].url).toStartWith("https://api.anthropic.com/v1/messages");
  expect(new Headers(sent[0].init.headers).get("authorization")).toBe("Bearer site-secret");
  expect(JSON.stringify([sent, [...new Headers(sent[0].init.headers)]])).not.toContain("visitor");
  expect((await r.text()) + JSON.stringify([...r.headers])).not.toContain("site-secret");
});

test("the caller cannot raise the cost: model, length and extra options are ours", async () => {
  const p = make();
  await p.handle(ask({ max_tokens: 1e6, n: 50, models: ["big"], plugins: [{ id: "web" }] }), "a");
  expect(sent[0].body.model).toBe("claude-x");
  expect(sent[0].body.max_tokens).toBe(4000);
  for (const k of ["n", "models", "plugins"]) expect(sent[0].body).not.toHaveProperty(k);
  sent = [];
  for (const bad of [{ model: "big" }, { model: "constructor" }, { messages: [{ role: "user", content: [{ type: "image_url" }] }] }, { tools: [{ type: "web_search" }] }, { messages: "x" }]) expect((await p.handle(ask(bad), "a")).status).toBe(400);
  expect((await p.handle(ask({ messages: [{ role: "user", content: "é".repeat(60_000) }] }), "a")).status).toBe(413);
  expect((await p.handle(post("null"), "a")).status).toBe(400);
  expect((await p.handle(post("{}", { "Content-Type": "text/plain" }), "a")).status).toBe(415);
  expect(sent).toHaveLength(0);
});

test("fifty calls at once cannot pass the cap", async () => {
  const gate = Promise.withResolvers<void>();
  const p = make({ budgetUsd: 0.05 }, async () => { await gate.promise; return hi(1000, 4000); }); // each really costs about its hold
  const all = Array.from({ length: 50 }, (_, i) => p.handle(ask(), "v" + i));
  await Bun.sleep(5);
  expect(p.spent()).toBeLessThanOrEqual(0.05);
  gate.resolve();
  const rs = await Promise.all(all);
  await Promise.all(rs.map(r => r.text()));
  expect(sent.length).toBeGreaterThan(5);
  expect(sent.length).toBeLessThan(15);
  expect(p.spent()).toBeLessThanOrEqual(0.05);
  const last = rs.find(r => r.status === 429)!;
  expect(last.headers.get("Content-Type")).toStartWith("text/plain");
});

test("when the reply breaks off, or the visitor leaves midway, the full hold stays charged", async () => {
  const a = make({}, () => reply(sse(start(5), ...words("hi"))));
  await (await a.handle(ask(), "a")).text();
  expect(a.spent()).toBeGreaterThan(0.004);
  const b = make();
  await (await b.handle(ask(), "a")).body!.cancel();
  expect(b.spent()).toBeGreaterThan(0.004);
  const c = make({}, () => { throw new Error("down"); });
  expect((await c.handle(ask(), "a")).status).toBe(502);
  expect(c.spent()).toBeGreaterThan(0.004);
});

test("a call the provider refused is not charged, and its message is not passed on", async () => {
  const p = make({}, () => reply('{"error":{"message":"secret detail"}}', 401));
  const r = await p.handle(ask(), "a");
  expect(r.status).toBe(502);
  expect(await r.text()).not.toContain("secret detail");
  expect(p.spent()).toBeCloseTo(0, 9);
});

test("each visitor has a daily limit, which resets the next day", async () => {
  let t = new Date("2027-01-05T10:00:00Z");
  const p = make({ callsPerVisitorPerDay: 2, now: () => t });
  const s = async (v: string) => (await p.handle(ask(), v)).status;
  expect([await s("a"), await s("a"), await s("a"), await s("b")]).toEqual([200, 200, 429, 200]);
  t = new Date("2027-01-06T10:00:00Z");
  expect(await s("a")).toBe(200);
});

test("the total survives a restart, and a damaged total stops the server", async () => {
  const f = file();
  await (await make({ ledgerFile: f }).handle(ask(), "a")).text();
  expect(make({ ledgerFile: f }).spent()).toBeCloseTo(0.001, 9);
  expect(JSON.parse(readFileSync(f, "utf8")).spentUsd).toBeCloseTo(0.001, 9);
  writeFileSync(f, '{"spentUsd":null}');
  expect(() => make({ ledgerFile: f })).toThrow("no valid spentUsd");
});

test("without a key nothing is sent", async () => {
  expect((await make({ apiKey: "" }).handle(ask(), "a")).status).toBe(503);
  expect(sent).toHaveLength(0);
});
