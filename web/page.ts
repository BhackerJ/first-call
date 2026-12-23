// The page's data and operations, with no DOM. The page's own buttons (client.ts) and the
// assistant (agentic/site-actions.js) both go through the one `page` object below, so they
// share the same rules. Operations refuse input by returning { ok: false, reason, field }.
import { runCall } from "../src/call";
import { planQuestions } from "../src/planner";
import { RULES, checkCall } from "../src/rules";
import { SCENARIOS } from "../src/scenarios";
import type { CallResult, Fact, RenterProfile } from "../src/types";
import { view } from "./card";
import { LISTINGS } from "./listings";

export type Refusal = { ok: false; reason: string; field?: string };
export type ProfileChange = Partial<{ moveInDate: string; hasUsCredit: boolean; hasCoSigner: boolean; documents: RenterProfile["incomeProofs"] }>;
type Call = { r: CallResult; when: string };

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
    return { ok: true as const, listing: l, questions: this.nextQuestions() };
  }

  runPreviewCall(id: string) {
    const check = this.checkCall(id);
    if (!check.ok) return check;
    const r = runCall(SCENARIOS.find(s => s.id === check.listing.scenario)!, this.renter, this.learned);
    const when = this.now().toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    this.calls.set(id, { r, when });
    this.learned.push(...r.facts);
    this.onCall(id);
    return { ok: true as const, ...this.outcome(id), nextCallQuestions: this.nextQuestions() };
  }

  callRecord(id: string) {
    const c = this.calls.get(id);
    if (!c) return { ok: false, reason: "That listing has not been called yet.", field: "listingId" } as Refusal;
    return { ok: true as const, ...this.outcome(id), when: c.when, transcript: c.r.transcript.map(t => ({ ...t })), rules: this.rules(id) };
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
