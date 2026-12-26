// Browser side of the preview page: draws what page.ts holds and sends clicks to it.
import type { RenterProfile } from "../src/types";
import { callCardHtml, esc, listingCardHtml } from "./card";
import { LISTINGS } from "./listings";
import { page, type Memory } from "./page";
import mapStyle from "./map-style.json"; // copy of https://tiles.openfreemap.org/styles/liberty

declare const L: any; // Leaflet, loaded from the page
const $ = (id: string) => document.getElementById(id)!;

// The confirm dialog of the Put Roots map page (uiConfirm), same markup and behavior.
function uiConfirm(title: string, body: string, okLabel: string, cb: (yes: boolean) => void) {
  const w = document.createElement("div");
  w.className = "cfm-wrap";
  w.innerHTML = '<div class="cfm"><div class="cfm-t"></div><div class="cfm-b"></div><div class="cfm-a"><button class="cfm-no">Cancel</button><button class="cfm-ok"></button></div></div>';
  w.querySelector(".cfm-t")!.textContent = title;
  w.querySelector(".cfm-b")!.textContent = body;
  const ok = w.querySelector<HTMLButtonElement>(".cfm-ok")!;
  ok.textContent = okLabel;
  const done = (yes: boolean) => { w.remove(); document.removeEventListener("keydown", onKey); cb(yes); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") done(false); };
  w.querySelector<HTMLButtonElement>(".cfm-no")!.onclick = () => done(false);
  ok.onclick = () => done(true);
  w.addEventListener("click", e => { if (e.target === w) done(false); });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(w);
  ok.focus();
}

const tel = (d: string) => `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;

function fcCall(el: HTMLElement) {
  const l = LISTINGS.find(x => x.id === el.dataset.u)!;
  if (!page.checkCall(l.id).ok) return false;
  uiConfirm("Let the AI make this call for you?",
    `Calls ${tel(l.phone)} about \u201C${l.address}\u201D in English, says it's an AI calling for a renter, asks: still available · tour · requirements. Free.\n\nPreview mode \u2014 nothing is dialed. A scripted landlord answers.`,
    "Run the preview", yes => { if (yes) page.runPreviewCall(l.id); });
  return false;
}

// Calls run on this site's server, which keeps them in Meko and gives each call what earlier ones found.
const RENTER_KEY = "first-call-renter";
if (location.protocol.startsWith("http")) page.remember = async asked => (await fetch("/api/calls", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(asked) })).json();
if (page.remember) page.lookUp = async (renterId, question) => (await fetch(`/api/memory?renter=${renterId}&q=${encodeURIComponent(question)}`)).json();
const memoryLine = (m: Memory) => m.state === "off" ? "not remembered" : ["remembered", m.recalled.length ? `${m.recalled.length} facts recalled` : "", m.lessons.length ? `${m.lessons.length} shared ${m.lessons.length > 1 ? "lessons" : "lesson"} used` : "", m.learned.length ? "new shared lesson" : ""].filter(Boolean).join(" · ");
page.onStart = id => { document.querySelector<HTMLElement>(`.rc .act[data-u="${id}"]`)!.lastChild!.textContent = "Calling\u2026"; };

// Runs after every call, whether a button or the assistant started it, and for calls read back from memory.
page.onCall = id => {
  const { r, when, memory } = page.calls.get(id)!;
  if (page.renterId) localStorage.setItem(RENTER_KEY, page.renterId);
  const el = document.querySelector<HTMLElement>(`.rc .act[data-u="${id}"]`)!;
  el.classList.replace("prim", "done");
  el.textContent = "Called";
  const note = document.createElement("div");
  note.className = "callnote";
  note.innerHTML = "Preview mode: <b>no call was placed</b>.";
  el.parentNode!.appendChild(note);
  $("fc-results").insertAdjacentHTML("afterbegin", callCardHtml(r, when, memoryLine(memory)));
  $("rail-list").scrollTo({ top: 0, behavior: "smooth" });
};

// The call record: every line, why the AI said it, what was taken from each answer, and the rule check.
function fcLog(id: string) {
  const x = page.calls.get(id);
  if (!x) return false;
  const { r, when } = x;
  // The product's chat bubbles: the AI speaks for the renter, so its lines sit on the renter's side.
  const turns = `<div>${r.transcript.map(t => {
    const taken = t.who === "landlord" ? r.facts.filter(f => f.quote === t.text) : [];
    const under = t.why ?? taken.map(f => `noted as ${f.topic}: ${f.summary}${f.blocks ? " (could block)" : ""}`).join("; ");
    return `<div class="msg ${t.who === "agent" ? "u" : "a"}"><div class="b">${esc(t.text)}</div>${under ? `<div class="mvsrc" style="border:0">${esc(under)}</div>` : ""}</div>`;
  }).join("")}</div>`;
  const rules = page.rules(id).map(x => `<div class="arow"><span>${esc(x.rule)}</span><b>${x.held ? "held" : "broken"}</b></div>`).join("");
  $("fclog-title").textContent = r.address;
  $("fclog-body").innerHTML = label(`${when} · preview, scripted landlord`) + turns + label("Memory used on this call") + memoryHtml(id) + label("Rules checked on this call") + rules;
  $("fclog").classList.add("open");
  return false;
}

const label = (t: string) => `<div style="font-size:12px;color:var(--muted);margin:14px 0 4px">${esc(t)}</div>`;
const arow = (k: string, v: string) => `<div class="arow"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;

// What Meko gave this call before it started and what it kept afterwards. Each recalled fact that
// changed the question order is shown with the landlord's words and the id of the memory it came from.
function memoryHtml(id: string) {
  const m = page.memory(id);
  if (!m.remembered) return `<div class="callnote">Not remembered. ${esc(m.reason)} This call ran in your browser only.</div>`;
  const used = m.recalledBeforeCall.filter(f => f.couldBlockRenter);
  const facts = used.length ? `<div class="mvrules-out mvsrc">${used.map(f =>
    `<div class="mvrule"><b>${esc(f.topic)}</b>: ${esc(f.summary)} (${esc(f.from)})<div class="mvrulesrc">${esc(f.landlordSaid)}</div><div class="mvrulesrc">memory ${esc(f.memoryId)}</div></div>`).join("")}</div>` : "";
  // A shared lesson is shown with the landlords' own sentences behind it, and says it came from other renters' calls.
  const lessons = (list: typeof m.sharedLessonsUsed, lead: string) => list.length ? `<div class="mvrules-out mvsrc">${list.map(l =>
    `<div class="mvrule"><b>${esc(lead)} · ${esc(l.topic)}</b>: ${l.landlordsSaid.length} landlords told renters with ${esc(l.forRentersWith)} it could block them${l.landlordsSaid.map(e => `<div class="mvrulesrc">${esc(e.at)}: ${esc(e.quote)}</div>`).join("")}<div class="mvrulesrc">lesson ${esc(l.lessonId)} · learned ${esc(l.learned)}</div></div>`).join("")}</div>` : "";
  return `<div class="callnote">${esc(m.effect)}</div>` + facts + lessons(m.sharedLessonsUsed, "shared lesson") + lessons(m.sharedLessonsLearnedFromThisCall, "new shared lesson from this call")
    + arow("Recalled from Meko before the call", `${m.recalledBeforeCall.length} facts`)
    + (m.sharedLessonsUsed.length ? arow("Shared lessons from other renters' calls", String(m.sharedLessonsUsed.length)) : "")
    + (m.ignoredWithoutQuote ? arow("Ignored: no landlord quote", String(m.ignoredWithoutQuote)) : "")
    + arow("Saved to Meko after the call", `${m.saved.facts} facts`)
    + arow("Decision trace", `turn ${m.saved.turnId.slice(0, 8)}`)
    + arow("Report", `sha256 ${m.saved.reportSha256.slice(0, 8)}`);
}

// Every remembered call in order, with the reason for its question order: the audit trail of this renter.
function fcMemory() {
  const ids = [...page.calls.keys()];
  $("fclog-title").textContent = "Memory";
  $("fclog-body").innerHTML = ids.length
    ? label(page.renterId ? `Kept in Meko · renter ${page.renterId.slice(0, 8)}` : "Nothing is kept in Meko yet")
      + ids.map(id => { const c = page.calls.get(id)!; return label(`${c.r.address} · ${c.when}`) + memoryHtml(id); }).join("")
    : `<div class="callnote">No calls yet. After a call, what the landlord said is kept in Meko, and the next call starts from it.</div>`;
  $("fclog").classList.add("open");
}

// What the AI may tell a landlord about the renter, in the product's profile-form parts.
// Documents and yes/no facts only: there is deliberately no field for visa, nationality or family.
const PROOFS: Array<[RenterProfile["incomeProofs"][number], string]> = [
  ["offer_letter", "Offer letter"], ["admission_letter", "Admission letter"],
  ["overseas_bank_statement", "Bank statements from abroad"], ["us_pay_stubs", "U.S. pay stubs"],
];
const seg = (id: string, label: string, on: boolean) =>
  `<div class="qf"><div class="plab2">${label}</div><div class="qseg" id="${id}"><span class="qsg${on ? " on" : ""}" data-v="true">Yes</span><span class="qsg${on ? "" : " on"}" data-v="false">No</span></div></div>`;

function openProf() {
  const renter = page.renter;
  $("fcprof-body").innerHTML =
    `<div class="pgrp"><div class="qgrid"><div class="qf qf-date"><div class="plab2">Move-in</div><input id="pf-movein" type="date" value="${page.moveInDate}"></div></div></div>`
    + `<div class="pgrp"><div class="plab">Qualifications</div><div class="qgrid qpack">${seg("q-credit", "U.S. credit", renter.hasUsCredit)}${seg("q-cos", "Co-signer", renter.hasGuarantor)}</div></div>`
    + `<div class="pgrp"><div class="plab">Documents you can show</div><div class="pchips">${PROOFS.map(([k, t]) => `<span class="ptag${renter.incomeProofs.includes(k) ? " on" : ""}" data-t="${k}">${t}</span>`).join("")}</div></div>`;
  $("fcprof-err").hidden = true;
  $("fcprof").classList.add("open");
}
$("fcprof-body").addEventListener("click", e => {
  const t = e.target as HTMLElement;
  if (t.classList.contains("ptag")) t.classList.toggle("on");
  if (t.classList.contains("qsg")) for (const x of t.parentElement!.children) x.classList.toggle("on", x === t);
});
$("fcprof-save").onclick = () => {
  const yes = (id: string) => $(id).querySelector<HTMLElement>(".qsg.on")!.dataset.v === "true";
  const saved = page.updateProfile({
    moveInDate: ($("pf-movein") as HTMLInputElement).value, hasUsCredit: yes("q-credit"), hasCoSigner: yes("q-cos"),
    documents: [...$("fcprof-body").querySelectorAll<HTMLElement>(".ptag.on")].map(x => x.dataset.t as RenterProfile["incomeProofs"][number]),
  });
  if (!saved.ok) { $("fcprof-err").textContent = saved.reason; $("fcprof-err").hidden = false; return; }
  $("fcprof").classList.remove("open");
};
$("acct-chip").onclick = openProf;
$("acct-chip").onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openProf(); } };
$("fcprof-x").onclick = () => $("fcprof").classList.remove("open");

function fcMore(b: HTMLElement) {
  for (const x of b.closest(".mvrb")!.querySelectorAll<HTMLElement>(".mvrule[hidden]")) x.hidden = false;
  b.remove();
  return false;
}

Object.assign(window, { fcCall, fcLog, fcMore });
$("memory-chip").onclick = fcMemory;
const letter = (i: number) => String.fromCharCode(65 + i);
$("rail-list").insertAdjacentHTML("beforeend", LISTINGS.map((l, i) => listingCardHtml(l, letter(i))).join(""));
// A returning renter: read their calls back from Meko, so a reload loses nothing.
const known = page.remember && localStorage.getItem(RENTER_KEY);
if (known && /^[0-9a-f]{32}$/.test(known)) fetch(`/api/calls?renter=${known}`).then(r => r.json()).then(a => {
  if (a?.ok && !page.renterId) { page.renterId = known; page.restore(a.calls); }
}).catch(() => {});
$("fclog-x").onclick = () => $("fclog").classList.remove("open");
document.addEventListener("keydown", e => { if (e.key === "Escape") for (const id of ["fclog", "fcprof"]) $(id).classList.remove("open"); });

// Same map setup as the product: Leaflet with the OpenFreeMap "liberty" style, and its lettered
// pins, so a point on the map and a card in the list share a letter. Waits for the map libraries;
// the list above does not.
window.addEventListener("DOMContentLoaded", () => {
  const map = L.map("map", { zoomControl: false, maxZoom: 19, minZoom: 9 });
  // Keep the pins in the part of the map the results do not cover (right rail, or the phone's bottom drawer).
  // The assistant panel, where the page has one, covers the left side on wide screens.
  const rail = $("rail").getBoundingClientRect(), phone = rail.left < 40, panel = document.getElementById("assistant")?.getBoundingClientRect().right ?? 0;
  map.fitBounds(LISTINGS.map(l => [l.lat, l.lng]), {
    paddingTopLeft: [panel + 40, 80], paddingBottomRight: phone ? [40, innerHeight - rail.top + 24] : [innerWidth - rail.left + 40, 40], maxZoom: 13,
  });
  L.maplibreGL({ style: mapStyle, attribution: "© OpenFreeMap © OpenMapTiles © OpenStreetMap" }).addTo(map);
  LISTINGS.forEach((l, i) =>
    L.marker([l.lat, l.lng], { icon: L.divIcon({ className: "", html: `<div class="lpin">${letter(i)}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] }) })
      .on("click", (e: any) => {
        document.querySelectorAll(".lpin.on").forEach(x => x.classList.remove("on"));
        e.target.getElement().querySelector(".lpin").classList.add("on");
        document.querySelector(`.rc[data-u="${l.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      })
      .addTo(map));
});
