// What First Call remembers between calls, kept in Meko.
//
// One Meko conversation per renter holds that renter's calls. Each call is one saved turn with the
// reason for the question order; each thing a landlord said is one memory that carries the
// landlord's exact words; the report the renter reads is an artifact. The turn is written last and
// carries the whole call, so a renter's page can be rebuilt from Meko alone.
//
// Renters do not see each other's calls. What they share is lessons: when two different landlords
// have told renters with the same qualifications that a topic could block them, that becomes a
// lesson in the datapack's knowledge base, and every such renter's calls ask about it early.
// Meko cannot change or delete a promoted memory, so a lesson is written once, dated, with its
// evidence, and never counted up afterwards.
//
// Meko also writes memories of its own from saved turns. Those are paraphrases with no quote
// (in a trial it turned "no credit history" into "no rental history"), so recall() uses only
// memories this file wrote, and counts the rest as ignored.
import type { Meko } from "./meko";
import { planQuestions } from "./planner";
import type { CallResult, Fact, RenterProfile, Topic } from "./types";

// Five roles share the one datapack. Meko attributes every read and write to one of them.
const CALLER = "first-call:caller";       // owns the conversation: places the call
const READER = "first-call:reader";       // turns a call into quoted facts
const PLANNER = "first-call:planner";     // reads memory and lessons to order the next call's questions
const LEARNER = "first-call:learner";     // turns a repeated blocker into a lesson for every renter
const ASSISTANT = "first-call:assistant"; // the page's chat assistant, answering from the same memory

const LESSON_NEEDS = 2; // landlords who must have said it before it is a lesson

/** A fact from an earlier call, with where it came from. */
export type Recalled = Fact & { memoryId: string; listingId: string; address: string };
export type Recall = { facts: Recalled[]; ignored: number };
/** Something landlords told renters with the same qualifications, shared with all of them. */
export type Lesson = { lessonId: string; topic: Topic; trait: string; learned: string; evidence: Array<{ address: string; quote: string; memoryId: string }> };
export type Saved = { messageId: string; memoryIds: string[]; reportHash: string };
/** One remembered call, as read back from Meko. */
export type PastCall = { result: CallResult; recalled: Recalled[]; ignored: number; lessons: Lesson[]; learned: Lesson[]; saved: Saved; when: string; reasoning: string; plan: string[] };
export type Found = { facts: Recalled[]; knowledge: Array<{ kind: "lesson" | "document"; id: string; text: string }> };

type FactMeta = { kind: "fact"; listingId: string; address: string; topic: Topic; summary: string; quote: string; blocks: boolean; trait?: string };
type MemoryRow = { id: string; memory?: string; metadata?: Partial<FactMeta> | null };
type KbRow = { id: string; chunk_text?: string; metadata_filters?: { source?: string; agent_id?: string; memory_id?: string } };

const TOPICS: Topic[] = ["availability", "income", "credit", "guarantor", "viewing"];
const isFact = (m: MemoryRow["metadata"]): m is FactMeta =>
  !!m && m.kind === "fact" && typeof m.quote === "string" && !!m.quote && typeof m.summary === "string"
  && typeof m.address === "string" && typeof m.listingId === "string" && TOPICS.includes(m.topic as Topic) && typeof m.blocks === "boolean";

const b64 = (text: string) => { let s = ""; for (const b of new TextEncoder().encode(text)) s += String.fromCharCode(b); return btoa(s); };

/** The two qualifications a lesson is about. Lessons reach only renters with the same two. */
export const traitOf = (p: RenterProfile) => `${p.hasUsCredit ? "U.S. credit history" : "no U.S. credit history"} and ${p.hasGuarantor ? "a guarantor" : "no guarantor"}`;
const describe = (p: RenterProfile) => `${traitOf(p)}, documents: ${p.incomeProofs.join(", ") || "none"}`;

// A lesson is one memory: a sentence people can read, then the same thing as data after "Record: ".
const RECORD = " Record: ";
const lessonSentence = (l: Omit<Lesson, "lessonId">) =>
  `Lesson for renters with ${l.trait}: ask about ${l.topic} early. ${l.evidence.length} landlords said it could block such a renter. ${l.evidence.map(e => `${e.address}: "${e.quote}"`).join(" ")} Learned ${l.learned}.`;
function readLesson(row: KbRow): Lesson | null {
  const text = row.chunk_text ?? "", at = text.lastIndexOf(RECORD), f = row.metadata_filters;
  if (at < 0 || f?.source !== "memory" || f.agent_id !== LEARNER || !f.memory_id) return null;
  try {
    const d = JSON.parse(text.slice(at + RECORD.length));
    const ok = d.kind === "lesson" && TOPICS.includes(d.topic) && typeof d.trait === "string" && typeof d.learned === "string" && Array.isArray(d.evidence)
      && d.evidence.length >= LESSON_NEEDS && d.evidence.every((e: any) => typeof e?.address === "string" && typeof e.quote === "string" && typeof e.memoryId === "string");
    return ok ? { lessonId: f.memory_id, topic: d.topic, trait: d.trait, learned: d.learned, evidence: d.evidence } : null;
  } catch { return null; }
}

/** Why this call's questions are in the order they are, naming each memory and lesson behind it. */
function reasonFor(profile: RenterProfile, recalled: Recalled[], lessons: Lesson[]): string {
  const own = recalled.filter(f => f.blocks);
  const ownTopics = new Set(own.map(f => f.topic));
  const shared = lessons.filter(l => !ownTopics.has(l.topic));
  const parts: string[] = [];
  if (own.length) parts.push(`Asked about ${[...ownTopics].join(" and ")} right after availability, because earlier calls found it could block this renter: ${own.map(f => `${f.address} said "${f.quote}" (memory ${f.memoryId})`).join("; ")}.`);
  for (const l of shared) parts.push(`Asked about ${l.topic} early because of a shared lesson (lesson ${l.lessonId}): ${l.evidence.length} landlords told renters with ${l.trait} it could block them, such as ${l.evidence[0].address}: "${l.evidence[0].quote}".`);
  if (parts.length) return parts.join(" ");
  return recalled.length
    ? `Kept the usual question order: none of the ${recalled.length} facts recalled from earlier calls blocks this renter, and no shared lesson applies.`
    : `Kept the usual question order: nothing was recalled from this renter's earlier calls, and there is no shared lesson yet for renters with ${traitOf(profile)}.`;
}

/** The report a renter reads after a call. Every answer keeps the landlord's words. */
export function report(r: CallResult, recalled: Recalled[], lessons: Lesson[] = []): string {
  const moved = recalled.filter(f => f.blocks);
  return [
    `# Call report: ${r.address}`,
    `Outcome: ${r.outcome.replace(/_/g, " ")}. Preview call: a scripted landlord answered and nothing was dialed.`,
    "## What the landlord said",
    ...(r.facts.length ? r.facts.map(f => `- **${f.topic}**: ${f.summary}${f.blocks ? " (could block you)" : ""}\n  > ${f.quote}`) : ["- Nothing was learned on this call."]),
    ...(r.openQuestions.length ? ["## Questions only you can answer", ...r.openQuestions.map(q => `- ${q}`)] : []),
    "## Why the questions were asked in this order",
    ...moved.map(f => `- ${f.topic} was asked early because of ${f.address}: "${f.quote}" (memory ${f.memoryId})`),
    ...lessons.map(l => `- ${l.topic} was asked early because ${l.evidence.length} landlords told renters like you it could block them (lesson ${l.lessonId})`),
    ...(moved.length || lessons.length ? [] : ["- Nothing from an earlier call or a shared lesson changed the order."]),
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

  /** This renter's own quoted facts that match a search, most relevant first. */
  private async ownFacts(renterId: string, agent: string, query: string, limit: number): Promise<Recall> {
    const r = await this.meko.call<{ results?: MemoryRow[] }>("memory_search", { conversation_id: renterId, run_id: renterId, agent_id: agent, limit, query });
    const rows = r.results ?? [];
    const seen = new Set<string>();
    const facts: Recalled[] = [];
    for (const m of rows) {
      if (!isFact(m.metadata)) continue;
      const { kind: _kind, trait: _trait, ...fact } = m.metadata;
      const key = `${fact.listingId}:${fact.topic}:${fact.quote}`; // a listing called again after a reload is remembered once
      if (!seen.has(key)) { seen.add(key); facts.push({ ...fact, memoryId: m.id }); }
    }
    return { facts, ignored: rows.filter(m => !isFact(m.metadata)).length };
  }

  /** What this renter's earlier calls found. Only memories with a landlord quote are used. */
  recall(renterId: string, profile: RenterProfile): Promise<Recall> {
    // Meko's own unquoted memories count toward the limit; at 30 they pushed quoted facts out by the ninth call.
    return this.ownFacts(renterId, PLANNER, `What landlords said to a renter with ${describe(profile)}: availability, income, credit score, guarantor, what they accept instead, and viewing times`, 100);
  }

  /** The shared lessons for renters with this renter's qualifications, one per topic, oldest kept. */
  async lessons(renterId: string, profile: RenterProfile): Promise<Lesson[]> {
    const trait = traitOf(profile);
    const r = await this.meko.call<{ results?: KbRow[] }>("knowledgebase_search", {
      conversation_id: renterId, agent_id: PLANNER, limit: 20, query: `Lesson for renters with ${trait}: what to ask about early`,
    });
    const byTopic = new Map<Topic, Lesson>();
    for (const l of (r.results ?? []).map(readLesson)) {
      if (!l || l.trait !== trait) continue;
      const kept = byTopic.get(l.topic);
      if (!kept || l.learned < kept.learned) byTopic.set(l.topic, l);
    }
    return [...byTopic.values()];
  }

  /** Writes a lesson for each topic that blocked this renter and has now been said by enough landlords. */
  private async learn(renterId: string, r: CallResult, ids: string[], profile: RenterProfile, known: Lesson[]): Promise<Lesson[]> {
    const trait = traitOf(profile);
    const here = r.facts.map((f, i) => ({ ...f, memoryId: ids[i] })).filter(f => f.blocks && f.memoryId && !known.some(l => l.topic === f.topic));
    if (!here.length) return [];
    const topics = [...new Set(here.map(f => f.topic))];
    // Across renters on purpose: only landlords' words about a topic are read, never whose call it was.
    const found = await this.meko.call<{ results?: MemoryRow[] }>("memory_search", {
      conversation_id: renterId, agent_id: LEARNER, limit: 100, query: `Landlords who said ${topics.join(" or ")} could block a renter with ${trait}`,
    });
    const learned: Lesson[] = [];
    for (const topic of topics) {
      const byListing = new Map<string, Lesson["evidence"][number]>();
      for (const f of here) if (f.topic === topic) byListing.set(r.listingId, { address: r.address, quote: f.quote, memoryId: f.memoryId });
      for (const m of found.results ?? []) {
        const d = m.metadata;
        if (isFact(d) && d.blocks && d.topic === topic && d.trait === trait && !byListing.has(d.listingId)) byListing.set(d.listingId, { address: d.address, quote: d.quote, memoryId: m.id });
      }
      if (byListing.size < LESSON_NEEDS) continue;
      const lesson = { topic, trait, learned: new Date().toISOString().slice(0, 10), evidence: [...byListing.values()].slice(0, 3) };
      const added = await this.meko.call<{ results?: Array<{ id: string }> }>("memory_add", {
        conversation_id: renterId, agent_id: LEARNER, text: lessonSentence(lesson) + RECORD + JSON.stringify({ kind: "lesson", ...lesson }),
        metadata: JSON.stringify({ kind: "lesson", topic, trait }),
      });
      const lessonId = added.results?.[0]?.id;
      if (!lessonId) throw new Error("Meko did not return the lesson's id");
      const promoted = await this.meko.call<{ inserted_ids?: string[] }>("memory_promote", { conversation_id: renterId, agent_id: LEARNER, memory_ids: [lessonId] });
      if (!promoted.inserted_ids?.includes(lessonId)) throw new Error("Meko did not promote the lesson");
      learned.push({ lessonId, ...lesson });
    }
    return learned;
  }

  /** Answers a question from this renter's quoted facts and the shared knowledge base. For the page's assistant. */
  async search(renterId: string, query: string): Promise<Found> {
    const [own, kb] = await Promise.all([
      this.ownFacts(renterId, ASSISTANT, query, 20),
      this.meko.call<{ results?: KbRow[] }>("knowledgebase_search", { conversation_id: renterId, agent_id: ASSISTANT, limit: 5, query }),
    ]);
    const knowledge = (kb.results ?? []).filter(row => row.chunk_text).map(row => {
      const lesson = readLesson(row);
      return lesson
        ? { kind: "lesson" as const, id: lesson.lessonId, text: lessonSentence(lesson) }
        : { kind: "document" as const, id: row.id, text: row.chunk_text!.split(RECORD)[0] };
    });
    return { facts: own.facts.slice(0, 8), knowledge };
  }

  /** Every call remembered for this renter, oldest first, read from the saved turns. */
  async history(renterId: string): Promise<PastCall[]> {
    const c = await this.meko.call<{ messages?: Array<{ message_id: string; reasoning?: string; plan?: string[]; created_at: string; metadata?: any }> }>(
      "conversation_get", { conversation_id: renterId, agent_id: CALLER, include_messages: true, limit: 100 });
    return (c.messages ?? []).filter(m => m.metadata?.kind === "call" && m.metadata.result).map(m => ({
      result: m.metadata.result, recalled: m.metadata.recalled ?? [], ignored: m.metadata.ignored ?? 0,
      lessons: m.metadata.lessons ?? [], learned: m.metadata.learned ?? [],
      saved: { messageId: m.message_id, memoryIds: m.metadata.memoryIds ?? [], reportHash: m.metadata.reportHash ?? "" },
      when: m.created_at, reasoning: m.reasoning ?? "", plan: m.plan ?? [],
    })).sort((a, b) => a.when.localeCompare(b.when));
  }

  /** Saves one finished call: a memory per quoted fact, the report, any new lesson, then the turn with its reasons. */
  async saveCall(renterId: string, r: CallResult, profile: RenterProfile, recalled: Recalled[], ignored = 0, lessons: Lesson[] = []): Promise<Saved & { learned: Lesson[] }> {
    const trait = traitOf(profile);
    const plan = planQuestions(profile, recalled, lessons.map(l => l.topic));
    const [art, ...added] = await Promise.all([
      this.meko.call<{ content_hash: string }>("artifact_put", {
        conversation_id: renterId, agent_id: READER, filename: `call-report-${r.listingId}.md`, content_type: "text/markdown",
        content_base64: b64(report(r, recalled, lessons)),
      }),
      ...r.facts.map(f => this.meko.call<{ results?: Array<{ id: string }> }>("memory_add", {
        conversation_id: renterId, agent_id: READER,
        text: `${r.address}, ${f.topic}: ${f.summary}. The landlord said: "${f.quote}"`,
        metadata: JSON.stringify({ kind: "fact", listingId: r.listingId, address: r.address, topic: f.topic, summary: f.summary, quote: f.quote, blocks: f.blocks, trait } satisfies FactMeta),
      })),
    ]) as [{ content_hash: string }, ...Array<{ results?: Array<{ id: string }> }>];
    // One id per fact, in order; a fact Meko gave no id for keeps an empty one so the two lists stay aligned.
    const ids = added.map(a => a.results?.[0]?.id ?? "");
    const memoryIds = ids.filter(Boolean);
    const learned = await this.learn(renterId, r, ids, profile, lessons);
    const msg = await this.meko.call<{ message_id: string }>("conversation_add_message", {
      conversation_id: renterId, agent_id: CALLER, seed: `${renterId}:${r.listingId}`,
      // Kept free of landlord wording on purpose: Meko writes its own memories from this field.
      input: `Preview call to the listing at ${r.address} for a renter with ${describe(profile)}.`,
      output: r.transcript.map(t => `${t.who === "agent" ? "AI" : "Landlord"}: ${t.text}`).join("\n"),
      reasoning: reasonFor(profile, recalled, lessons),
      plan: plan.slice(0, 4).map(q => `Ask about ${q.topic}${q.movedUp ? " (moved up)" : ""}`),
      metadata: JSON.stringify({
        app: "first-call", kind: "call", listingId: r.listingId, outcome: r.outcome,
        result: r, recalled, ignored, lessons, learned, memoryIds, reportHash: art.content_hash,
      }),
    });
    return { messageId: msg.message_id, memoryIds, reportHash: art.content_hash, learned };
  }
}
