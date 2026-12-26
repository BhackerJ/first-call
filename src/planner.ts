// Decides what to ask and in what order. Earlier calls change the order:
// whatever blocked the renter last time is asked right after availability, and so is
// whatever landlords have told other renters with the same qualifications (`shared`).
import type { Fact, RenterProfile, Topic } from "./types";

export type Question = { topic: Topic; text: string; movedUp?: boolean; shared?: boolean };

const PROOF: Record<RenterProfile["incomeProofs"][number], string> = {
  offer_letter: "a signed offer letter",
  admission_letter: "a university admission letter",
  overseas_bank_statement: "bank statements from abroad",
  us_pay_stubs: "recent pay stubs",
};

export function planQuestions(p: RenterProfile, learned: Fact[] = [], shared: Topic[] = []): Question[] {
  const proofs = p.incomeProofs.map(x => PROOF[x]).join(" and ") || "no income documents yet";
  const all: Question[] = [
    { topic: "availability", text: `Is the unit still available for a move-in around ${p.moveIn}?` },
    { topic: "income", text: `What income do you require, and would ${proofs} work as proof?` },
    { topic: "credit", text: p.hasUsCredit
        ? "Is there a minimum credit score?"
        : "The renter has no U.S. credit history yet. Is there a minimum score, or other documents you accept instead?" },
    { topic: "guarantor", text: p.hasGuarantor
        ? "Do you accept a guarantor, and are there requirements for one?"
        : "Is a guarantor required, or is there another way to qualify without one?" },
    { topic: "viewing", text: "When could they come see the place?" },
  ];
  const own = learned.filter(f => f.blocks).map(f => f.topic);
  const blockers = [...new Set([...own, ...shared])];
  const rank = (q: Question) => q.topic === "availability" ? 0 : blockers.includes(q.topic) ? 1 : 2;
  return all.map((q, i) => ({ q, i })).sort((a, b) => rank(a.q) - rank(b.q) || a.i - b.i).map(x => ({ ...x.q, movedUp: blockers.includes(x.q.topic), shared: !own.includes(x.q.topic) && shared.includes(x.q.topic) }));
}
