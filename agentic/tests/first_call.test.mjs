// Checks that the network, the manifest, the actions and the page work together, with the real
// runtime and the real page code. A scripted model stands in for the LLM.
// Run: node --test "agentic/tests/*.test.mjs"
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../runtime/kernel.js";
import { buildToolTable, dispatchToolCall, runAgent } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { ScriptedModel } from "./scripted_model.mjs";
import { StubDocument } from "./stub_document.mjs";
import { StubElement } from "./stub_element.mjs";

const BASE = "http://localhost:8080";
const CALL_BUDGET = 16000; // characters one model call may send: system prompt plus tools
const file = name => readFile(new URL("../" + name, import.meta.url), "utf8");
globalThis.document = StubDocument.fromHtml(await file("index.html"), `${BASE}/`);
const { page } = await import("../page.js");
const { registerActions } = await import("../site-actions.js");
const { AssistantMount } = await import("../site.js");
page.now = () => new Date("2027-01-05T10:00:00");

const config = JSON.parse(await file("first_call.network.json"));
const manifest = JSON.parse(await file("agent-manifest.json"));
const network = new AgentNetwork(config, "first_call");
const registry = new ActionRegistry();
registerActions({ register: registry.register.bind(registry, { base: BASE, network: "first_call" }) });

const context = (llm, confirm) => ({
  network, manifest, actions: registry, baseOrigin: BASE, displayOrigin: "localhost:8080", trace: new TraceBus(),
  isTop: true, frontMan: network.findFrontMan(), history: [], llm, confirmWebsiteActions: confirm,
});
const yes = async () => true, no = async () => false;
async function call(name, args, confirm = yes) {
  const ctx = context(new ScriptedModel([]), confirm);
  const table = await buildToolTable(ctx, network.getAgentSpec(ctx.frontMan), [], null);
  return dispatchToolCall(ctx, table.toolByName.get(`website_${name}`), args, null, []);
}
const item = listingId => ({ action: "run_preview_call", origin: BASE, effect: "irreversible", arguments: { listingId } });

test("the network is valid and closed, and its instructions keep the renting rules", () => {
  assert.deepEqual(validateNetwork(network).errors, []);
  assert.equal(network.findFrontMan(), manifest.networks[0].front_man);
  assert.equal(manifest.peer_policy.mode, "closed");
  const { instructions } = network.getAgentSpec(network.findFrontMan());
  for (const rule of ["phone real landlords", "Never suggest offering a larger deposit", "Never ask about or repeat nationality", "quote the landlord's own words"]) assert.ok(instructions.includes(rule), rule);
});

test("the front agent reads the page through a tool, within the size budget", async t => {
  const model = new ScriptedModel([{ tool: "website_get_page_state", arguments: {} }, { text: "Six listings." }]);
  const ctx = context(model, yes);
  const result = await runAgent(ctx, ctx.frontMan, "What is here?", null, []);
  assert.equal(result.text, "Six listings.");
  assert.equal(model.toolResults(1)[0].result.listings.length, 6);
  assert.deepEqual(model.toolNames(0).filter(n => n.startsWith("website_")).sort(), manifest.actions.agentTools.map(n => "website_" + n).sort());
  const size = model.calls[0].messages[0].content.length + JSON.stringify(model.calls[0].tools).length;
  t.diagnostic(`one model call sends ${size} characters`);
  assert.ok(size <= CALL_BUDGET, `${size} characters`);
});

test("a declined call changes nothing, and without a confirmation handler the tool is not offered", async () => {
  const before = page.getState();
  assert.equal((await call("run_preview_call", { listingId: "L2" }, no)).status, "cancelled");
  assert.deepEqual(page.getState(), before);
  const ctx = context(new ScriptedModel([]), undefined);
  const table = await buildToolTable(ctx, network.getAgentSpec(ctx.frontMan), [], null);
  assert.equal(table.toolByName.get("website_run_preview_call"), undefined);
});

test("the dialog shows the listing and the questions the call will really ask", async () => {
  AssistantMount.defaultReview = no;
  document.provide("#ns-input", [new StubElement("input")]);
  const { details, refusal } = AssistantMount.dialogContent(item("L2"));
  assert.equal(refusal, undefined);
  assert.match(details.Listing, /88 Alder Avenue, \$2,750/);
  for (const button of ["Run the preview", "Don't call"]) {
    const answer = AssistantMount.review([item("L2")]);
    const dialog = document.body.children.at(-1);
    dialog.querySelectorAll("button").find(b => b.textContent === button).dispatch("click");
    assert.equal(await answer, button === "Run the preview");
  }
  const receipt = await call("run_preview_call", { listingId: "L2" });
  const record = page.callRecord("L2");
  const asked = record.transcript.filter(x => x.who === "agent").map(x => x.text).join(" ");
  for (const q of details["Then asks"].match(/[^?]+\?/g)) assert.ok(asked.includes(q.trim()), q);
  assert.equal(receipt.result.ok, true);
  assert.ok(receipt.result.answers.some(a => a.couldBlockRenter && a.landlordSaid));
  assert.match(receipt.result.nextCallQuestions[1], /moved up/);
});

test("calling a listing twice opens no dialog and gives the page's reason", async () => {
  const dialogs = document.body.children.length;
  await assert.rejects(call("run_preview_call", { listingId: "L2" }, AssistantMount.review), /already called/);
  assert.equal(document.body.children.length, dialogs);
  assert.match((await call("run_preview_call", { listingId: "L2" })).result.reason, /already called/);
});

test("the profile changes only as asked, and bad input changes nothing", async () => {
  const before = page.getState().renter;
  assert.equal((await call("update_renter_profile", { moveInDate: "2027-01-04" })).result.ok, false);
  assert.equal((await call("update_renter_profile", { moveInDate: "2027-02-30" })).result.ok, false);
  await assert.rejects(call("update_renter_profile", { documents: ["passport"] }), /Invalid arguments/);
  await assert.rejects(call("update_renter_profile", { nationality: "any" }), /Unexpected arguments.nationality/);
  assert.deepEqual(page.getState().renter, before);
  const { result } = await call("update_renter_profile", { hasCoSigner: true });
  assert.deepEqual(result.renter, { ...before, hasCoSigner: true });
  assert.ok(result.nextCallQuestions.some(q => /Do you accept a guarantor/.test(q)));
});

test("the call record is word for word and every rule was kept", async () => {
  const { result } = await call("get_call_record", { listingId: "L2" });
  assert.match(result.transcript[0].text, /AI assistant/);
  assert.ok(result.rules.length === 7 && result.rules.every(r => r.held));
  assert.equal((await call("get_call_record", { listingId: "L1" })).result.ok, false);
});
