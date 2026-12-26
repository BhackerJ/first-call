// Builds the page twice from one template:
//   dist/     the preview page, client inlined, opens straight from disk
//   agentic/  the same page plus the assistant panel; needs an HTTP server (ES modules)
// Both get vendor/, the same map library versions the product uses, served from here so the map
// does not wait on a third-party CDN.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { LISTINGS } from "./listings";

const built = await Bun.build({ entrypoints: ["web/client.ts"], target: "browser", minify: true });
if (!built.success) throw new AggregateError(built.logs, "client bundle failed");
const esm = await Bun.build({ entrypoints: ["web/client.ts", "web/page-module.ts"], target: "browser", minify: true, splitting: true, naming: { entry: "[name].[ext]", chunk: "shared.[ext]" } });
if (!esm.success) throw new AggregateError(esm.logs, "module bundle failed");
const js = (await built.outputs[0].text()).replaceAll("</script", "<\\/script");
const skin = readFileSync("web/putroots-skin.css", "utf8");
// The Memory chip sits beside the product's Profile chip and takes that chip's own values.
const memoryChip = "#memory-chip{display:inline-flex;align-items:center;height:30px;padding:0 10px;border-radius:999px;background:transparent;border:1px solid transparent;font:inherit;font-size:13.5px;font-weight:600;color:var(--ink);cursor:pointer;box-shadow:none}#memory-chip:hover{background:var(--accent-soft)}";
const wordmark = "data:image/svg+xml;base64," + readFileSync("web/putroots-logo.svg").toString("base64");
const X = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" style="width:18px;height:18px;stroke-width:1.5;opacity:1"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

const EXAMPLES: Array<[string, string]> = [
  ["No credit", "I have no U.S. credit. Which of these landlords could still work for me?"],
  ["Call 88 Alder", "Run the preview call for 88 Alder Avenue and tell me what could block me."],
  ["Co-signer", "I have a co-signer now. Update my profile and tell me what the next call will ask."],
];
const assistant = `<section id="assistant" class="asst tall float" aria-label="AI agent">
  <div class="ahead"><img class="wm" src="${wordmark}" alt="PutRoots"><span>AI agent</span><span class="dot"></span><span class="x" id="assistant-x" role="button" title="Close">${X}</span></div>
  <div id="agent-app">
    <div data-ns-slot="header"></div>
    <div data-ns-slot="chat"></div>
    <div data-ns-slot="agents"></div>
    <div class="onb">${EXAMPLES.map(([t, q]) => `<button type="button" class="ex" data-q="${q}">${t}</button>`).join("")}</div>
    <details><summary>AI model settings</summary><div data-ns-slot="settings"></div></details>
  </div>
  <div class="onb-rcpt"><span id="assistant-status" role="status">Connecting the assistant. If this stays, it could not load; the page still works.</span> Messages and this page's data go to an AI provider. This site pays, up to a limit; you can use your own key instead.</div>
</section>`;

const pageHtml = (agentic: boolean) => `<!doctype html><html lang="en" data-lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>First Call</title><link rel="icon" href="data:,">
<link rel="stylesheet" href="vendor/leaflet.css"/>
<link rel="stylesheet" href="vendor/maplibre-gl.css"/>
<link rel="preload" as="fetch" crossorigin href="https://tiles.openfreemap.org/planet"><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@500;600;700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" media="print" onload="this.media='all'">
<style>${skin}${memoryChip}</style>${agentic ? '<link rel="stylesheet" href="assistant.css">' : ""}</head><body class="v-map">
<div id="map"></div>
<div class="topl"><a class="wm" href="https://www.putroots.com/" aria-label="PutRoots"><img src="${wordmark}" alt="PutRoots"></a><div class="topr"><div class="qacct"><span class="chip" id="acct-chip" role="button" tabindex="0">Profile</span><button type="button" class="chip" id="memory-chip">Memory</button>${agentic ? '<button type="button" class="chip" id="assistant-open">AI agent</button><button type="button" class="chip" data-agentcosign-open hidden>Agent record<span data-agentcosign-count></span></button>' : ""}</div></div></div>
<div class="rail" id="rail">
  <div class="rail-h saved-focus" style="padding:0;border:0"></div>
  <div class="rail-list" id="rail-list" style="padding-top:0"><div class="mvresth sv-h" style="padding:10px 4px"><b>${LISTINGS.length} listings to call</b><span class="mvrestn">· preview, nothing is dialed</span></div><div id="fc-results"></div></div>
</div>
<div class="cmp ovf ovf-fix" id="fclog"><h3 class="ovf-h"><span id="fclog-title"></span><span class="x" id="fclog-x" title="Close">${X}</span></h3><div class="ovf-s" id="fclog-body"></div></div>
<div class="cmp ovf ovf-fix" id="fcprof"><h3 class="ovf-h"><span>Profile</span><span class="x" id="fcprof-x" title="Close">${X}</span></h3><div class="ovf-s" id="fcprof-body"></div><div class="ovf-f psave"><div class="perr" id="fcprof-err" hidden></div><button id="fcprof-save">Confirm</button></div></div>
${agentic ? assistant : ""}
${agentic ? "" : `<script>${js}</script>`}
<script defer src="vendor/leaflet.js"></script>
<script defer src="vendor/maplibre-gl.js"></script>
<script defer src="vendor/leaflet-maplibre-gl.js"></script>
${agentic ? '<script type="module" src="client.js"></script>\n<script type="module" src="site.js"></script>\n<script type="module" src="https://agentcosign-buyer.first-call.workers.dev/agentcosign/embed.js"></script>' : ""}
</body></html>`;
for (const [dir, agentic] of [["dist", false], ["agentic", true]] as const) {
  mkdirSync(dir + "/vendor", { recursive: true });
  for (const f of ["leaflet/dist/leaflet.css", "leaflet/dist/leaflet.js", "maplibre-gl/dist/maplibre-gl.css", "maplibre-gl/dist/maplibre-gl.js", "@maplibre/maplibre-gl-leaflet/leaflet-maplibre-gl.js"])
    copyFileSync("node_modules/" + f, `${dir}/vendor/` + f.split("/").pop());
  writeFileSync(dir + "/index.html", pageHtml(agentic));
}
for (const o of esm.outputs) writeFileSync("agentic/" + o.path.split("/").pop()!.replace("page-module", "page"), await o.text());
// The manifest must name this site's own model endpoint in full: SITE_ORIGIN=https://... when deploying.
const origin = (process.env.SITE_ORIGIN || "http://127.0.0.1:8080").replace(/\/$/, "");
const manifest = readFileSync("agentic/agent-manifest.json", "utf8");
writeFileSync("agentic/agent-manifest.json", manifest.replace(/"base_url": "[^"]*"/, `"base_url": "${origin}/v1"`));
console.log("built dist/ and agentic/:", esm.outputs.map(o => o.path).join(" "));
