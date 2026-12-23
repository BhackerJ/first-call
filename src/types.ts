/** why: for an agent line, the plan step or rule that produced it. Shown in the call record. */
export type Turn = { who: "agent" | "landlord"; text: string; why?: string };

/** What the renter has to show a landlord. Documents only: no nationality, no status. */
export type RenterProfile = {
  monthlyBudget: number;
  moveIn: string; // e.g. "February 1"
  hasUsCredit: boolean;
  incomeProofs: Array<"offer_letter" | "admission_letter" | "overseas_bank_statement" | "us_pay_stubs">;
  hasGuarantor: boolean;
};

export type Topic = "availability" | "income" | "credit" | "guarantor" | "viewing";

/** How a call ended. Drives the status word on the card. */
export type Outcome = "answered" | "voicemail" | "declined" | "wants_human" | "call_back_later";

/** One thing the landlord said, always with the sentence it came from. */
export type Fact = { topic: Topic; summary: string; quote: string; blocks: boolean };

/** openQuestions: things the landlord asked that only the renter can answer. */
export type CallResult = { listingId: string; address: string; outcome: Outcome; transcript: Turn[]; facts: Fact[]; openQuestions: string[] };
