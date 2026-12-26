// Gives the assistant the page's own operations. The rules live in web/page.ts, which the
// page's buttons use too; nothing is decided here. agent-manifest.json loads this module.
import { LISTINGS, page } from "./page.js";

const DOCUMENTS = ["offer_letter", "admission_letter", "overseas_bank_statement", "us_pay_stubs"];
const object = (properties, required = []) => ({ type: "object", additionalProperties: false, required, properties });
const listingId = { type: "string", enum: LISTINGS.map(l => l.id), description: "Listing id from website_get_page_state." };

export function registerActions(actions) {
  actions.register({
    name: "get_page_state",
    description: "Read today's date, the renter's profile, the questions the next call will ask in order, the listings, and what each landlord already called said, with quotes. Changes nothing and takes no arguments: send {}. Call it before answering about any of these, and again in each turn that needs it: the visitor can also use the page.",
    effect: "read",
    inputSchema: object({}),
    execute: () => page.getState(),
  });
  actions.register({
    name: "update_renter_profile",
    description: "Change what the AI may tell a landlord about the renter. Call it only when the visitor asks or states such a fact about themselves, and send only the fields they gave. Returns the profile and the next call's questions. Calls already made do not change.",
    effect: "write",
    inputSchema: object({
      moveInDate: { type: "string", description: "YYYY-MM-DD, today or later." },
      hasUsCredit: { type: "boolean", description: "Has a U.S. credit history." },
      hasCoSigner: { type: "boolean", description: "Has a co-signer or guarantor." },
      documents: { type: "array", items: { type: "string", enum: DOCUMENTS }, description: "Every document the renter can show. Replaces the list, so include the ones already there that still apply." },
    }),
    execute: args => page.updateProfile(args),
  });
  actions.register({
    name: "run_preview_call",
    description: "Run one preview call to a listing's scripted landlord with the renter's profile. No phone is dialed. Call it only when the visitor asks for that listing's call, one listing at a time. The browser asks the visitor to confirm. Each listing can be called once. The call is kept in the site's memory service, and starts from what earlier calls found. Returns what the landlord said, with quotes, and the next call's questions.",
    effect: "irreversible",
    inputSchema: object({ listingId }, ["listingId"]),
    execute: args => page.runPreviewCall(args.listingId),
  });
  actions.register({
    name: "search_memory",
    description: "Search the site's memory service (Meko) with one question. Returns what landlords told this renter on earlier calls, with quotes and memory ids, plus shared knowledge: lessons learned from other renters' calls and the calling rules. Changes nothing. Call it when the visitor asks what is remembered, what landlords usually require, why a rule exists, or anything a finished call may already answer. Works after the first remembered call.",
    effect: "read",
    inputSchema: object({ question: { type: "string", maxLength: 300, description: "One plain question." } }, ["question"]),
    execute: args => page.searchMemory(args.question),
  });
  actions.register({
    name: "get_call_record",
    description: "Read one finished call word for word: every line, why the AI said it, whether each calling rule was kept, and what memory of earlier calls it used and saved. Changes nothing. Call it when the visitor asks how a call went, why the AI said something, or for exact wording.",
    effect: "read",
    inputSchema: object({ listingId }, ["listingId"]),
    execute: args => page.callRecord(args.listingId),
  });
}
