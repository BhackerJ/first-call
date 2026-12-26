import { expect, test } from "bun:test";
import { runCall } from "../src/call";
import { createCallsApi } from "../src/calls-api";
import { CallMemory, report } from "../src/memory";
import { SCENARIOS } from "../src/scenarios";
import type { RenterProfile } from "../src/types";

const renter: RenterProfile = { monthlyBudget: 2800, moveIn: "February 1", hasUsCredit: false, incomeProofs: ["offer_letter"], hasGuarantor: false };
const scenario = (id: string) => SCENARIOS.find(s => s.listingId === id)!;
const RENTER = "a".repeat(32);

/** Stands in for Meko: keeps what was written and answers a search from it, plus one memory Meko wrote itself. */
function fakeMeko(fail?: string) {
  const calls: Array<{ tool: string; args: any }> = [];
  const memories: Array<{ id: string; memory: string; metadata: any; run_id: string; agent_id: string }> = [];
  const promoted = new Set<string>();
  let renters = 0;
  const turns: any[] = [];
  const meko = {
    async call(tool: string, args: any) {
      calls.push({ tool, args });
      if (tool === fail) throw new Error(`Meko ${tool} failed`);
      if (tool === "conversation_create") return { id: "abcdef"[renters++].repeat(32) };
      if (tool === "conversation_add_message") { turns.push({ renter: args.conversation_id, message_id: `m${turns.length}`, reasoning: args.reasoning, plan: args.plan, created_at: `2027-01-0${turns.length + 1}`, metadata: JSON.parse(args.metadata) }); return { message_id: turns.at(-1).message_id }; }
      if (tool === "conversation_get") return { messages: turns.filter(t => t.renter === args.conversation_id).reverse() };
      if (tool === "memory_add") { const id = `mem-${memories.length}`; memories.push({ id, memory: args.text, metadata: JSON.parse(args.metadata), run_id: args.conversation_id, agent_id: args.agent_id }); return { results: [{ id }] }; }
      // Like Meko: with run_id only that renter's memories, without it every renter's; promoted memories have left the store.
      if (tool === "memory_search") return { results: [...memories.filter(m => !promoted.has(m.id) && (!args.run_id || m.run_id === args.run_id)), { id: "auto", memory: "User reports a landlord requires a guarantor.", metadata: { meko_datapack_id: "d" } }] };
      if (tool === "memory_promote") { for (const id of args.memory_ids) promoted.add(id); return { inserted_ids: args.memory_ids }; }
      if (tool === "knowledgebase_search") return { results: [
        ...memories.filter(m => promoted.has(m.id)).map(m => ({ id: "kb-" + m.id, chunk_text: m.memory, metadata_filters: { source: "memory", agent_id: m.agent_id, memory_id: m.id } })),
        { id: "doc-1", chunk_text: "Section: First Call calling rules\n\nSaid first that it is an AI and that the call is transcribed.", metadata_filters: {} },
      ] };
      if (tool === "artifact_put") return { content_hash: "h" };
      throw new Error("unexpected tool " + tool);
    },
  };
  return { meko: meko as any, calls, memories };
}

test("a saved call writes one memory per fact, each with the landlord's exact words", async () => {
  const f = fakeMeko(), memory = new CallMemory(f.meko);
  const r = runCall(scenario("L2"), renter, []);
  const saved = await memory.saveCall(RENTER, r, renter, []);
  expect(saved.memoryIds.length).toBe(r.facts.length);
  expect(f.memories.map(m => m.metadata.quote)).toEqual(r.facts.map(x => x.quote));
  const turn = f.calls.find(c => c.tool === "conversation_add_message")!.args;
  expect(turn.reasoning).toMatch(/nothing was recalled/);
  expect(turn.seed).toBe(`${RENTER}:L2`);
  // Meko writes its own memories from `input`; it must not carry the landlord's wording.
  for (const fact of r.facts) expect(turn.input).not.toContain(fact.quote);
});

test("recall returns only memories with a quote, and they move the blocking topics up on the next call", async () => {
  const f = fakeMeko(), memory = new CallMemory(f.meko);
  await memory.saveCall(RENTER, runCall(scenario("L2"), renter, []), renter, []);
  const recall = await memory.recall(RENTER, renter);
  expect(recall.ignored).toBe(1);
  expect(recall.facts.every(x => x.quote && x.memoryId && x.address === "88 Alder Avenue")).toBe(true);
  expect(f.calls.filter(c => c.tool === "memory_search").at(-1)!.args.run_id).toBe(RENTER);

  // One landlord can answer a topic twice; both answers are kept. The same answer saved twice is kept once.
  const vague = runCall(scenario("L3"), renter, []);
  await memory.saveCall(RENTER, vague, renter, []);
  await memory.saveCall(RENTER, vague, renter, []);
  expect((await memory.recall(RENTER, renter)).facts.filter(x => x.listingId === "L3").map(x => x.quote)).toEqual(vague.facts.map(x => x.quote));

  const second = runCall(scenario("L1"), renter, recall.facts);
  await memory.saveCall(RENTER, second, renter, recall.facts);
  const turn = f.calls.filter(c => c.tool === "conversation_add_message").at(-1)!.args;
  const blocker = recall.facts.find(x => x.blocks)!;
  expect(turn.reasoning).toContain(blocker.quote);
  expect(turn.reasoning).toContain(blocker.memoryId);
  expect(turn.plan[1]).toMatch(/moved up/);
  expect(JSON.parse(turn.metadata).recalled).toEqual(recall.facts);
  expect(report(second, recall.facts)).toContain(`memory ${blocker.memoryId}`);
});

const post = (body: unknown) => new Request("http://x/api/calls", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
const api = (f: ReturnType<typeof fakeMeko> | null, totalCalls = 5) => {
  const counts: Record<string, number> = {};
  return createCallsApi({ memory: f && new CallMemory(f.meko), totalCalls, totalSearches: 2, store: { load: k => counts[k], save: (k, n) => { counts[k] = n; } } });
};

test("the endpoint runs the call from this site's script and remembers it", async () => {
  const f = fakeMeko(), calls = api(f);
  const first = await (await calls.handle(post({ listingId: "L2", profile: renter }))).json() as any;
  expect(first).toMatchObject({ ok: true, memory: "meko", renterId: RENTER, recalled: [], remaining: 4 });
  expect(f.calls.some(c => c.tool === "memory_search" && c.args.run_id)).toBe(false); // a first call has nothing of its own to recall
  const second = await (await calls.handle(post({ renterId: first.renterId, listingId: "L1", profile: renter }))).json() as any;
  expect(second.recalled.length).toBe(first.result.facts.length);
  expect(second.result.transcript.find((t: any) => /moved up|earlier call/i.test(t.why ?? ""))).toBeTruthy();

  // The page can be rebuilt from Meko alone: both calls come back whole, oldest first.
  const back = await (await calls.handle(new Request(`http://x/api/calls?renter=${RENTER}`))).json() as any;
  expect(back.calls.map((c: any) => c.result.listingId)).toEqual(["L2", "L1"]);
  expect(back.calls[1]).toMatchObject({ result: second.result, recalled: second.recalled, saved: second.saved });
  expect(back.calls[1].reasoning).toMatch(/memory mem-/);
  expect((await calls.handle(new Request("http://x/api/calls?renter=nope"))).status).toBe(400);
});

test("the endpoint refuses what it should, and says when a call was not remembered", async () => {
  const f = fakeMeko();
  const status = async (c: ReturnType<typeof api>, body: unknown) => (await c.handle(post(body))).status;
  expect(await status(api(f), "{")).toBe(400);
  expect(await status(api(f), { listingId: "L2", profile: { ...renter, nationality: "any" } })).toBe(400);
  expect(await status(api(f), { listingId: "L2", profile: renter, transcript: [] })).toBe(400);
  expect(await status(api(f), { listingId: "L99", profile: renter })).toBe(404);
  expect(await status(api(f), { renterId: "../x", listingId: "L2", profile: renter })).toBe(400);
  expect(f.calls.length).toBe(0);
  expect(await (await api(null).handle(post({ listingId: "L2", profile: renter }))).json()).toMatchObject({ ok: false, memory: "off" });

  const capped = api(f, 1);
  expect(await status(capped, { listingId: "L2", profile: renter })).toBe(200);
  const over = await capped.handle(post({ listingId: "L1", profile: renter }));
  expect(over.status).toBe(429);
  expect(await over.json()).toMatchObject({ memory: "off" });

  // A Meko failure is reported as not remembered, and does not use up the allowance.
  const broken = api(fakeMeko("memory_add"), 1);
  expect(await (await broken.handle(post({ listingId: "L2", profile: renter }))).json()).toMatchObject({ ok: false, memory: "off" });
  expect(broken.used()).toBe(0);
});

const other = { ...renter, hasGuarantor: true };

test("two landlords blocking the same kind of renter make one shared lesson, and a new renter's first call starts from it", async () => {
  const f = fakeMeko(), calls = api(f, 20);
  const call = async (body: unknown) => (await calls.handle(post(body))).json() as Promise<any>;
  // Renter one: the first blocking landlord is not a lesson yet.
  const one = await call({ listingId: "L2", profile: renter });
  expect(one.learned).toEqual([]);
  expect(f.calls.some(c => c.tool === "memory_promote")).toBe(false);
  // A second landlord says the same to the same kind of renter: now it is a lesson, with both landlords' words.
  const two = await call({ renterId: one.renterId, listingId: "L4", profile: renter });
  const credit = two.learned.find((l: any) => l.topic === "credit");
  expect(credit.evidence.map((e: any) => e.address).sort()).toEqual(["230 Cedar Lane", "88 Alder Avenue"]);
  expect(credit.trait).toBe("no U.S. credit history and no guarantor");

  // A different renter with the same qualifications: the first call already asks about credit early, and says why.
  f.calls.length = 0;
  const fresh = await call({ listingId: "L1", profile: { ...renter, incomeProofs: ["us_pay_stubs"] } });
  expect(fresh.recalled).toEqual([]);
  expect(fresh.lessons.map((l: any) => l.topic)).toContain("credit");
  expect(fresh.result.transcript.find((t: any) => /Question 2 of 5: credit\. Moved up because landlords told other renters/.test(t.why ?? ""))).toBeTruthy();
  const turn = f.calls.find(c => c.tool === "conversation_add_message")!.args;
  expect(turn.reasoning).toContain(`shared lesson (lesson ${credit.lessonId})`);
  expect(turn.reasoning).not.toContain(one.renterId); // a lesson carries landlords' words, never whose call it was
  // The lesson is written once: the same blocker again does not write another.
  await call({ renterId: fresh.renterId, listingId: "L2", profile: renter });
  expect(f.calls.filter(c => c.tool === "memory_promote")).toEqual([]);

  // A renter with different qualifications does not get it.
  const withGuarantor = await call({ listingId: "L1", profile: other });
  expect(withGuarantor.lessons).toEqual([]);
});

test("the assistant's search returns this renter's quoted facts and shared knowledge, within its own allowance", async () => {
  const f = fakeMeko(), calls = api(f, 20);
  const a = await (await calls.handle(post({ listingId: "L2", profile: renter }))).json() as any;
  const b = await (await calls.handle(post({ listingId: "L1", profile: renter }))).json() as any;
  const get = (q: string, id = a.renterId) => calls.handle(new Request(`http://x/api/memory?renter=${id}&q=${encodeURIComponent(q)}`));
  const found = await (await get("is a guarantor required")).json() as any;
  expect(found.facts.length).toBeGreaterThan(0);
  expect(found.facts.every((x: any) => x.address === "88 Alder Avenue" && x.quote)).toBe(true); // never the other renter's
  expect(found.knowledge).toContainEqual({ kind: "document", id: "doc-1", text: expect.stringContaining("calling rules") });
  expect(b.renterId).not.toBe(a.renterId);
  expect((await get("")).status).toBe(400);
  expect((await calls.handle(new Request("http://x/api/memory?renter=nope&q=x"))).status).toBe(400);
  expect((await calls.handle(new Request(`http://x/api/memory?renter=${a.renterId}&q=x`, { method: "POST", body: "{}" }))).status).toBe(405);
  expect((await get("again")).status).toBe(200);
  expect((await get("a third time")).status).toBe(429);
});
