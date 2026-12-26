// Two preview calls for one new renter against the real Meko, to see memory change the second call.
// It writes to your datapack and uses free-tier allowance: 2 turns, about 10 memories, a few searches.
// Run: bun --env-file=.env scripts/meko-live.ts
import { runCall } from "../src/call";
import { Meko } from "../src/meko";
import { CallMemory } from "../src/memory";
import { planQuestions } from "../src/planner";
import { SCENARIOS } from "../src/scenarios";
import type { RenterProfile } from "../src/types";

const memory = new CallMemory(new Meko({ apiKey: process.env.MEKO_API_KEY ?? "", datapackId: process.env.MEKO_DATAPACK_ID ?? "" }));
const renter: RenterProfile = { monthlyBudget: 2800, moveIn: "February 1", hasUsCredit: false, incomeProofs: ["offer_letter", "overseas_bank_statement"], hasGuarantor: false };
const order = (learned: Parameters<typeof planQuestions>[1]) => planQuestions(renter, learned).map(q => q.topic + (q.movedUp ? "*" : "")).join(" > ");
const scenario = (id: string) => SCENARIOS.find(s => s.listingId === id)!;

const renterId = await memory.openRenter();
console.log("renter", renterId);
console.log("first call order: ", order([]));
const shared = await memory.lessons(renterId, renter);
console.log("shared lessons:", shared.map(l => `${l.topic} (${l.lessonId})`).join(", ") || "none");
const first = runCall(scenario("L2"), renter, [], shared.map(l => l.topic));
console.log("saved", await memory.saveCall(renterId, first, renter, [], 0, shared));

// Meko indexes a new memory a moment after it accepts it.
let recall = await memory.recall(renterId, renter);
for (let i = 0; i < 5 && !recall.facts.length; i++) { await new Promise(r => setTimeout(r, 2000)); recall = await memory.recall(renterId, renter); }
console.log(`recalled ${recall.facts.length} quoted facts, ignored ${recall.ignored} without a quote`);
for (const f of recall.facts) console.log(`  ${f.blocks ? "BLOCKS" : "ok    "} ${f.topic}: "${f.quote}" (${f.address}, ${f.memoryId})`);
console.log("second call order:", order(recall.facts));
const second = runCall(scenario("L1"), renter, recall.facts, shared.map(l => l.topic));
console.log("saved", await memory.saveCall(renterId, second, renter, recall.facts, recall.ignored, shared));
