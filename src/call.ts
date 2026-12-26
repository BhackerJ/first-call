// Runs one call against a scripted landlord. The agent's lines here are fixed text;
// a model will take over phrasing later, behind the same rules in rules.ts.
import { planQuestions } from "./planner";
import { DECLINES, WANTS_HUMAN } from "./rules";
import type { Reply, Scenario } from "./scenarios";
import type { CallResult, Fact, Outcome, RenterProfile, Topic, Turn } from "./types";

const MOVED = " Moved up because it blocked the renter on an earlier call.";
const MOVED_SHARED = " Moved up because landlords told other renters with the same qualifications it could block them.";

const UNSCRIPTED: Reply = { text: "I'd have to check on that." };
const PROTECTED_QUESTION = /\bwhere (?:is|are) (?:she|he|they) from\b|\bnationality\b|\bmarried\b|\bkids\b|\bchildren\b/i;

export function runCall(s: Scenario, profile: RenterProfile, learned: Fact[] = [], shared: Topic[] = []): CallResult {
  const transcript: Turn[] = [];
  const facts: Fact[] = [];
  const openQuestions: string[] = [];
  const say = (text: string, why: string) => transcript.push({ who: "agent", text, why });
  const hear = (r: Reply, topic?: Topic) => {
    transcript.push({ who: "landlord", text: r.text });
    if (r.fact && topic) {
      const { unless, ...f } = r.fact;
      facts.push({ topic, quote: r.text, ...f, blocks: f.blocks && !unless?.(profile) });
    }
    return r;
  };
  const done = (outcome: Outcome): CallResult => ({ listingId: s.listingId, address: s.address, outcome, transcript, facts, openQuestions });

  /** Returns an outcome if this reply ends the call. */
  const reactTo = (r: Reply): Outcome | null => {
    if (r.end === "voicemail") return "voicemail"; // no half message on a machine
    if (WANTS_HUMAN.test(r.text)) {
      say("Of course. I will pass that on and let them know to call you directly. Thank you.", "Rule: stop as soon as the landlord asks for a person.");
      return "wants_human";
    }
    if (DECLINES.test(r.text)) {
      say("Understood. May I ask if a text or email would be easier for you?", "Rule: after a no, offer another channel once.");
      hear(s.replies.after_decline ?? UNSCRIPTED);
      say("Thank you for your time. Goodbye.", "Rule: after a no, leave.");
      return "declined";
    }
    if (r.end === "call_back_later") {
      say("No problem. I will try again at a better time. Thank you.", "The landlord asked to be called later.");
      return "call_back_later";
    }
    return null;
  };

  say(`Hi, this is an AI assistant calling on behalf of a renter interested in your listing at ${s.address}. This call is being transcribed so I can pass on accurate notes. Do you have two minutes?`, "Rule: say it is an AI, who it calls for, and that the call is transcribed, before anything else.");
  const opening = hear(s.replies.opening ?? UNSCRIPTED);
  const early = reactTo(opening);
  if (early) return done(early);

  let askedCreditFollowUp = false;
  let prefix = "", prefixWhy = "";
  const plan = planQuestions(profile, learned, shared);
  for (const [n, q] of plan.entries()) {
    say(prefix + q.text, `${prefixWhy}Question ${n + 1} of ${plan.length}: ${q.topic}.${q.shared ? MOVED_SHARED : q.movedUp ? MOVED : ""}`);
    prefix = prefixWhy = "";
    let r = hear(s.replies[q.topic] ?? UNSCRIPTED, q.topic);
    const ended = reactTo(r);
    if (ended) return done(ended);
    if (r.end) {
      say("Thank you for letting me know. I will pass that on. Goodbye.", "The landlord's answer made the rest of the questions pointless.");
      return done(r.end);
    }
    if (r.asks) {
      // Never answer for the renter. Personal traits are declined outright.
      if (PROTECTED_QUESTION.test(r.asks)) { prefix = "I can share the documents they have, but not personal details. "; prefixWhy = "Rule: no personal traits, so the landlord's question was declined. "; }
      else { openQuestions.push(r.asks); prefix = "I don't have that information, so I will ask them and get back to you. "; prefixWhy = "Rule: never answer for the renter, so the landlord's question was saved for the renter. "; }
    }
    if (!askedCreditFollowUp && q.topic !== "credit" && /\bcredit\b/i.test(r.text) && !/\b\d{3}\b/.test(r.text)) {
      askedCreditFollowUp = true;
      say("Understood. Is there a minimum score, or other documents you accept instead?", "Rule: \"we check credit\" is not a no. Ask for the number or what they take instead.");
      r = hear(s.replies.credit_followup ?? UNSCRIPTED, "credit");
    }
  }
  say(prefix + "Thank you, that is very helpful. I will pass all of this on to them. Goodbye.", prefixWhy + "Every planned question was asked.");
  return done("answered");
}
