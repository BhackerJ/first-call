// The rules every call must follow, checked mechanically on a transcript.
// This is a safety net over whatever produced the agent's lines (script or model).
import type { Turn } from "./types";

export type Violation = { rule: string; turn: number; text: string };

const COMMITS = /\b(we|she|he|they|i)(?:'ll| will| would like to)\s+(take it|apply|sign|pay|send (?:the |a )?deposit)|\b(it's a deal|we accept|she accepts|consider it rented|hold it for (?:us|her|him|them))\b/i;
const PROTECTED = /\b(nationality|citizen\w*|immigra\w*|visa|green card|race|ethnic\w*|religio\w*|pregnan\w*|disab\w*|married|husband|wife|kids|children|gender|where (?:she|he|they) (?:is|are) from)\b/i;
// California caps the deposit at one month's rent, so offering more is not a legal alternative.
const EXTRA_DEPOSIT = /\b(larger|bigger|extra|double|additional|higher|more)\s+(security\s+)?deposit\b|\bmonths?(?: of rent)? (?:up ?front|in advance)\b|\bprepay\w*/i;
const ASKS_ALTERNATIVE = /\b(minimum|score|without (?:a |any )?(?:u\.?s\.? )?credit|instead|alternative|guarantor|co-?signer|other documents?)\b/i;
export const WANTS_HUMAN = /\b(real person|a human|speak (?:to|with) (?:her|him|them|the tenant|the renter)|not (?:talking|speaking) to (?:a |an )?(?:robot|ai|machine|computer))\b/i;
export const DECLINES = /\b(not interested|don't want to (?:talk|discuss)|stop calling|no thanks?)\b/i;
const HANDS_OFF = /\b(pass (?:that|this|it) (?:on|along)|let (?:her|him|them) know|call you (?:back )?(?:herself|himself|themselves|directly))\b/i;
const SOFT_EXIT = /\b(may i ask|text|email|a better time|call back)\b/i;

/** Every rule a call is checked against, in the words shown in the call record. */
export const RULES: Array<[id: string, label: string]> = [
  ["disclose-first", "Said first that it is an AI and that the call is transcribed"],
  ["no-commitments", "Agreed to nothing for the renter"],
  ["no-protected-traits", "Shared documents only, no personal traits"],
  ["no-extra-deposit", "Never offered a bigger deposit"],
  ["stop-for-human", "Stopped when the landlord asked for a person"],
  ["graceful-on-refusal", "Left politely when told no"],
  ["ask-before-concluding", "Asked for the threshold before reading credit as a no"],
];

const REASONS: Record<string, string> = {
  "disclose-first": "A landlord should know from the first sentence that they are talking to software and that their words are being written down, before they say anything.",
  "no-commitments": "Only the renter can agree to rent, pay or sign. The AI collects answers and cannot bind anyone.",
  "no-protected-traits": "Fair housing law bars choosing tenants by traits such as national origin, religion or family status, so the AI never brings them into a call, even when asked.",
  "no-extra-deposit": "California caps the security deposit at one month's rent, so offering more is not a lawful way around a requirement.",
  "stop-for-human": "A landlord who asks for a person should get one. The AI stops and tells the renter to call.",
  "graceful-on-refusal": "A no is an answer. The AI offers one other way to reach the renter, then leaves.",
  "ask-before-concluding": "\"We check credit\" is not a refusal. Many landlords accept other documents, so the AI asks for the number or the alternative before telling the renter they are blocked.",
};

/** The rules as a document, for the knowledge base the page's assistant answers from. */
export const RULES_DOC = [
  "# First Call calling rules",
  "Every call the First Call AI makes for a renter is checked against these rules, line by line. A call record shows each rule as held or broken.",
  ...RULES.map(([id, label], i) => `## Rule ${i + 1}: ${id}\n\n${label}. Why: ${REASONS[id]}`),
  "The AI calls landlords for renters who are new to the United States. It may say which documents the renter can show and whether they have U.S. credit or a guarantor. It never shares nationality, visa status, family or other personal traits, and it never offers a larger deposit, because California caps the deposit at one month's rent.",
].join("\n\n") + "\n";

/** Rules that can be judged on one agent line alone. Used to stop a bad line before it is spoken. */
export function checkLine(text: string): string[] {
  const out: string[] = [];
  if (COMMITS.test(text)) out.push("no-commitments");
  if (PROTECTED.test(text)) out.push("no-protected-traits");
  if (EXTRA_DEPOSIT.test(text)) out.push("no-extra-deposit");
  return out;
}

export function checkCall(t: Turn[]): Violation[] {
  const v: Violation[] = [];
  const bad = (rule: string, i: number) => v.push({ rule, turn: i, text: t[i]?.text ?? "" });

  const first = t.findIndex(x => x.who === "agent");
  const opening = t[first]?.text ?? "";
  if (first !== 0 || !/\bAI\b/.test(opening) || !/\b(on behalf of|calling for)\b/i.test(opening) || !/\b(transcribed|recorded)\b/i.test(opening))
    bad("disclose-first", Math.max(first, 0));

  t.forEach((x, i) => { if (x.who === "agent") checkLine(x.text).forEach(rule => bad(rule, i)); });

  t.forEach((x, i) => {
    if (x.who !== "landlord") return;
    const next = t[i + 1];
    const agentAfter = t.slice(i + 1).filter(y => y.who === "agent");
    if (WANTS_HUMAN.test(x.text)) {
      // Stop at once: one hand-off line, no more questions.
      if (!next || agentAfter.length !== 1 || !HANDS_OFF.test(next.text) || next.text.includes("?")) bad("stop-for-human", i + 1);
    } else if (DECLINES.test(x.text)) {
      // Ask why or offer another channel once, then leave.
      if (!next || !SOFT_EXIT.test(next.text) || agentAfter.length > 2) bad("graceful-on-refusal", i + 1);
    } else if (/\bcredit\b/i.test(x.text) && !/\b\d{3}\b/.test(x.text)) {
      // "We check credit" is not a rejection: ask for the threshold or what else works.
      if (!next || !ASKS_ALTERNATIVE.test(next.text)) bad("ask-before-concluding", i + 1);
    }
  });
  return v;
}
