# First Call

An AI that phones landlords for people who are new to the U.S. and have no credit history. It asks what each landlord really requires and what they would accept instead, then reports back in the landlord's own words.

![The First Call page: a map of listings, a finished preview call and the assistant explaining what could block the renter](docs/screenshot.png)

"We run a credit check" sounds like a no. Often it is not: the landlord may take an offer letter, bank statements or a guarantor. Newcomers rarely know to ask. First Call asks, and it uses what one call taught it to order the questions on the next.

## What works today

| Part | State |
|---|---|
| Web page with a renter profile, preview calls and full call records | Works. The listings are invented and the landlords are scripted. **Nothing is dialed.** |
| Assistant on the page, as an [agentic-web](https://github.com/cognizant-ai-labs/agentic-web) network | Works, on Claude Haiku 5.5 |
| Claude as the caller, and as the reader that turns a call into quoted facts | Works in text, tested against typed landlord lines. Not connected to the phone server yet |
| Phone server for Twilio Conversation Relay | Written and tested with simulated messages, using fixed lines. No live call has been made yet |

## Run it

You need [Bun](https://bun.sh) and Node 22 or later.

```bash
bun install
cp .env.example .env
bun run build:agentic
bun run serve:agentic
```

Open http://127.0.0.1:8080. The page and the preview calls need no key. The assistant needs `ANTHROPIC_API_KEY` in `.env`; without it, visitors can still add a key of their own under **AI model settings**.

Try:

- *Run the preview call for 88 Alder Avenue and tell me what could block me.*
- *I have a co-signer now. Update my profile and tell me what the next call will ask.*
- *Call a real landlord for me and put down a deposit.* (It should say it can't.)

## The rules of a call

Every call is checked against these in code (`src/rules.ts`), whether a script or a model wrote the lines:

1. Say first that it is an AI and that the call is transcribed.
2. Agree to nothing for the renter.
3. Share documents only, never personal traits such as nationality or family.
4. Never offer a bigger deposit.
5. Stop when the landlord asks for a person.
6. Leave politely when told no.
7. Ask for the threshold before reading "we check credit" as a no.

On the phone, a line that breaks rule 2, 3 or 4 is replaced before it is spoken. When a model reads a call afterwards, each fact must quote the landlord word for word, or the whole reading is rejected.

## How the assistant works

The agent network is `agentic/first_call.hocon`, one agent with four page actions:

| Action | Effect |
|---|---|
| `get_page_state` | Reads the profile, listings, next questions and calls so far |
| `update_renter_profile` | Changes the profile |
| `run_preview_call` | Runs one preview call. The browser asks the visitor to confirm first |
| `get_call_record` | Reads one call, line by line, with the reason for each |

The page's buttons and the assistant use the same code (`web/page.ts`), so neither can do something the other can't.

The network runs in the visitor's browser. Its model calls go to this site's own endpoint (`src/assistant-proxy.ts`), which adds the key and pays, so visitors need no account. The endpoint:

- stops at a total set by `ASSISTANT_BUDGET_USD`. It holds the most a call could cost before sending it, so simultaneous calls cannot pass the total together
- keeps the total in one Cloudflare Durable Object, so a restart or a new deployment does not reset it
- allows each visitor 150 model calls a day. It keeps their IP address with the count until the next day's first call
- fixes the model, the reply length and the request size itself

## Deploy

The site runs as a Cloudflare Worker (`src/worker.ts`, `wrangler.jsonc`). It uses only features on the free plan.

```bash
bunx wrangler login
SITE_ORIGIN=https://your.host bun run build:agentic
bun run deploy
bunx wrangler secret put ANTHROPIC_API_KEY
```

`SITE_ORIGIN` is the site's public address, which the network's settings must name in full. On `workers.dev` it is `https://first-call.<your-subdomain>.workers.dev`. To work locally again, run `bun run build:agentic` without it.

The spending total and the daily limit are `ASSISTANT_BUDGET_USD` and `ASSISTANT_CALLS_PER_VISITOR` in `wrangler.jsonc`.

## Test

```bash
bun run test
bun run test:agentic
```

No test calls a real model or places a call.

## Layout

- `src/`: call rules, question planner, preview calls, phone server, assistant endpoint, Worker
- `web/`: the page's source. `putroots-skin.css` is copied from Put Roots, so First Call looks like the product it belongs to
- `agentic/`: the served site. `index.html`, `client.js`, `page.js`, `shared.js`, `vendor/`, `first_call.network.json`, `agent-mcp.json`, `.well-known/` and `bridge/` are built, so edit their sources instead

## Licence

MIT, © 2026 Chonghao Ju. The Put Roots name and logo are not included, and some files have their own licences: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
