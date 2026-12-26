// Renders a call result as a Put Roots task card. The markup and class names follow the
// Put Roots map page (mvCardHtml / mvRulesHtml) so the copied stylesheet applies unchanged.
// Status words are the product's own English set; no new ones are introduced here.
import type { CallResult, Fact, Topic } from "../src/types";
import type { Listing } from "./listings";

export const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

// Lucide "phone", drawn the way the product draws card-head icons.
const PHONE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>';

const SHOWN = 2;
const WEIGHT: Topic[] = ["income", "credit", "guarantor", "viewing", "availability"];

type View = { word: string; cls: string; line: string; short?: boolean };

/** The status word and line for a finished call. */
export function view(r: CallResult): View {
  const blockers = r.facts.filter(f => f.blocks).length;
  switch (r.outcome) {
    case "voicemail": return { word: "waiting on them", cls: "st-them", line: "Reached voicemail. No message left.", short: true };
    case "call_back_later": return { word: "waiting on them", cls: "st-them", line: "Asked to be called back later.", short: true };
    case "declined": return { word: "couldn't get through", cls: "st-bad", line: "The landlord did not want to talk on this call. Next step: write to them instead." };
    case "wants_human": return { word: "needs you", cls: "st-you", line: "The landlord wants to speak with you directly." };
    case "answered":
      if (r.openQuestions.length) return { word: "needs an answer", cls: "st-ans", line: r.openQuestions[0] };
      return blockers
        ? { word: "found it", cls: "st-ok", line: `${blockers} of ${r.facts.length} answers could block you.` }
        : { word: "found it", cls: "st-ok", line: "Nothing they said rules you out." };
  }
}

const CHEVRON = '<span class="mvcar"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true" style="width:14px;height:14px;stroke-width:1.5;opacity:1"><path d="m6 9 6 6 6-6"/></svg></span>';

/** `note` says whether the call was remembered; it joins the receipt line. */
export function callCardHtml(r: CallResult, when: string, note = ""): string {
  const v = view(r);
  const id = esc(r.listingId);
  const head = `<div class="mvhome"><div class="mvhead">${PHONE}<b>${esc(r.address)}</b></div></div>`;
  const receipt = `<div class="mvsrc">call · ${esc(when)} · ${r.transcript.length} turns${note ? " · " + esc(note) : ""}</div>`;
  // Ball in the landlord's court: a grey short row, never the hero (same as the product's "waiting on them").
  if (v.short)
    return `<div class="mvcard" data-pin="${id}" style="margin:0 0 8px">${head}<div class="mvrow mvwait" data-t="${id}"><div class="mvrh" data-mvtg="${id}"><span class="mvst">${v.word}</span><span class="mvt">${esc(v.line)}</span><span class="mvdue"></span>${CHEVRON}</div></div>${receipt}</div>`;
  // Each answer is printed with the landlord's own sentence under it, so a misreading is visible.
  // What could block the renter comes first; past two answers the rest wait behind "+N more".
  const ordered = [...r.facts].sort((a, b) => Number(b.blocks) - Number(a.blocks) || WEIGHT.indexOf(a.topic) - WEIGHT.indexOf(b.topic));
  const rule = (f: Fact, i: number) =>
    `<div class="mvrule"${i >= SHOWN ? " hidden" : ""}><b>${esc(f.topic)}</b>: ${esc(f.summary)}<div class="mvrulesrc">${esc(f.quote)}</div></div>`;
  const facts = r.facts.length ? `<div class="mvrules-out mvsrc" data-t="${id}">${ordered.map(rule).join("")}</div>` : "";
  const more = r.facts.length > SHOWN ? `<button type="button" class="mvmore" onclick="return fcMore(this)">+${r.facts.length - SHOWN} more</button>` : "";
  // One action per card: open the record of what was said and why.
  const act = `<div class="mvact"><button type="button" class="secbtn" onclick="return fcLog('${id}')">Call record</button>${more}</div>`;
  return `<div class="mvcard" data-pin="${id}" style="margin:0 0 8px">${head}<div class="mvrow open mvhero" data-t="${id}"><div class="mvrh" data-mvtg="${id}"><span class="mvst ${v.cls}">${v.word}</span><span class="mvidx"></span></div><div class="mvt mvtitle">${esc(v.line)}</div><div class="mvrb">${facts}${act}</div></div>${receipt}</div>`;
}

// Lucide "bot", the icon the product puts on its "AI calls for me" button.
const BOT = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>';

/** A listing in the results rail, in the product's listing-card markup (no photo: these are invented). */
export function listingCardHtml(l: Listing, letter: string): string {
  return `<div class="rc" data-u="${l.id}"><div class="rc-nm" title="${esc(l.address)}">${esc(l.address)}</div><div class="rc-top"><b class="lpin sm">${letter}</b><span class="rc-p">$${l.price.toLocaleString("en-US")}</span><span class="rc-bt"><span>${l.beds}</span></span></div><div class="rc-m">${esc(l.hood)}</div><div class="rc-acts"><span class="act prim" data-u="${l.id}" onclick="return fcCall(this)">${BOT}AI calls for me</span></div><div class="rc-rcpt"><span>invented listing · scripted landlord</span></div></div>`;
}
