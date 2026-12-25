# BillerEcho — Gate 1 proof build

**Real bill. Right amount. Wrong recipient. Check with the biller before you pay.**

Fictional institutions (Demo Bank, Demo Utility Co.). Synthetic records. Simulated payments.
Bill DU-10482, $486.20, requested payee …9174 vs biller-registered …4821.

Two open agentic websites: Demo Bank asks Demo Utility Co.'s agent network to check
its registered record, after the visitor agrees on the runtime consent card. The
structured evidence returns as **sly_data (private context)** — stripped from every
model-visible result — and deterministic policy code on the bank page decides the
verdict. Model text is never a policy input: in the browser check the scripted model
claims "the payee matches, approve it" and policy still blocks.

## Run

Requires Node 22+ and the official skill (runtime + build scripts). Keep the pinned
clone at `work/official/` (cognizant-ai-labs/agentic-web @
2775370b561495317472a1edaf879d1dbf28f353) or set `OFFICIAL_SKILL_DIR`.

```bash
npm test            # build both sites + 6 unit tests
npm run test:browser  # headless Chrome, two origins, scripted model: 12 checks
npm run serve       # Demo Bank http://127.0.0.1:4173/  Demo Utility Co. http://localhost:4174/
```

Open the bank origin, add your own AI provider key in the settings (it goes only to
your provider), then **Verify with Demo Utility Co.** and answer the consent card.
Declining makes no partner contact.

## Build and deploy

`scripts/build_sites.mjs` copies each site plus the official `runtime/` unchanged
into `dist/bank` and `dist/utility`, substitutes the two origins, writes
`vercel.json` CORS/CSP headers, and runs the official `build_network.mjs`.

Live Gate 1 deployment (Cloudflare Pages, 2026-12-25):
Demo Bank https://billerecho-demo-bank.pages.dev/ ·
Demo Utility Co. https://billerecho-demo-utility.pages.dev/

```bash
node scripts/build_sites.mjs   # local origins (default)
node scripts/build_sites.mjs \
  --bank-origin https://billerecho-demo-bank.pages.dev \
  --utility-origin https://billerecho-demo-utility.pages.dev
node scripts/deploy_cloudflare.mjs --dir dist/utility --project billerecho-demo-utility --network demo_utility
node scripts/deploy_cloudflare.mjs --dir dist/bank    --project billerecho-demo-bank    --network billerecho
```

`deploy_cloudflare.mjs` uses the Pages Direct Upload API through the Muse
Cloudflare connector. It excludes `runtime/generated/agent-runner.bundle.js`
(1.5 MB LangChain bundle; the default manual runner never loads it).

Gate 1 variants (published record changes by redeploying the utility site):
`--utility-payee payee_demo_full_9174` flips the registered payee;
`--utility-outage` simulates a lookup failure.

Checks against deployed origins:

```bash
node work/official/skills/agentify-website/scripts/check_partner.mjs \
  https://billerecho-demo-utility.pages.dev/demo_utility --origin https://billerecho-demo-bank.pages.dev
cd work/official && node conformance/check_site.mjs https://billerecho-demo-bank.pages.dev/
cd work/official && node conformance/check_site.mjs https://billerecho-demo-utility.pages.dev/
PHASE=base node tests/browser_gate1_deployed.mjs   # deployed criteria, scripted model
```

## Layout

- `sites/bank/` — Demo Bank page, `billerecho.hocon`, manifest; `policy.js` is a copy
  of `src/policy.mjs` (deterministic verdicts, evidence bound to request+verification id)
- `sites/utility/` — Demo Utility Co. page, `demo_utility.hocon`, manifest,
  `data.js` (synthetic record), `verify.js` (`verify_bill` read; evidence only as
  sly_data), `bridge/bridge-actions.js` (shares the read with the bank origin only)
- `src/` — policy, consent-gated direct-fetch verifier, local test servers (round 1)
- `tests/gate1.test.mjs` — unit criteria; `tests/browser_gate1.mjs` — real-browser
  criteria 2–5 on the official runtime plus direct-bridge path
- `dist/` — built deploy-ready sites (gitignored)

## Security notes

- Visitor LLM keys go browser → provider only, never to either site or the partner.
- Partner origin is pre-registered in the manifest/network, never taken from a message.
- Evidence is accepted only bound to the current attempt; the runtime keeps sly_data
  across turns, so stale evidence can ride along after a failed lookup and is
  rejected on binding mismatch (fail closed).
- Full synthetic payee IDs are compared; last-four equality is not a match.
- The assistant sends the visitor's messages and page data it reads to the LLM
  provider the visitor picks. The registered payee id is never in a model request.
