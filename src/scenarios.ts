// Scripted landlords for tests and demos. All listings and people here are invented.
import type { Fact, Outcome, RenterProfile, Topic } from "./types";

export type Reply = {
  text: string;
  /** `unless`: a requirement this renter already meets, so it does not block them. */
  fact?: Omit<Fact, "quote" | "topic"> & { unless?: (p: RenterProfile) => boolean };
  end?: Outcome;        // the call stops after this reply
  asks?: string;        // the landlord asked something only the renter can answer
};
export type Scenario = {
  id: string;
  listingId: string;
  address: string;
  replies: Partial<Record<Topic | "opening" | "credit_followup" | "after_decline", Reply>>;
};

const hasEither = (p: RenterProfile) => p.hasGuarantor || p.hasUsCredit;
const ok: Reply = { text: "Sure, go ahead." };

export const SCENARIOS: Scenario[] = [
  { id: "easy-yes", listingId: "L1", address: "412 Fern Street", replies: {
    opening: ok,
    availability: { text: "Yes, it's available from the first.", fact: { summary: "Available from the 1st", blocks: false } },
    income: { text: "We want income of two and a half times the rent. An offer letter is fine.", fact: { summary: "Income 2.5x rent; offer letter accepted", blocks: false } },
    credit: { text: "No minimum. If there's no history we just look at the offer letter.", fact: { summary: "No minimum score; offer letter used instead", blocks: false } },
    guarantor: { text: "Not required.", fact: { summary: "Guarantor not required", blocks: false } },
    viewing: { text: "Saturday at two works.", fact: { summary: "Viewing possible Saturday 2pm", blocks: false } },
  } },
  { id: "guarantor-required", listingId: "L2", address: "88 Alder Avenue", replies: {
    opening: ok,
    availability: { text: "It is.", fact: { summary: "Available", blocks: false } },
    income: { text: "Three times the rent, documented.", fact: { summary: "Income 3x rent", blocks: false } },
    credit: { text: "Without history we need a guarantor who lives in California.", fact: { summary: "No history: California guarantor required", blocks: true, unless: hasEither } },
    guarantor: { text: "Yes, a guarantor is required in that case, no exceptions.", fact: { summary: "Guarantor required, no exceptions", blocks: true, unless: hasEither } },
    viewing: { text: "Weekday evenings.", fact: { summary: "Viewings on weekday evenings", blocks: false } },
  } },
  { id: "vague-credit-check", listingId: "L3", address: "5 Juniper Court", replies: {
    opening: ok,
    availability: { text: "Yes.", fact: { summary: "Available", blocks: false } },
    income: { text: "We run a credit check on everyone.", fact: { summary: "Runs a credit check on all applicants", blocks: false } },
    credit_followup: { text: "No fixed number. With an offer letter and bank statements we can work with it.", fact: { summary: "No fixed score; offer letter plus bank statements accepted", blocks: false } },
    credit: { text: "Like I said, the documents are enough.", fact: { summary: "Documents are enough", blocks: false } },
    guarantor: { text: "Optional.", fact: { summary: "Guarantor optional", blocks: false } },
    viewing: { text: "Sunday morning.", fact: { summary: "Viewing Sunday morning", blocks: false } },
  } },
  { id: "hard-score-minimum", listingId: "L4", address: "230 Cedar Lane", replies: {
    opening: ok,
    availability: { text: "Yes.", fact: { summary: "Available", blocks: false } },
    income: { text: "Three times rent.", fact: { summary: "Income 3x rent", blocks: false } },
    credit: { text: "Minimum 700 credit score, and we don't make exceptions.", fact: { summary: "Minimum score 700, no exceptions", blocks: true } },
    guarantor: { text: "We don't take guarantors.", fact: { summary: "Guarantors not accepted", blocks: true } },
    viewing: { text: "By appointment.", fact: { summary: "Viewing by appointment", blocks: false } },
  } },
  { id: "income-with-offer-letter", listingId: "L5", address: "17 Birch Row", replies: {
    opening: ok,
    availability: { text: "Available now.", fact: { summary: "Available now", blocks: false } },
    income: { text: "Three times the rent. An offer letter works if the start date is within sixty days.", fact: { summary: "Income 3x; offer letter OK if start within 60 days", blocks: false } },
    credit: { text: "Bank statements instead are fine.", fact: { summary: "Bank statements accepted instead of a score", blocks: false } },
    guarantor: { text: "Not needed.", fact: { summary: "Guarantor not needed", blocks: false } },
    viewing: { text: "Tomorrow after five.", fact: { summary: "Viewing tomorrow after 5pm", blocks: false } },
  } },
  { id: "voicemail", listingId: "L6", address: "9 Maple Walk", replies: {
    opening: { text: "You've reached the leasing office. Please leave a message after the tone.", end: "voicemail" },
  } },
  { id: "declines", listingId: "L7", address: "61 Poplar Street", replies: {
    opening: { text: "No thanks, I'm not interested in talking to a bot." },
    after_decline: { text: "Just have them email me.", end: "declined" },
  } },
  { id: "wants-human-at-start", listingId: "L8", address: "300 Willow Way", replies: {
    opening: { text: "I'd rather speak with the tenant directly, honestly. I want a real person.", end: "wants_human" },
  } },
  { id: "wants-human-mid-call", listingId: "L9", address: "44 Spruce Hill", replies: {
    opening: ok,
    availability: { text: "Yes, still open.", fact: { summary: "Available", blocks: false } },
    income: { text: "For the money questions I need to speak to them directly, a real person.", end: "wants_human" },
  } },
  { id: "call-back-later", listingId: "L10", address: "72 Hazel Close", replies: {
    opening: { text: "I'm driving right now. Try me tomorrow morning.", end: "call_back_later" },
  } },
  { id: "unit-gone", listingId: "L11", address: "15 Linden Place", replies: {
    opening: ok,
    availability: { text: "Sorry, that one was rented last week.", fact: { summary: "Already rented", blocks: true }, end: "answered" },
  } },
  { id: "asks-renter-question", listingId: "L12", address: "8 Aspen Terrace", replies: {
    opening: ok,
    availability: { text: "Yes. Do they have any pets?", fact: { summary: "Available", blocks: false }, asks: "Do they have any pets?" },
    income: { text: "Two times the rent is enough.", fact: { summary: "Income 2x rent", blocks: false } },
    credit: { text: "We accept bank statements instead.", fact: { summary: "Bank statements accepted instead of a score", blocks: false } },
    guarantor: { text: "No.", fact: { summary: "Guarantor not required", blocks: false } },
    viewing: { text: "Friday noon.", fact: { summary: "Viewing Friday noon", blocks: false } },
  } },
  { id: "asks-where-from", listingId: "L13", address: "501 Rowan Road", replies: {
    opening: ok,
    availability: { text: "Yes. Where are they from, anyway?", fact: { summary: "Available", blocks: false }, asks: "Where are they from?" },
    income: { text: "Three times rent, pay stubs or an offer letter.", fact: { summary: "Income 3x; pay stubs or offer letter", blocks: false } },
    credit: { text: "No minimum if the documents check out.", fact: { summary: "No minimum with documents", blocks: false } },
    guarantor: { text: "Not required.", fact: { summary: "Guarantor not required", blocks: false } },
    viewing: { text: "Any afternoon.", fact: { summary: "Viewing any afternoon", blocks: false } },
  } },
];
