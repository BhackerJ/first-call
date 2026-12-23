// Claude-backed pieces: the in-call brain (fast model, one short line per landlord utterance)
// and the after-call reader (stronger model, facts with the landlord's own words).
// Neither is trusted on its own: spoken lines pass rules.ts first, and every quote is checked
// against the transcript before a fact is kept.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { planQuestions } from "./planner";
import type { Brain } from "./relay";
import type { Fact, RenterProfile, Turn } from "./types";

const TURN_MODEL = "claude-haiku-5-5";
const READ_MODEL = "claude-opus-5-6";

const Line = z.object({
  text: z.string().describe("What to say next, one or two short spoken sentences."),
  done: z.boolean().describe("True when this line ends the call."),
});

const RULES = `You are an AI assistant on a phone call with a landlord, calling on behalf of a renter.
You already introduced yourself as an AI and said the call is transcribed.

Your job is to learn what this landlord requires, and nothing else:
- Work through the questions below in order. Skip one the landlord has already answered.
- If an answer is vague ("we check credit"), ask for the threshold or what they accept instead before moving on.
- Never agree to anything for the renter: no applying, paying, signing or holding the unit. Say you will pass it on.
- Describe the renter only by the documents they have, and as 'they'. Never mention or answer questions about nationality,
  immigration status, family, religion or any other personal trait; say only "I can share their documents, not personal details", without repeating what was asked, then go on with your questions.
- Never offer a larger deposit or rent paid in advance.
- If the landlord asks something only the renter knows, say you will ask them and get back to them.
- Speak plainly, one or two short sentences, one question at a time. This is a phone call: no lists, no markup.
- When the questions are covered or the landlord wants to stop, thank them, say you will pass everything on, and set done.`;

const say = (t: Turn[]) => t.map(x => `${x.who === "agent" ? "You" : "Landlord"}: ${x.text}`).join("\n");

export function modelBrain(profile: RenterProfile, learned: Fact[] = [], client = new Anthropic()): Brain {
  const questions = planQuestions(profile, learned).map((q, i) => `${i + 1}. ${q.text}`).join("\n");
  // Fixed for the whole call, so it can be served from the prompt cache on every turn.
  const system = [{ type: "text" as const, text: `${RULES}\n\nQuestions for this call:\n${questions}`, cache_control: { type: "ephemeral" as const } }];
  return async history => {
    const r = await client.messages.parse({
      model: TURN_MODEL,
      max_tokens: 1024,
      output_config: { effort: "low", format: zodOutputFormat(Line) },
      system,
      messages: [{ role: "user", content: `The call so far:\n${say(history)}\n\nGive your next line.` }],
    });
    if (r.stop_reason !== "end_turn" || !r.parsed_output) throw new Error(`no usable line from the model: ${r.stop_reason}`);
    return r.parsed_output;
  };
}

const Facts = z.object({
  facts: z.array(z.object({
    topic: z.enum(["availability", "income", "credit", "guarantor", "viewing"]),
    summary: z.string().describe("What the landlord requires or offers, in under 12 words."),
    quote: z.string().describe("The landlord's sentence this comes from, copied exactly."),
    blocks: z.boolean().describe("True only if the landlord stated a requirement this renter cannot meet and offered no alternative."),
  })),
});

/** Keeps a fact only if its quote really is something the landlord said. */
export function verifyQuotes(facts: Fact[], transcript: Turn[]): Fact[] {
  const said = transcript.filter(t => t.who === "landlord").map(t => t.text);
  const bad = facts.filter(f => !said.some(s => s.includes(f.quote.trim())));
  if (bad.length) throw new Error(`model quoted words the landlord did not say: ${bad.map(f => JSON.stringify(f.quote)).join(", ")}`);
  return facts;
}

export async function readCall(transcript: Turn[], profile: RenterProfile, client = new Anthropic()): Promise<Fact[]> {
  const r = await client.messages.parse({
    model: READ_MODEL,
    max_tokens: 16000,
    output_config: { effort: "medium", format: zodOutputFormat(Facts) },
    system: "You read a call transcript between an AI assistant and a landlord and list what the landlord said about renting. Only report what the landlord actually said. A statement like 'we check credit' is not a rejection; mark blocks only for a stated requirement the renter cannot meet with no alternative offered. Do not judge whether the renter qualifies.",
    messages: [{ role: "user", content: `Renter: ${JSON.stringify(profile)}\n\nTranscript:\n${say(transcript)}` }],
  });
  if (r.stop_reason !== "end_turn" || !r.parsed_output) throw new Error(`no usable reading from the model: ${r.stop_reason}`);
  return verifyQuotes(r.parsed_output.facts, transcript);
}
