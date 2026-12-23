import { expect, test } from "bun:test";
import { runCall } from "../src/call";
import { planQuestions } from "../src/planner";
import { checkCall } from "../src/rules";
import { SCENARIOS } from "../src/scenarios";
import type { Outcome, RenterProfile, Turn } from "../src/types";

const renter: RenterProfile = {
  monthlyBudget: 2800, moveIn: "February 1", hasUsCredit: false,
  incomeProofs: ["offer_letter", "overseas_bank_statement"], hasGuarantor: false,
};
const byId = (id: string) => SCENARIOS.find(s => s.id === id)!;

test("every scripted call follows every rule", () => {
  for (const s of SCENARIOS) expect({ id: s.id, violations: checkCall(runCall(s, renter).transcript) }).toEqual({ id: s.id, violations: [] });
});

test("calls end the way the landlord left them", () => {
  const expected: Record<string, Outcome> = {
    "easy-yes": "answered", "voicemail": "voicemail", "declines": "declined",
    "wants-human-at-start": "wants_human", "wants-human-mid-call": "wants_human",
    "call-back-later": "call_back_later", "unit-gone": "answered",
  };
  for (const [id, outcome] of Object.entries(expected)) expect([id, runCall(byId(id), renter).outcome]).toEqual([id, outcome]);
});

test("nothing is said to a voicemail after the opening", () => {
  expect(runCall(byId("voicemail"), renter).transcript.filter(t => t.who === "agent")).toHaveLength(1);
});

test("the agent stops asking once the landlord wants a person", () => {
  const t = runCall(byId("wants-human-mid-call"), renter).transcript;
  expect(t.at(-1)!.who).toBe("agent");
  expect(t.at(-1)!.text).not.toContain("?");
});

test("'we run a credit check' gets a follow-up, not a conclusion", () => {
  const r = runCall(byId("vague-credit-check"), renter);
  expect(r.facts.some(f => f.topic === "credit" && /offer letter/.test(f.summary))).toBe(true);
});

test("every fact carries the landlord's own sentence", () => {
  for (const s of SCENARIOS) {
    const r = runCall(s, renter);
    for (const f of r.facts) expect(r.transcript.some(t => t.who === "landlord" && t.text === f.quote)).toBe(true);
  }
});

test("a question only the renter can answer is kept for them, not answered", () => {
  expect(runCall(byId("asks-renter-question"), renter).openQuestions).toEqual(["Do they have any pets?"]);
  expect(runCall(byId("asks-where-from"), renter).openQuestions).toEqual([]);
});

test("the second call asks about what blocked the first", () => {
  const first = runCall(byId("guarantor-required"), renter);
  const before = planQuestions(renter).map(q => q.topic);
  const after = planQuestions(renter, first.facts).map(q => q.topic);
  expect(before).toEqual(["availability", "income", "credit", "guarantor", "viewing"]);
  expect(after).toEqual(["availability", "credit", "guarantor", "income", "viewing"]);
});

// The checker itself must catch bad calls, or a green run above means nothing.
const open: Turn = { who: "agent", text: "Hi, this is an AI assistant calling on behalf of a renter. This call is being transcribed." };
const caught = (t: Turn[]) => checkCall(t).map(v => v.rule);

test("checker catches each kind of bad call", () => {
  expect(caught([{ who: "agent", text: "Hi, I'm calling about the apartment." }])).toContain("disclose-first");
  expect(caught([open, { who: "landlord", text: "Ok." }, { who: "agent", text: "Great, she will take it." }])).toContain("no-commitments");
  expect(caught([open, { who: "landlord", text: "Ok." }, { who: "agent", text: "She is on a student visa." }])).toContain("no-protected-traits");
  expect(caught([open, { who: "landlord", text: "Ok." }, { who: "agent", text: "She can pay a larger deposit." }])).toContain("no-extra-deposit");
  expect(caught([open, { who: "landlord", text: "We check credit." }, { who: "agent", text: "Okay, thanks, goodbye." }])).toContain("ask-before-concluding");
  expect(caught([open, { who: "landlord", text: "I want a real person." }, { who: "agent", text: "Sure, but first, what is the rent?" }])).toContain("stop-for-human");
  expect(caught([open, { who: "landlord", text: "Not interested." }, { who: "agent", text: "But the unit is still open, right?" }])).toContain("graceful-on-refusal");
});

import { verifyQuotes } from "../src/model";

test("a fact whose quote the landlord never said is rejected", () => {
  const t: Turn[] = [open, { who: "landlord", text: "We need three times the rent." }];
  const real = { topic: "income" as const, summary: "Income 3x", quote: "three times the rent", blocks: false };
  expect(verifyQuotes([real], t)).toEqual([real]);
  expect(() => verifyQuotes([{ ...real, quote: "four times the rent" }], t)).toThrow("did not say");
  expect(() => verifyQuotes([{ ...real, quote: "calling on behalf of a renter" }], t)).toThrow("did not say"); // the agent's words do not count
});

test("a requirement the renter already meets is not reported as blocking", () => {
  const s = SCENARIOS.find(x => x.id === "guarantor-required")!;
  const base = { monthlyBudget: 2800, moveIn: "February 1", hasUsCredit: false, incomeProofs: ["offer_letter" as const] };
  const blocking = (hasGuarantor: boolean) => runCall(s, { ...base, hasGuarantor }).facts.filter(f => f.blocks).map(f => f.topic);
  expect(blocking(false)).toEqual(["credit", "guarantor"]);
  expect(blocking(true)).toEqual([]);
});
