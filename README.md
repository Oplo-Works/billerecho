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
npm test              # build both sites + sync policy + Gate 1 & 2 unit tests
npm run test:browser  # headless Chrome, two origins: Gate 1 + Gate 2 + Gate 3 (Zero-Key)
npm run serve         # Demo Bank http://127.0.0.1:4173/  Demo Utility Co. http://localhost:4174/
```

Open the bank origin, add your own AI provider key in the settings (it goes only to
your provider), then **Verify with Demo Utility Co.** and answer the consent card.
Declining makes no partner contact.

## Build and deploy

`scripts/build_sites.mjs` syncs `src/policy.mjs` → `sites/bank/policy.js`
(when changed), copies each site plus the official `runtime/` unchanged into
`dist/bank` and `dist/utility`, substitutes the two origins, writes `vercel.json`
CORS/CSP headers, and runs the official `build_network.mjs`.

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

## Gate 3 judge experience & manual tests

- **First screen & 60-second flow:** Opens with the B2A comparison split, exact hero copy,
  `Try the 60-second demo` / `Use my own AI model` buttons, read-only family review card,
  6-step progress rail, enriched consent disclosure (destination origin + 0-PII link token,
  bill reference, amount, SHA-256 requested payee hash), collapsible `Why was this blocked?`
  evidence panel, side-by-side receipt (blocked original vs completed rebuilt tx), and
  `Reset demo`.
- **Zero-Key Deterministic Mode:** Works immediately with no API key by executing real
  cross-origin `verify_bill` calls, consent gating, and private `sly_data` transport while
  clearly displaying that no AI model is active. Whenever a visitor enters a BYOK key, the
  original runtime LLM client runs untouched.
- **Manual Test 1 (Official payee change) mechanism:** Because third-party storage
  partitioning isolates Demo Utility Co.'s top-level `localStorage` from the hidden bridge
  iframe loaded inside Demo Bank, the single `demo_utility_co` site publishes a small table
  of synthetic bills (`DU-10482` default `…4821` mismatch, `DU-10483` `…9174` match,
  `DU-10484` amount mismatch, `DU-10485` customer mismatch, `DU-10486` already `PAID`).
  No second biller or redeploy is needed to flip verdicts live across origins.
- **Manual Test 2 (External lookup failure):** Passes `simulate_outage: true` inside
  private `verification_binding` `sly_data` while preserving prior runtime `sly_data`,
  proving stale `MATCH` evidence is rejected and offering a non-dead-end retry button.
- **Manual Test 3 (Duplicate bill resubmission):** Tests `OBLIGATION_LOCKED` after local
  payment completion, or queries `DU-10486` (`PAID`) cross-origin when still `OUTSTANDING`.

## Layout

- `sites/bank/` — Demo Bank page, `billerecho.hocon`, manifest, Gate 3 judge UI, Zero-Key
  mode, and Gate 2 ledger; `policy.js` is synced automatically from `src/policy.mjs`
  during `build_sites.mjs`
- `sites/utility/` — Demo Utility Co. page, `demo_utility.hocon`, manifest,
  `data.js` (single-biller synthetic bill registry), `verify.js` (`verify_bill` read;
  evidence only as sly_data), `bridge/bridge-actions.js` (shares the read with bank only)
- `src/` — canonical policy + `PaymentLedger`, consent-gated direct-fetch verifier,
  local test servers
- `tests/gate1.test.mjs` — Gate 1 unit criteria (6); `tests/gate2.test.mjs` — Gate 2
  state-machine and 15 policy-rule unit tests (9)
- `tests/browser_gate1.mjs` (12), `tests/browser_gate2.mjs` (10),
  `tests/browser_gate3.mjs` (13), `tests/browser_gate4.mjs` (§9 11-row matrix + BYOK
  missing-tool fail-closed + Zero-Key fallback + post-consent timeout) — real-browser
  proofs across two local origins
- `tests/byok_gemini_gate4.mjs` (`npm run test:byok`) — live Gemini BYOK reliability
  and key-isolation suite (skips cleanly if `CONFORMANCE_GEMINI_API_KEY` is unset)
- `dist/` — built deploy-ready sites (gitignored)

## Gate 4 `agent-runner.bundle.js` decision

Excluded from deployment (`scripts/deploy_cloudflare.mjs`):
1. `runtime/index.js` never loads the bundle when `manifest.deployment.mode === "static"`.
2. Head-to-head real Gemini (`models/gemini-3.8-flash`) testing completed normally on
   the default `runAgentManual` loop (14.7s), whereas `enableLangChain()` stalled 30s+
   without reaching the consent card.
3. Official conformance passes without the bundle.
4. Size overhead is `1,574,315` bytes raw (`370,297` bytes gzip-9) per site and exceeds
   the 128 KB single-argument limit on the Cloudflare deploy CLI.

## Security notes & known limitations

- Visitor LLM keys go browser → provider only, never to either site or the partner.
- Partner origin is pre-registered in the manifest/network, never taken from a message.
- Evidence is accepted only bound to the current attempt; the runtime keeps sly_data
  across turns, so stale evidence can ride along after a failed lookup and is
  rejected on binding mismatch (fail closed).
- Full synthetic payee IDs are compared; last-four equality is not a match. Only masked
  suffixes (`…9174`, `…4821`) are displayed in the UI.
- The assistant sends the visitor's messages and page data it reads to the LLM
  provider the visitor picks. The registered payee id is never in a model request.
- **Limitation (signed tokens):** Real biller integration requires signed bill tokens
  or cryptographic payee-registration fingerprints (실제 청구기관 연동 시 서명된 청구
  토큰이나 수취인 등록 지문이 필요하다).
- **Limitation (cross-device concurrency):** Browser-only state cannot prevent
  concurrent duplicate payments across multiple devices (브라우저 상태만으로 여러
  기기의 동시 지급을 막을 수 없다).
