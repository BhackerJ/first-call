// What First Call remembers between calls, kept in Meko.
//
// One Meko conversation per renter holds that renter's calls. Each call is one saved turn with the
// reason for the question order; each thing a landlord said is one memory that carries the
// landlord's exact words; the report the renter reads is an artifact. The turn is written last and
// carries the whole call, so a renter's page can be rebuilt from Meko alone.
//
// Meko also writes memories of its own from saved turns. Those are paraphrases with no quote
// (in a trial it turned "no credit history" into "no rental history"), so recall() uses only
// memories this file wrote, and counts the rest as ignored.
import type { Meko } from "./meko";
import { planQuestions } from "./planner";
import type { CallResult, Fact, RenterProfile, Topic } from "./types";

// Three roles share the one datapack. Meko attributes every read and write to one of them.
const CALLER = "first-call:caller";   // owns the conversation: places the call
const READER = "first-call:reader";   // turns a call into quoted facts
const PLANNER = "first-call:planner"; // reads memory to order the next call's questions

/** A fact from an earlier call, with where it came from. */
export type Recalled = Fact & { memoryId: string; listingId: string; address: string };
export type Recall = { facts: Recalled[]; ignored: number };
export type Saved = { messageId: string; memoryIds: string[]; reportHash: string };
/** One remembered call, as read back from Meko. */
export type PastCall = { result: CallResult; recalled: Recalled[]; ignored: number; saved: Saved; when: string; reasoning: string; plan: string[] };

type FactMeta = { kind: "fact"; listingId: string; address: string; topic: Topic; summary: string; quote: string; blocks: boolean };
type MemoryRow = { id: string; memory?: string; metadata?: Partial<FactMeta> | null };

const TOPICS: Topic[] = ["availability", "income", "credit", "guarantor", "viewing"];
const isFact = (m: MemoryRow["metadata"]): m is FactMeta =>
  !!m && m.kind === "fact" && typeof m.quote === "string" && !!m.quote && typeof m.summary === "string"
  && typeof m.address === "string" && typeof m.listingId === "string" && TOPICS.includes(m.topic as Topic) && typeof m.blocks === "boolean";

const b64 = (text: string) => { let s = ""; for (const b of new TextEncoder().encode(text)) s += String.fromCharCode(b); return btoa(s); };

const describe = (p: RenterProfile) =>
  `${p.hasUsCredit ? "U.S. credit history" : "no U.S. credit history"}, ${p.hasGuarantor ? "a guarantor" : "no guarantor"}, documents: ${p.incomeProofs.join(", ") || "none"}`;

/** The report a renter reads after a call. Every answer keeps the landlord's words. */
export function report(r: CallResult, recalled: Recalled[]): string {
  const moved = recalled.filter(f => f.blocks);
  return [
    `# Call report: ${r.address}`,
    `Outcome: ${r.outcome.replace(/_/g, " ")}. Preview call: a scripted landlord answered and nothing was dialed.`,
    "## What the landlord said",
    ...(r.facts.length ? r.facts.map(f => `- **${f.topic}**: ${f.summary}${f.blocks ? " (could block you)" : ""}\n  > ${f.quote}`) : ["- Nothing was learned on this call."]),
    ...(r.openQuestions.length ? ["## Questions only you can answer", ...r.openQuestions.map(q => `- ${q}`)] : []),
    "## Why the questions were asked in this order",
    ...(moved.length
      ? moved.map(f => `- ${f.topic} was asked early because of ${f.address}: "${f.quote}" (memory ${f.memoryId})`)
      : ["- Nothing from an earlier call changed the order."]),
  ].join("\n\n");
}

export class CallMemory {
  constructor(private meko: Meko) {}

  /** Starts a renter's record. The id it returns names that renter on every later call. */
  async openRenter(): Promise<string> {
    const c = await this.meko.call<{ id: string }>("conversation_create", {
      agent_id: CALLER, session_id: `renter-${crypto.randomUUID()}`, title: "First Call: one renter's calls",
      metadata: JSON.stringify({ app: "first-call", kind: "renter" }),
    });
    if (!c?.id) throw new Error("Meko did not return a conversation id");
    return c.id;
  }

  /** What this renter's earlier calls found. Only memories with a landlord quote are used. */
  async recall(renterId: string, profile: RenterProfile): Promise<Recall> {
    const r = await this.meko.call<{ results?: MemoryRow[] }>("memory_search", {
      conversation_id: renterId, run_id: renterId, agent_id: PLANNER,
      limit: 100, // Meko's own unquoted memories count toward it; at 30 they pushed quoted facts out by the ninth call
      query: `What landlords said to a renter with ${describe(profile)}: availability, income, credit score, guarantor, what they accept instead, and viewing times`,
    });
    const rows = r.results ?? [];
    const seen = new Set<string>();
    const facts: Recalled[] = [];
    for (const m of rows) {
      if (!isFact(m.metadata)) continue;
      const { kind: _kind, ...fact } = m.metadata;
      const key = `${fact.listingId}:${fact.topic}:${fact.quote}`; // a listing called again after a reload is remembered once
      if (!seen.has(key)) { seen.add(key); facts.push({ ...fact, memoryId: m.id }); }
    }
    return { facts, ignored: rows.filter(m => !isFact(m.metadata)).length };
  }

  /** Every call remembered for this renter, oldest first, read from the saved turns. */
  async history(renterId: string): Promise<PastCall[]> {
    const c = await this.meko.call<{ messages?: Array<{ message_id: string; reasoning?: string; plan?: string[]; created_at: string; metadata?: any }> }>(
      "conversation_get", { conversation_id: renterId, agent_id: CALLER, include_messages: true, limit: 100 });
    return (c.messages ?? []).filter(m => m.metadata?.kind === "call" && m.metadata.result).map(m => ({
      result: m.metadata.result, recalled: m.metadata.recalled ?? [], ignored: m.metadata.ignored ?? 0,
      saved: { messageId: m.message_id, memoryIds: m.metadata.memoryIds ?? [], reportHash: m.metadata.reportHash ?? "" },
      when: m.created_at, reasoning: m.reasoning ?? "", plan: m.plan ?? [],
    })).sort((a, b) => a.when.localeCompare(b.when));
  }

  /** Saves one finished call: a memory per quoted fact, the report, then the turn with its reasons. */
  async saveCall(renterId: string, r: CallResult, profile: RenterProfile, recalled: Recalled[], ignored = 0): Promise<Saved> {
    const plan = planQuestions(profile, recalled);
    const moved = plan.filter(q => q.movedUp).map(q => q.topic);
    const because = recalled.filter(f => f.blocks && moved.includes(f.topic));
    const reasoning = because.length
      ? `Asked about ${moved.join(" and ")} right after availability, because earlier calls found it could block this renter: ${because.map(f => `${f.address} said "${f.quote}" (memory ${f.memoryId})`).join("; ")}.`
      : recalled.length
        ? `Kept the usual question order: none of the ${recalled.length} facts recalled from earlier calls blocks this renter.`
        : "Kept the usual question order: this is the renter's first call, so there was nothing to recall.";
    const [art, ...added] = await Promise.all([
      this.meko.call<{ content_hash: string }>("artifact_put", {
        conversation_id: renterId, agent_id: READER, filename: `call-report-${r.listingId}.md`, content_type: "text/markdown",
        content_base64: b64(report(r, recalled)),
      }),
      ...r.facts.map(f => this.meko.call<{ results?: Array<{ id: string }> }>("memory_add", {
        conversation_id: renterId, agent_id: READER,
        text: `${r.address}, ${f.topic}: ${f.summary}. The landlord said: "${f.quote}"`,
        metadata: JSON.stringify({ kind: "fact", listingId: r.listingId, address: r.address, topic: f.topic, summary: f.summary, quote: f.quote, blocks: f.blocks } satisfies FactMeta),
      })),
    ]) as [{ content_hash: string }, ...Array<{ results?: Array<{ id: string }> }>];
    const memoryIds = added.flatMap(a => (a.results ?? []).map(x => x.id));
    const msg = await this.meko.call<{ message_id: string }>("conversation_add_message", {
      conversation_id: renterId, agent_id: CALLER, seed: `${renterId}:${r.listingId}`,
      // Kept free of landlord wording on purpose: Meko writes its own memories from this field.
      input: `Preview call to the listing at ${r.address} for a renter with ${describe(profile)}.`,
      output: r.transcript.map(t => `${t.who === "agent" ? "AI" : "Landlord"}: ${t.text}`).join("\n"),
      reasoning,
      plan: plan.slice(0, 4).map(q => `Ask about ${q.topic}${q.movedUp ? " (moved up)" : ""}`),
      metadata: JSON.stringify({
        app: "first-call", kind: "call", listingId: r.listingId, outcome: r.outcome,
        result: r, recalled, ignored, memoryIds, reportHash: art.content_hash,
      }),
    });
    return { messageId: msg.message_id, memoryIds, reportHash: art.content_hash };
  }
}
