// HTTP + websocket entry point for Twilio. Start with: bun src/server.ts
// Needs TWILIO_AUTH_TOKEN and PUBLIC_HOST (the public hostname Twilio reaches, no scheme).
import { scriptedBrain } from "./brains";
import { RelaySession, twiml, validSignature, type FromTwilio } from "./relay";
import type { RenterProfile } from "./types";

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} is not set`); return v; };
const AUTH = need("TWILIO_AUTH_TOKEN");
const HOST = need("PUBLIC_HOST");

// Until intake exists there is one demo renter and one demo listing.
const renter: RenterProfile = { monthlyBudget: 2800, moveIn: "February 1", hasUsCredit: false, incomeProofs: ["offer_letter", "overseas_bank_statement"], hasGuarantor: false };
const ADDRESS = "412 Fern Street";

const server = Bun.serve<{ session: RelaySession }, never>({
  port: Number(process.env.PORT ?? 8787),
  async fetch(req, srv) {
    const url = new URL(req.url);
    const sig = req.headers.get("x-twilio-signature") ?? "";
    if (url.pathname === "/health") return new Response("ok");
    if (url.pathname === "/twiml" && req.method === "POST") {
      const form = Object.fromEntries([...(await req.formData())].map(([k, v]) => [k, String(v)]));
      if (!validSignature(AUTH, `https://${HOST}/twiml`, form, sig)) return new Response("bad signature", { status: 403 });
      return new Response(twiml(`wss://${HOST}/relay`), { headers: { "content-type": "text/xml" } });
    }
    if (url.pathname === "/relay") {
      if (!validSignature(AUTH, `wss://${HOST}/relay`, {}, sig)) return new Response("bad signature", { status: 403 });
      const session = new RelaySession(ADDRESS, scriptedBrain(renter));
      return srv.upgrade(req, { data: { session } }) ? undefined : new Response("expected websocket", { status: 400 });
    }
    return new Response("not found", { status: 404 });
  },
  websocket: {
    async message(ws, raw) {
      const out = await ws.data.session.handle(JSON.parse(String(raw)) as FromTwilio);
      for (const m of out) ws.send(JSON.stringify(m));
    },
    close(ws) {
      const s = ws.data.session;
      console.log(JSON.stringify({ event: "call-ended", turns: s.transcript.length, blocked: s.blocked }));
    },
  },
});
console.log(`first-call listening on :${server.port}`);
