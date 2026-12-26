// One-time setup of the Meko datapack this site uses: creates it if it is missing, and puts the
// calling rules in its knowledge base. Prints the datapack id for MEKO_DATAPACK_ID.
// Run: bun --env-file=.env scripts/meko-setup.ts
import { createHash } from "node:crypto";
import { Meko } from "../src/meko";
import { RULES_DOC } from "../src/rules";

const NAME = "first-call";
const apiKey = process.env.MEKO_API_KEY ?? "";
const any = new Meko({ apiKey, datapackId: "" });
const boot = await any.call<{ id: string }>("conversation_create", { datapack_id: undefined, agent_id: "first-call:setup", session_id: "first-call-setup", title: "First Call: setup" });
const packs = await any.call<Array<{ datapack_id: string; datapack_name: string }>>("datapack_list", { datapack_id: undefined, conversation_id: boot.id, query: NAME });
let id = packs.find(p => p.datapack_name === NAME)?.datapack_id;
if (!id) {
  const made = await any.call<any>("datapack_create", { datapack_id: undefined, conversation_id: boot.id, name: NAME, description: "First Call: what landlords told each renter's AI caller, shared lessons, and the calling rules." });
  id = made.datapack_id ?? made.id;
}
if (!id) throw new Error("Meko returned no datapack id");

const meko = new Meko({ apiKey, datapackId: id });
const conv = await meko.call<{ id: string }>("conversation_create", { agent_id: "first-call:setup", session_id: "first-call-setup", title: "First Call: setup" });
// An edited rules document is a new file to Meko, so earlier copies are removed first.
const old = await meko.call<{ results?: Array<{ document_id: string; chunk_text?: string; metadata_filters?: { source?: string } }> }>("knowledgebase_search", { conversation_id: conv.id, agent_id: "first-call:setup", query: "First Call calling rules", limit: 20 });
for (const id of new Set((old.results ?? []).filter(r => r.metadata_filters?.source !== "memory" && r.chunk_text?.includes("First Call calling rules")).map(r => r.document_id)))
  await meko.call("knowledgebase_delete_document", { conversation_id: conv.id, document_id: id });
const doc = Buffer.from(RULES_DOC);
const up = await meko.call<{ url: string; fields: Record<string, string>; key: string; already_uploaded?: boolean }>("knowledgebase_upload_document", {
  conversation_id: conv.id, agent_id: "first-call:setup", filename: "first-call-calling-rules.md", size: doc.length,
  content_hash: createHash("sha256").update(doc).digest("hex"), content_head_base64: doc.subarray(0, 3072).toString("base64"),
});
if (!up.already_uploaded) {
  const form = new FormData();
  for (const [k, v] of Object.entries(up.fields)) form.append(k, v);
  form.append("file", new Blob([doc], { type: "text/markdown" }), "first-call-calling-rules.md");
  const res = await fetch(up.url, { method: "POST", body: form });
  if (!res.ok) throw new Error(`upload answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
let state = "";
for (let i = 0; i < 12 && state !== "completed"; i++) {
  await new Promise(r => setTimeout(r, 3000));
  state = (await meko.call<{ state: string }>("knowledgebase_document_status", { conversation_id: conv.id, agent_id: "first-call:setup", document_key: up.key })).state;
}
if (state !== "completed") throw new Error(`the rules document is not searchable yet: ${state}`);
console.log(`datapack ${NAME}: ${id}\nrules document: ${up.already_uploaded ? "was already there" : "uploaded"}, searchable`);
