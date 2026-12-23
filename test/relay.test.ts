// Drives a call the way Twilio would, message by message, without a phone.
import { createHmac } from "node:crypto";
import { expect, test } from "bun:test";
import { scriptedBrain } from "../src/brains";
import { RelaySession, twiml, validSignature, type Brain, type FromTwilio, type ToTwilio } from "../src/relay";
import { checkCall } from "../src/rules";
import type { RenterProfile } from "../src/types";

const renter: RenterProfile = { monthlyBudget: 2800, moveIn: "February 1", hasUsCredit: false, incomeProofs: ["offer_letter"], hasGuarantor: false };
const setup: FromTwilio = { type: "setup", callSid: "CA0", from: "+15550100", to: "+15550101", direction: "outbound-api" };
const heard = (voicePrompt: string, last = true): FromTwilio => ({ type: "prompt", voicePrompt, lang: "en-US", last });
const spoken = (out: ToTwilio[]) => out.filter(m => m.type === "text").map(m => (m as { token: string }).token).join("");

test("a full call: discloses first, asks every planned question, hangs up, breaks no rule", async () => {
  const s = new RelaySession("412 Fern Street", scriptedBrain(renter));
  expect(spoken(await s.handle(setup))).toMatch(/AI assistant.*transcribed/);
  let out: ToTwilio[] = [];
  for (const line of ["Sure.", "Yes it is.", "Three times the rent.", "No minimum.", "Not required.", "Saturday."]) out = await s.handle(heard(line));
  expect(out.at(-1)).toMatchObject({ type: "end" });
  expect(s.ended).toBe(true);
  expect(checkCall(s.transcript)).toEqual([]);
  expect(await s.handle(heard("Hello?"))).toEqual([]); // nothing after hanging up
});

test("an utterance that arrives in pieces is answered once", async () => {
  const s = new RelaySession("x", scriptedBrain(renter));
  await s.handle(setup);
  expect(await s.handle(heard("Yes, ", false))).toEqual([]);
  expect((await s.handle(heard("go ahead."))).length).toBe(1);
  expect(s.transcript.at(-2)).toEqual({ who: "landlord", text: "Yes, go ahead." });
});

test("asking for a person ends the call without consulting the brain", async () => {
  let asked = 0;
  const brain: Brain = async () => { asked++; return { text: "What is the rent?" }; };
  const s = new RelaySession("x", brain);
  await s.handle(setup);
  const out = await s.handle(heard("I want to talk to a real person."));
  expect(asked).toBe(0);
  expect(spoken(out)).toMatch(/call you directly/);
  expect(out.at(-1)).toMatchObject({ type: "end" });
  expect(checkCall(s.transcript)).toEqual([]);
});

test("a line that breaks a rule is never spoken, and is recorded", async () => {
  const s = new RelaySession("x", async () => ({ text: "Great, she will take it and can pay a larger deposit." }));
  await s.handle(setup);
  const out = await s.handle(heard("It's available."));
  expect(spoken(out)).not.toMatch(/take it|deposit/);
  expect(s.blocked[0].rules).toEqual(["no-commitments", "no-extra-deposit"]);
});

test("after an interruption the record keeps only what was actually said", async () => {
  const s = new RelaySession("x", scriptedBrain(renter));
  await s.handle(setup);
  await s.handle({ type: "interrupt", utteranceUntilInterrupt: "Hi, this is an AI assistant", durationUntilInterruptMs: 900 });
  expect(s.transcript[0].text).toBe("Hi, this is an AI assistant");
});

test("a Twilio error stops the call loudly", async () => {
  const s = new RelaySession("x", scriptedBrain(renter));
  await expect(s.handle({ type: "error", description: "boom" })).rejects.toThrow("boom");
});

test("signature check accepts Twilio's signature and nothing else", () => {
  const url = "https://example.test/twiml", params = { CallSid: "CA0", To: "+15550101" };
  const good = createHmac("sha1", "token").update(url + "CallSidCA0To+15550101").digest("base64");
  expect(validSignature("token", url, params, good)).toBe(true);
  expect(validSignature("token", url, { ...params, To: "+15550199" }, good)).toBe(false);
  expect(validSignature("other", url, params, good)).toBe(false);
  expect(validSignature("token", url, params, "")).toBe(false);
});

test("TwiML points the call at the websocket", () => {
  expect(twiml("wss://h.test/relay?a=1&b=2")).toContain('<ConversationRelay url="wss://h.test/relay?a=1&amp;b=2" language="en-US"/>');
});
