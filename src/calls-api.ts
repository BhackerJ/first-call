// POST /api/calls: runs one preview call on the server with memory from Meko, and saves it there.
// GET /api/calls?renter=<id>: that renter's remembered calls, read back from Meko.
// GET /api/memory?renter=<id>&q=<question>: what Meko holds that answers a question, for the page's assistant.
// Anyone can reach it, and each call uses Meko allowance that never refills, so:
// the landlord's lines come from this site's scripts, never from the request; the renter profile
// is checked field by field; and the number of remembered calls has a hard total.
import { z } from "zod";
import { runCall } from "./call";
import type { CallMemory, Lesson, Recalled } from "./memory";
import { SCENARIOS } from "./scenarios";
import type { RenterProfile } from "./types";

type Count = "calls" | "searches";
export type CallsOptions = {
  memory: CallMemory | null;   // null when no Meko key is set
  totalCalls: number;          // remembered calls for the life of the store
  totalSearches: number;       // the assistant's memory searches for the life of the store
  store: { load(key: Count): number | undefined; save(key: Count, used: number): void };
};

const RENTER_ID = /^[0-9a-f]{32}$/;
const Body = z.object({
  renterId: z.string().regex(RENTER_ID).optional(),
  listingId: z.string().max(8),
  profile: z.object({
    monthlyBudget: z.number().int().min(0).max(100_000),
    moveIn: z.string().regex(/^[A-Z][a-z]{2,8} \d{1,2}$/), // spoken on the call, e.g. "February 1"
    hasUsCredit: z.boolean(),
    hasGuarantor: z.boolean(),
    incomeProofs: z.array(z.enum(["offer_letter", "admission_letter", "overseas_bank_statement", "us_pay_stubs"])).max(4),
  }).strict(),
}).strict();

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
/** `memory: "off"` tells the page to run the call itself and say that nothing was remembered. */
const off = (status: number, reason: string) => json(status, { ok: false, memory: "off", reason });

export function createCallsApi(o: CallsOptions) {
  let used = o.store.load("calls") ?? 0, searched = o.store.load("searches") ?? 0;

  async function handle(req: Request): Promise<Response> {
    if (!o.memory) return off(503, "This site has no memory service set up.");
    if (req.method === "GET") {
      // The id is 128 random bits from Meko, so knowing it is what lets a browser read its own calls back.
      const url = new URL(req.url), renterId = url.searchParams.get("renter") ?? "";
      if (!RENTER_ID.test(renterId)) return json(400, { ok: false, reason: "That is not a renter id." });
      if (url.pathname === "/api/memory") {
        const q = (url.searchParams.get("q") ?? "").trim();
        if (!q || q.length > 300) return json(400, { ok: false, reason: "Ask one question, up to 300 characters." });
        if (searched >= o.totalSearches) return off(429, "This site's memory search allowance is used up.");
        o.store.save("searches", ++searched);
        try { return json(200, { ok: true, memory: "meko", ...await o.memory.search(renterId, q) }); }
        catch (e) { console.error("memory search failed", e instanceof Error ? e.message : e); return off(502, "The memory service did not answer."); }
      }
      try { return json(200, { ok: true, memory: "meko", renterId, calls: await o.memory.history(renterId) }); }
      catch (e) { console.error("memory read failed", e instanceof Error ? e.message : e); return off(502, "The memory service did not answer."); }
    }
    if (req.method !== "POST" || new URL(req.url).pathname !== "/api/calls") return json(405, { ok: false, reason: "Use GET, or POST to /api/calls." });
    const text = await req.text();
    if (text.length > 2_000) return json(413, { ok: false, reason: "That request is too large." });
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return json(400, { ok: false, reason: "That request is not JSON." }); }
    const parsed = Body.safeParse(raw);
    if (!parsed.success) return json(400, { ok: false, reason: "That request has a field this site does not accept." });
    const { listingId, profile } = parsed.data as { listingId: string; profile: RenterProfile };
    const scenario = SCENARIOS.find(s => s.listingId === listingId);
    if (!scenario) return json(404, { ok: false, reason: "There is no such listing." });
    if (used >= o.totalCalls) return off(429, "This site's memory allowance is used up, so calls are no longer remembered.");

    // Counted before the work, so calls arriving together cannot pass the total.
    o.store.save("calls", ++used);
    try {
      const first = !parsed.data.renterId;
      const renterId = parsed.data.renterId ?? await o.memory.openRenter();
      // A renter's first call has nothing to recall, and a search uses allowance.
      const recall = first ? { facts: [] as Recalled[], ignored: 0 } : await o.memory.recall(renterId, profile);
      const lessons: Lesson[] = await o.memory.lessons(renterId, profile);
      const result = runCall(scenario, profile, recall.facts, lessons.map(l => l.topic));
      const { learned, ...saved } = await o.memory.saveCall(renterId, result, profile, recall.facts, recall.ignored, lessons);
      return json(200, { ok: true, memory: "meko", renterId, result, recalled: recall.facts, ignored: recall.ignored, lessons, learned, saved, remaining: o.totalCalls - used });
    } catch (e) {
      o.store.save("calls", --used);
      console.error("memory call failed", e instanceof Error ? e.message : e);
      return off(502, "The memory service did not answer, so this call was not remembered.");
    }
  }
  return { handle, used: () => used };
}
