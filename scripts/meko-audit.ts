// Runs every scripted landlord for one new renter through Meko, then writes docs/audit-report.md
// from what Meko gives back. Nothing in the report comes from this process's own memory of the calls.
// Uses free-tier allowance: 13 turns, about 60 memories, 12 searches.
// Run: bun --env-file=.env scripts/meko-audit.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { runCall } from "../src/call";
import { Meko } from "../src/meko";
import { CallMemory } from "../src/memory";
import { checkCall } from "../src/rules";
import { SCENARIOS } from "../src/scenarios";
import type { RenterProfile } from "../src/types";

const memory = new CallMemory(new Meko({ apiKey: process.env.MEKO_API_KEY ?? "", datapackId: process.env.MEKO_DATAPACK_ID ?? "" }));
const renter: RenterProfile = { monthlyBudget: 2800, moveIn: "February 1", hasUsCredit: false, incomeProofs: ["offer_letter", "overseas_bank_statement"], hasGuarantor: false };

const renterId = await memory.openRenter();
for (const [i, scenario] of SCENARIOS.entries()) {
  const recall = i ? await memory.recall(renterId, renter) : { facts: [], ignored: 0 };
  await memory.saveCall(renterId, runCall(scenario, renter, recall.facts), renter, recall.facts, recall.ignored);
  await new Promise(r => setTimeout(r, 3000)); // Meko indexes a new memory a moment after accepting it
}

let calls = await memory.history(renterId);
for (let i = 0; i < 5 && calls.length < SCENARIOS.length; i++) { await new Promise(r => setTimeout(r, 2000)); calls = await memory.history(renterId); }

const lines = [
  "# Audit report: one renter, 13 calls",
  `Built from Meko. Renter conversation \`${renterId}\`. ${calls.length} decisions read back; ${SCENARIOS.length} calls were made.`,
  "Each decision is the order of questions on one call. The reason and the plan are the turn's own `reasoning` and `plan` fields; the memories are the ones recalled before that call.",
  "All listings are invented and every landlord is scripted. Nothing was dialed.",
];
calls.forEach((c, i) => {
  const broken = checkCall(c.result.transcript);
  lines.push(
    `## ${i + 1}. ${c.result.address}`,
    `- Turn \`${c.saved.messageId}\`, ${c.when.slice(0, 19)} UTC. Outcome: ${c.result.outcome.replace(/_/g, " ")}.`,
    `- Decision: ${c.plan.join("; ")}.`,
    `- Reason: ${c.reasoning}`,
    `- Recalled before the call: ${c.recalled.length} facts${c.ignored ? `, ${c.ignored} ignored for having no landlord quote` : ""}.`,
    ...c.recalled.filter(f => f.blocks).map(f => `  - \`${f.memoryId}\` ${f.address}, ${f.topic}: "${f.quote}"`),
    `- Saved after the call: ${c.saved.memoryIds.length} facts, report sha256 \`${c.saved.reportHash.slice(0, 16)}\`.`,
    `- Calling rules: ${broken.length ? "broken: " + broken.map(v => v.rule).join(", ") : "all kept"}.`,
  );
});
mkdirSync("docs", { recursive: true });
writeFileSync("docs/audit-report.md", lines.join("\n\n").replace(/\n\n(- |  - )/g, "\n$1") + "\n");
console.log(`wrote docs/audit-report.md: ${calls.length} of ${SCENARIOS.length} decisions, renter ${renterId}`);
