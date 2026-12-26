// The page's data and operations, with no DOM. The page's own buttons (client.ts) and the
// assistant (agentic/site-actions.js) both go through the one `page` object below, so they
// share the same rules. Operations refuse input by returning { ok: false, reason, field }.
import { runCall } from "../src/call";
import { planQuestions } from "../src/planner";
import { RULES, checkCall } from "../src/rules";
import { SCENARIOS } from "../src/scenarios";
import type { Lesson, PastCall, Recalled, Saved } from "../src/memory";
import type { CallResult, Fact, RenterProfile } from "../src/types";
import { view } from "./card";
import { LISTINGS } from "./listings";

export type Refusal = { ok: false; reason: string; field?: string };
export type ProfileChange = Partial<{ moveInDate: string; hasUsCredit: boolean; hasCoSigner: boolean; documents: RenterProfile["incomeProofs"] }>;
/** Whether a call was kept in the memory service, and what that service gave the call beforehand. */
export type Memory = { state: "meko"; recalled: Recalled[]; ignored: number; lessons: Lesson[]; learned: Lesson[]; saved: Saved } | { state: "off"; reason: string };
type Call = { r: CallResult; when: string; memory: Memory };
type Asked = { renterId?: string; listingId: string; profile: RenterProfile };

const letter = (id: string) => String.fromCharCode(65 + LISTINGS.findIndex(l => l.id === id));
const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export class FirstCallPage {
  moveInDate = "2027-02-01"; // the date input's value; renter.moveIn is its spoken form
  renter: RenterProfile = {
    monthlyBudget: 2800, moveIn: "February 1", hasUsCredit: false,
    incomeProofs: ["offer_letter", "overseas_bank_statement"], hasGuarantor: false,
  };
  readonly calls = new Map<string, Call>();
  private learned: Fact[] = []; // what earlier calls found; reorders the next call's questions
  private running = new Set<string>();
  renterId?: string; // names this renter in the memory service, once a call has been remembered
  /** Set in the browser: has this site's server run the call with memory. Without it calls run here and are not remembered. */
  remember?: (asked: Asked) => Promise<any>;
  /** Set in the browser: asks the memory service a question for this renter. */
  lookUp?: (renterId: string, question: string) => Promise<any>;
  onStart = (_id: string) => {}; // a call is on its way
  now = () => new Date(); // tests pin this
  onCall = (_id: string) => {}; // the page draws the result here, whoever ran the call

  updateProfile(change: ProfileChange) {
    const date = change.moveInDate ?? this.moveInDate;
    const day = new Date(date + "T12:00:00");
    if (Number.isNaN(day.getTime()) || isoDay(day) !== date) return { ok: false, reason: "Pick a move-in date.", field: "moveInDate" } as Refusal;
    if (change.moveInDate && date < isoDay(this.now())) return { ok: false, reason: "Pick a move-in date that has not passed.", field: "moveInDate" } as Refusal;
    this.moveInDate = date;
    this.renter = {
      ...this.renter,
      moveIn: day.toLocaleDateString("en-US", { month: "long", day: "numeric" }),
      hasUsCredit: change.hasUsCredit ?? this.renter.hasUsCredit,
      hasGuarantor: change.hasCoSigner ?? this.renter.hasGuarantor,
      incomeProofs: change.documents ? [...change.documents] : this.renter.incomeProofs,
    };
    return { ok: true as const, renter: this.profile(), nextCallQuestions: this.nextQuestions() };
  }

  /** Read-only: may this preview call run? The confirm dialogs ask this before they open. */
  checkCall(id: string) {
    const l = LISTINGS.find(x => x.id === id);
    if (!l) return { ok: false, reason: "There is no such listing on this page.", field: "listingId" } as Refusal;
    if (this.calls.has(id)) return { ok: false, reason: `${l.address} was already called. Open its call record instead.`, field: "listingId" } as Refusal;
    if (this.running.has(id)) return { ok: false, reason: `${l.address} is being called right now.`, field: "listingId" } as Refusal;
    return { ok: true as const, listing: l, questions: this.nextQuestions() };
  }

  async runPreviewCall(id: string) {
    const check = this.checkCall(id);
    if (!check.ok) return check;
    this.running.add(id);
    this.onStart(id);
    const here = (reason: string) => ({ r: runCall(SCENARIOS.find(s => s.id === check.listing.scenario)!, this.renter, this.learned), memory: { state: "off", reason } as Memory });
    let done: { r: CallResult; memory: Memory };
    if (!this.remember) done = here("This page has no memory service.");
    else try {
      const a = await this.remember({ renterId: this.renterId, listingId: id, profile: this.renter });
      if (a?.ok && a.memory === "meko") {
        this.renterId = a.renterId;
        done = { r: a.result, memory: { state: "meko", recalled: a.recalled, ignored: a.ignored, lessons: a.lessons ?? [], learned: a.learned ?? [], saved: a.saved } };
      } else done = here(typeof a?.reason === "string" ? a.reason : "The memory service did not answer.");
    } catch { done = here("The memory service could not be reached."); }
    this.running.delete(id);
    this.keep(id, done.r, this.now(), done.memory);
    return { ok: true as const, ...this.outcome(id), nextCallQuestions: this.nextQuestions() };
  }

  /** Puts back the calls the memory service holds for this renter, after a reload. */
  restore(past: PastCall[]) {
    for (const c of past) if (LISTINGS.some(l => l.id === c.result.listingId) && !this.calls.has(c.result.listingId))
      this.keep(c.result.listingId, c.result, new Date(c.when.replace(" ", "T")), { state: "meko", recalled: c.recalled, ignored: c.ignored, lessons: c.lessons, learned: c.learned, saved: c.saved });
  }

  private keep(id: string, r: CallResult, at: Date, memory: Memory) {
    this.calls.set(id, { r, when: at.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), memory });
    this.learned.push(...r.facts);
    this.onCall(id);
  }

  callRecord(id: string) {
    const c = this.calls.get(id);
    if (!c) return { ok: false, reason: "That listing has not been called yet.", field: "listingId" } as Refusal;
    return { ok: true as const, ...this.outcome(id), when: c.when, transcript: c.r.transcript.map(t => ({ ...t })), rules: this.rules(id), memory: this.memory(id) };
  }

  /** What the memory service gave this call and kept from it, in words the record and the assistant both use. */
  memory(id: string) {
    const { r, memory } = this.calls.get(id)!;
    if (memory.state === "off") return { remembered: false as const, reason: memory.reason };
    const blockers = memory.recalled.filter(f => f.blocks);
    const own = [...new Set(blockers.map(f => f.topic))], shared = memory.lessons.filter(l => !own.includes(l.topic));
    const lesson = (l: Lesson) => ({ lessonId: l.lessonId, topic: l.topic, forRentersWith: l.trait, learned: l.learned, landlordsSaid: l.evidence.map(e => ({ at: e.address, quote: e.quote, memoryId: e.memoryId })) });
    return {
      remembered: true as const, service: "Meko",
      recalledBeforeCall: memory.recalled.map(f => ({ memoryId: f.memoryId, from: f.address, topic: f.topic, summary: f.summary, landlordSaid: f.quote, couldBlockRenter: f.blocks })),
      ignoredWithoutQuote: memory.ignored,
      sharedLessonsUsed: memory.lessons.map(lesson),
      sharedLessonsLearnedFromThisCall: memory.learned.map(lesson),
      effect: [
        own.length ? `Asked about ${own.join(" and ")} right after availability, because an earlier call found it could block this renter.` : "",
        shared.length ? `Asked about ${shared.map(l => l.topic).join(" and ")} early, because landlords told other renters with the same qualifications it could block them.` : "",
      ].filter(Boolean).join(" ") || (memory.recalled.length ? "Kept the usual question order: nothing recalled blocks this renter." : "Kept the usual question order: there was nothing to recall and no shared lesson yet."),
      saved: { facts: r.facts.length, memoryIds: memory.saved.memoryIds, turnId: memory.saved.messageId, reportSha256: memory.saved.reportHash },
    };
  }

  /** Asks the memory service a question: this renter's quoted facts, and the shared lessons and calling rules. */
  async searchMemory(question: string) {
    if (!this.lookUp || !this.renterId) return { ok: false, reason: "Nothing is remembered for this renter yet. Run a preview call first." } as Refusal;
    try {
      const a = await this.lookUp(this.renterId, question);
      if (!a?.ok) return { ok: false, reason: typeof a?.reason === "string" ? a.reason : "The memory service did not answer." } as Refusal;
      return {
        ok: true as const, service: "Meko",
        thisRentersCalls: (a.facts as Recalled[]).map(f => ({ memoryId: f.memoryId, from: f.address, topic: f.topic, summary: f.summary, landlordSaid: f.quote, couldBlockRenter: f.blocks })),
        sharedKnowledge: a.knowledge as Array<{ kind: string; id: string; text: string }>,
      };
    } catch { return { ok: false, reason: "The memory service could not be reached." } as Refusal; }
  }

  /** Each rule every call must follow, and whether this call kept it. */
  rules(id: string) {
    const broken = new Set(checkCall(this.calls.get(id)!.r.transcript).map(v => v.rule));
    return RULES.map(([rule, text]) => ({ rule: text, held: !broken.has(rule) }));
  }

  getState() {
    return {
      today: isoDay(this.now()),
      about: "Preview. The listings are invented and scripted landlords answer. Nothing is dialed.",
      renter: this.profile(),
      nextCallQuestions: this.nextQuestions(),
      listings: LISTINGS.map(l => ({ id: l.id, letter: letter(l.id), address: l.address, beds: l.beds, rentPerMonth: l.price, neighborhood: l.hood, called: this.calls.has(l.id) })),
      calls: [...this.calls.keys()].map(id => this.outcome(id)),
      realListings: "https://www.putroots.com/",
    };
  }

  private profile() {
    return { moveInDate: this.moveInDate, hasUsCredit: this.renter.hasUsCredit, hasCoSigner: this.renter.hasGuarantor, documents: [...this.renter.incomeProofs] };
  }
  private nextQuestions() {
    return planQuestions(this.renter, this.learned).map(q => q.movedUp ? `${q.text} (moved up: this blocked the renter on an earlier call)` : q.text);
  }
  private outcome(id: string) {
    const { r } = this.calls.get(id)!, v = view(r);
    return {
      listingId: id, address: r.address, status: v.word, summary: v.line,
      answers: r.facts.map(f => ({ topic: f.topic, summary: f.summary, landlordSaid: f.quote, couldBlockRenter: f.blocks })),
      questionsForRenter: [...r.openQuestions],
    };
  }
}

export const page = new FirstCallPage();
