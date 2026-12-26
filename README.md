# BillerEcho

**Real bill. Right amount. Wrong recipient. Check with the biller before you pay.**

> Fictional institutions (**Demo Bank**, **Demo Utility Co.**). Synthetic records. Simulated payments. Live cross-site verification. MIT License.

---

## Live Deployments (Cloudflare Pages)

- **Demo Bank (Submission URL):** https://billerecho-demo-bank.pages.dev/
- **Demo Utility Co. (Partner Biller Origin):** https://billerecho-demo-utility.pages.dev/
- **Public Repository:** https://github.com/Oplo-Works/billerecho

---

## What BillerEcho Does

Unlike sender-authenticity checks or advisory-only payment holds, BillerEcho cross-checks the payment recipient directly with the biller's own agent website right before money moves, enforces a deterministic code block that neither LLM hallucinations nor family review opinions can override, and recovers safely by rebuilding a separate transaction for fresh account-owner approval across isolated bank, biller, and family roles.

> *"BillerEcho is the trust half of the B2A era: while businesses structure their data to sell to agents, someone has to make it possible for agents to verify that the data is authentic."*

Built on the **Open Agentic Web (MVP Profile 0.3)**, pinned to `cognizant-ai-labs/agentic-web` @ `2775370b561495317472a1edaf879d1dbf28f353`.

---

## Screenshots (Live Deployed Site)

| First Screen & B2A Opening | Consent Card (0-PII Disclosure) |
|---|---|
| ![BillerEcho first screen](assets/screenshots/01-first-screen.png) | ![Cross-site consent card](assets/screenshots/02-consent-card.png) |

| Blocked Original & Evidence Panel | Side-by-Side Receipt |
|---|---|
| ![Blocked original transaction](assets/screenshots/03-blocked-original.png) | ![Side-by-side receipt](assets/screenshots/04-side-by-side-receipt.png) |

---

## Zero-Key Deterministic Mode vs BYOK Live Agent Mode

- **Zero-Key Deterministic Mode (no API key needed):** Click **Try the 60-second demo** on Demo Bank and run the full live cross-origin flow immediately. Real cross-origin `verify_bill` calls, consent gating, private `sly_data` delivery, and deterministic policy verdicts execute without an LLM API key. A banner explicitly indicates that no AI model is active.
- **BYOK Live Agent Mode:** Click **Use my own AI model** and paste a key (Google AI Studio / Gemini, OpenAI, OpenRouter, Groq, Anthropic, or Otari). The real model interprets the request and calls the tools; deterministic policy code still makes every payment decision.
  - Live Gemini (`models/gemini-3.8-flash`) verification (`npm run test:byok`): **5/5** live trials (local + live HTTPS Cloudflare Pages) matched expected policy verdicts, and adversarial override prompts could not reopen a blocked transaction.
  - **Fail-closed safety net:** If a BYOK model skips tool calls or stalls after consent, the page stays `UNVERIFIED_HELD` via a per-turn post-consent watchdog timeout and provides a 1-click **Verify via Zero-Key Deterministic Mode** fallback.

---

## Key Non-Forwarding & Private Context (`sly_data`) Proof

- **Visitor LLM keys go browser → chosen provider only.** Never sent to Demo Bank, Demo Utility Co., or any third-party relay.
  - Verified by official `conformance/check_site.mjs` **`P6 page.key`: PASS** on both live origins.
  - Verified by CDP `Network.requestWillBeSent` + local server request logs during `tests/byok_gemini_gate4.mjs`: auth headers/keys were observed solely on `["generativelanguage.googleapis.com"]` (`0` leaks to Demo Bank or Demo Utility Co.).
- **Structured evidence never enters LLM prompts:** Demo Utility Co.'s `verify_bill` returns `{ ok, checked, bill_ref, note }` to the model and delivers `bill_evidence` strictly via private `sly_data`. Full synthetic payee IDs (`payee_demo_full_*`) and `verification_id` bindings are compared in code; only masked suffixes (`…9174`, `…4821`) are displayed in the UI.
- **Stale `sly_data` defense:** Because the runtime retains `sly_data` across turns, a lookup failure after a prior `MATCH` is rejected by `{ request_id, verification_id }` binding mismatch (fail closed).

---

## Quickstart & Reproduce Locally

Requires **Node 22+**, **Git**, and **Chrome/Chromium** (for browser tests). The official runtime and conformance scripts come from the pinned clone at `work/official/` (or set `OFFICIAL_SKILL_DIR`).

```bash
# 1. Clone BillerEcho and the pinned official Open Agentic Web repo
git clone https://github.com/Oplo-Works/billerecho.git
cd billerecho
git clone https://github.com/cognizant-ai-labs/agentic-web.git work/official
git -C work/official checkout --detach 2775370b561495317472a1edaf879d1dbf28f353

# 2. Build both sites (syncs src/policy.mjs -> sites/bank/policy.js) + run unit tests (15/15)
npm test

# 3. Run real headless-Chrome browser suites across two local origins
#    Gate 1 (12/12) + Gate 2 (10/10) + Gate 3 Zero-Key (13/13) + Gate 4 §9 matrix (14/14)
npm run test:browser

# 4. Run locally for interactive exploration
#    Demo Bank: http://127.0.0.1:4173/   Demo Utility Co.: http://localhost:4174/
npm run serve

# 5. Optional: run live Gemini BYOK reliability suite (skips cleanly if key is unset)
#    PowerShell: $env:CONFORMANCE_GEMINI_API_KEY = "..."; npm run test:byok
#    Bash:       CONFORMANCE_GEMINI_API_KEY="..." npm run test:byok
```

### Build & Deploy (Cloudflare Pages)

```bash
node scripts/build_sites.mjs \
  --bank-origin https://billerecho-demo-bank.pages.dev \
  --utility-origin https://billerecho-demo-utility.pages.dev

# Standard external deployment with Wrangler (exclude the unused 1.5 MB LangChain bundle):
rm -f dist/utility/runtime/generated/agent-runner.bundle.js dist/bank/runtime/generated/agent-runner.bundle.js
npx wrangler pages deploy dist/utility --project-name billerecho-demo-utility
npx wrangler pages deploy dist/bank    --project-name billerecho-demo-bank
```

*(Internal deployment via the Muse Cloudflare connector uses `scripts/deploy_cloudflare.mjs`, which applies the same exclusion and `_headers` CORS/CSP rules.)*

### Official Conformance Checks

```bash
node work/official/skills/agentify-website/scripts/check_partner.mjs \
  https://billerecho-demo-utility.pages.dev/demo_utility \
  --origin https://billerecho-demo-bank.pages.dev

cd work/official
node conformance/check_site.mjs https://billerecho-demo-bank.pages.dev/
node conformance/check_site.mjs https://billerecho-demo-utility.pages.dev/
```

*(Without `CONFORMANCE_OTARI_API_KEY`, both URLs return **PASS** with 26 PASS / 2 INFO — `P2 page.model` is skipped as `INFO`. Real model tool-call acceptance was verified separately with Gemini BYOK via `npm run test:byok`.)*

---

## Single-Biller Manual Judge Tests

Third-party storage partitioning isolates Demo Utility Co.'s top-level `localStorage` from the hidden bridge iframe inside Demo Bank. To let judges flip official records live without a second biller or redeploy, the single `demo_utility_co` site publishes a synthetic bill table:

- `DU-10482` — Default 60s demo (official `…4821` vs requested `…9174` → `PAYEE_MISMATCH_BLOCKED`)
- `DU-10483` — **Test 1:** Official payee change (official `…9174` → `MATCH_OWNER_APPROVAL`, no rebuild)
- `DU-10484` — Amount mismatch (`$412.00` vs `$486.20` → `AMOUNT_MISMATCH_BLOCKED_NO_RECOVERY`)
- `DU-10485` — Customer binding mismatch (`CUSTOMER_MISMATCH_BLOCKED_NO_RECOVERY`)
- `DU-10486` — **Test 3:** Already `PAID` bill (`ALREADY_PAID_BLOCKED_NO_RECOVERY`; or local `OBLIGATION_LOCKED` after paying)
- **Test 2 (Outage):** Sends `simulate_outage: true` inside private `verification_binding` while keeping prior `sly_data` to prove stale evidence rejection (`UNVERIFIED_HELD` + retry button).

---

## Architecture & `agent-runner.bundle.js` Decision

```text
src/policy.mjs         Canonical deterministic policy + PaymentLedger (15 rules; synced at build time)
sites/bank/            Demo Bank UI, billerecho.hocon, manifest, Zero-Key & BYOK safety hooks
sites/utility/         Demo Utility Co. synthetic registry, verify.js (sly_data), origin-restricted bridge
schema/                verify_bill JSON Schema (Draft 2020-12) + 2 valid / 2 failure examples
submission/            Submission draft (B2A framing) & 113-second video script + shot list + SRT
assets/screenshots/    Live deployed retina screenshots
tests/                 Unit (gate1, gate2), browser (gate1–4), deployed check, live Gemini BYOK
scripts/               build_sites.mjs (official runtime copied unchanged), serve.mjs, deploy_cloudflare.mjs
```

**Why `runtime/generated/agent-runner.bundle.js` is excluded:**
1. `runtime/index.js` never loads it when `manifest.deployment.mode === "static"`.
2. Head-to-head real Gemini (`models/gemini-3.8-flash`) testing succeeded on the default `runAgentManual` loop (`14.7s`), whereas `enableLangChain()` stalled `30s+` without reaching the consent card.
3. Official conformance passes completely without it.
4. Size overhead is `1,574,315` bytes raw (`370,297` bytes gzip-9) per site.

---

## Known Limitations

1. **Signed tokens:** Real biller integration requires signed bill tokens or cryptographic payee-registration fingerprints.
2. **Cross-device concurrency:** Browser-only state cannot prevent concurrent duplicate payments across multiple devices.
3. **Demo scope:** All institutions, records, and payments are fictional/synthetic/simulated.

---

## License

[MIT License](./LICENSE) © 2026 Minkyu Park.
