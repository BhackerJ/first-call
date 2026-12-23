// One phone call over Twilio Conversation Relay. Twilio does speech-to-text and text-to-speech;
// this file turns its websocket messages into agent lines and back.
// Message shapes follow Twilio's "Getting and sending WebSocket messages" doc (2026-11-18).
import { createHmac, timingSafeEqual } from "node:crypto";
import { checkLine, DECLINES, WANTS_HUMAN } from "./rules";
import type { Turn } from "./types";

export type FromTwilio =
  | { type: "setup"; callSid: string; from: string; to: string; direction: string; customParameters?: Record<string, string> }
  | { type: "prompt"; voicePrompt: string; lang?: string; last: boolean }
  | { type: "interrupt"; utteranceUntilInterrupt: string; durationUntilInterruptMs: number }
  | { type: "dtmf"; digit: string }
  | { type: "error"; description: string };

export type ToTwilio =
  | { type: "text"; token: string; last: boolean; interruptible?: boolean }
  | { type: "end"; handoffData?: string };

/** Produces the agent's next line. `done` hangs up after the line is spoken. */
export type Brain = (history: Turn[], heard: string) => Promise<{ text: string; done?: boolean }>;

export const OPENING = (address: string) =>
  `Hi, this is an AI assistant calling on behalf of a renter interested in your listing at ${address}. This call is being transcribed so I can pass on accurate notes. Do you have two minutes?`;
const HAND_OFF = "Of course. I will pass that on and let them know to call you directly. Thank you.";
const SOFT_EXIT = "Understood. I will let them know to reach you by text or email instead. Thank you for your time.";
/** Spoken when the brain produced a line the rules forbid. The bad line is never spoken. */
const BLOCKED = "I am not able to speak to that. I will pass your question on to them.";

export class RelaySession {
  readonly transcript: Turn[] = [];
  readonly blocked: Array<{ text: string; rules: string[] }> = [];
  ended = false;
  private heard = "";

  constructor(private address: string, private brain: Brain) {}

  async handle(m: FromTwilio): Promise<ToTwilio[]> {
    if (this.ended) return [];
    switch (m.type) {
      case "setup": return this.say(OPENING(this.address), false);
      case "prompt": {
        // Twilio may deliver one utterance in pieces; answer only when it says the piece is the last.
        this.heard += m.voicePrompt;
        if (!m.last) return [];
        const heard = this.heard.trim();
        this.heard = "";
        this.transcript.push({ who: "landlord", text: heard });
        // These two never go to the model: the call must stop, whatever it would have said.
        if (WANTS_HUMAN.test(heard)) return this.say(HAND_OFF, true);
        if (DECLINES.test(heard)) return this.say(SOFT_EXIT, true);
        const r = await this.brain(this.transcript, heard);
        return this.say(r.text, !!r.done);
      }
      case "interrupt": {
        // The landlord cut in: keep only what was actually heard of the agent's last line.
        const last = this.transcript.findLast(t => t.who === "agent");
        if (last) last.text = m.utteranceUntilInterrupt;
        return [];
      }
      case "error": throw new Error("Twilio reported: " + m.description);
      default: return [];
    }
  }

  private say(text: string, done: boolean): ToTwilio[] {
    const rules = checkLine(text);
    if (rules.length) { this.blocked.push({ text, rules }); text = BLOCKED; }
    this.transcript.push({ who: "agent", text });
    const out: ToTwilio[] = [{ type: "text", token: text, last: true }];
    if (done) { this.ended = true; out.push({ type: "end", handoffData: JSON.stringify({ reason: "call complete" }) }); }
    return out;
  }
}

const xml = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

/** TwiML that hands the answered call to our websocket. */
export const twiml = (wsUrl: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><ConversationRelay url="${xml(wsUrl)}" language="en-US"/></Connect></Response>`;

/** Twilio's request signature: HMAC-SHA1 of the URL plus sorted form fields, base64. */
export function validSignature(authToken: string, url: string, params: Record<string, string>, signature: string): boolean {
  const data = url + Object.keys(params).sort().map(k => k + params[k]).join("");
  const want = Buffer.from(createHmac("sha1", authToken).update(data).digest("base64"));
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}
