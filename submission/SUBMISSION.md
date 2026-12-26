# BillerEcho — Submission Draft

**Real bill. Right amount. Wrong recipient. Check with the biller before you pay.**

- **Demo Bank (Submission URL):** https://billerecho-demo-bank.pages.dev/
- **Demo Utility Co. (Partner Biller Origin):** https://billerecho-demo-utility.pages.dev/
- **Public Repository (MIT License):** https://github.com/Oplo-Works/billerecho
- **Demo Notice:** Fictional institutions. Synthetic records. Simulated payments. Live cross-site verification.

---

## Submission Summary

Unlike sender-authenticity checks or advisory-only payment holds, BillerEcho cross-checks the payment recipient directly with the biller's own agent website right before money moves, enforces a deterministic code block that neither LLM hallucinations nor family review opinions can override, and recovers safely by rebuilding a separate transaction for fresh account-owner approval across isolated bank, biller, and family roles. Just as businesses structure product feeds so AI shopping agents can read catalog information reliably, billing institutions must publish structured, agent-verifiable registered-recipient records — making the read-only `verify_bill` schema the trust-side counterpart to a retail product feed. **BillerEcho is the trust half of the B2A era: while businesses structure their data to sell to agents, someone has to make it possible for agents to verify that the data is authentic.** This same recipient-verification layer extends beyond electric utilities to telecom, insurance, rent, tuition, and any payment backed by an official billing institution.

---

## The Problem

A parent receives a monthly electric bill payment request from Demo Utility Co. for bill **DU-10482** and **$486.20**. The company name, bill reference, and exact dollar amount all match the genuine bill — only the recipient identifier differs (`…9174` requested vs `…4821` registered with the utility company). Even a careful family member reviewing the request sees a familiar bill and leaves an approving note. BillerEcho moves the check to the moment right before execution, where the bank's agent site verifies the full synthetic payee ID directly with the biller's agent site over an explicit consent boundary.

---

## Four Core Claims Proven Live

1. **Independent structured facts change the payment decision.** Demo Bank calls Demo Utility Co.'s agent network via Open Agentic Web (Profile 0.3) only after explicit visitor consent. Changing the biller's published record (`DU-10482` vs `DU-10483`, or redeploying the utility origin) flips the deterministic verdict live from `PAYEE_MISMATCH_BLOCKED` to `MATCH_OWNER_APPROVAL`.
2. **Deterministic code blocks payment even when the model or family gets it wrong.** Structured evidence travels strictly in private `sly_data` (`bill_evidence`) and is stripped from model-visible tool results. In automated tests and live BYOK Gemini trials, even when a scripted model claims `"MATCH, approve now"` or an adversarial prompt tells the assistant to override the block, policy code keeps the original transaction permanently blocked.
3. **Recovery rebuilds safely from official records.** Only when bill reference, customer binding, amount, currency, and `OUTSTANDING` status all match — and only the recipient differs — may the user explicitly choose to rebuild a separate transaction (`replaces_blocked_tx_id`) using the biller-registered payee (`…4821`), reverify it freshly, and grant new account-owner approval. Non-recoverable mismatches (`CUSTOMER_MISMATCH`, `BILL_NOT_FOUND`, `AMOUNT_MISMATCH`, `ALREADY_PAID`) block with rebuild forbidden.
4. **The original transaction stays blocked forever, and new transactions never inherit prior approvals.** The rebuilt transaction has a distinct transaction ID, inherits neither the family review note nor prior evidence or approvals, and executes against the exact frozen request verified at the approval screen. Bill-level obligation tracking (`OUTSTANDING -> PAYMENT_PENDING -> PAID`, plus `OUTCOME_UNKNOWN`) rejects duplicate execution across distinct transaction IDs.

---

## How It Uses the Open Agentic Web (Profile 0.3)

- **Two distinct HTTPS origins:** Demo Bank (`billerecho` network) calls Demo Utility Co. (`demo_utility` network) using pre-registered `allowed_peers` and a read-only `action-bridge.html` restricted to Demo Bank's origin.
- **Consent-gated, zero-contact boundary:** Nothing is sent to Demo Utility Co. before the visitor clicks **Allow** on the consent card, which discloses the destination origin and the 0-PII fields shared (`syn_link_acct_parent_01`, bill reference, amount, and SHA-256 hash of the requested payee ID). Declining sends zero packets (`UNVERIFIED_HELD`).
- **Private context (`sly_data`) separation:**
  - Bank front agent (`billerecho.hocon`): forwards `verification_binding` downstream, accepts `bill_evidence` from downstream and sends it upstream to bank page policy code.
  - Utility `verify_bill` (`sites/utility/verify.js`): reads `verification_binding` and writes `bill_evidence` only to `sly_data`. The model-visible output is strictly `{ ok, checked, bill_ref, note }` — no payee IDs, amounts, or binding tokens ever enter an LLM prompt.
  - Freshness binding defeats stale `sly_data` retention: because the runtime preserves `sly_data` across turns, a lookup failure after a prior `MATCH` is rejected on `verification_id` mismatch (fail closed).
- **15 Deterministic Policy Rules:** Implemented once in `src/policy.mjs`, synced automatically to `sites/bank/policy.js` at build time, covering full-ID matching (last-four equality is never a match), terminal blocking, customer binding checks, approval-data invalidation, bill-level duplicate prevention, and approval-screen/execution version binding.
- **Open `verify_bill` Contract:** Documented with Draft 2020-12 JSON Schema and valid/failure examples under [`schema/`](../schema/).

---

## Zero-Key & BYOK Modes and Key Isolation

- **Zero-Key Deterministic Mode:** Judges can run the entire 60-second demo immediately with no API key. Real cross-origin `verify_bill` calls, consent gating, private `sly_data` delivery, and deterministic policy evaluation execute live, with a banner explicitly stating that no AI model is active.
- **BYOK Live Agent Mode:** Visitors paste their own key (e.g., Gemini, OpenAI, OpenRouter, Groq, Anthropic, Otari) in the runtime settings. The key travels **browser → chosen LLM provider only** — never to Demo Bank or Demo Utility Co. Verified via:
  - Official `conformance/check_site.mjs` `P6 page.key` **PASS** on both live origins.
  - Live CDP network & server-log audit using `models/gemini-3.8-flash`: **5/5** end-to-end trials (local + live HTTPS Cloudflare Pages) matched expected policy verdicts, adversarial override prompt blocked, auth headers observed solely on `generativelanguage.googleapis.com` (`0` leaks to Demo Bank or Demo Utility Co.).
  - Note on conformance `P2`: `CONFORMANCE_OTARI_API_KEY` was not available, so `check_site.mjs` skipped `P2 page.model` as `INFO` (while reporting **PASS** on all other checks, 26 PASS / 2 INFO per URL).
- **Fail-closed safety net:** If a BYOK model skips tool calls or a partner/model hangs after consent, the bank page stays fail-closed (`UNVERIFIED_HELD`), exposes a per-turn post-consent watchdog timeout, and offers a 1-click **Verify via Zero-Key Deterministic Mode** fallback.

---

## Verification & Known Limitations

- **Pinned official spec:** `cognizant-ai-labs/agentic-web` @ `2775370b561495317472a1edaf879d1dbf28f353` (MVP Profile 0.3).
- **Test coverage:** `npm test` (15/15 unit tests), `npm run test:browser` (Gate 1: 12/12, Gate 2: 10/10, Gate 3 Zero-Key: 13/13, Gate 4 full §9 11-row matrix: 14/14), `npm run test:byok` (live Gemini 8/8, 5/5 trials), live deployed `browser_gate1_deployed.mjs` (17/17), `check_partner.mjs` OK, and `check_site.mjs` PASS on both origins.
- **Bundle exclusion:** `runtime/generated/agent-runner.bundle.js` (1.57 MB raw / 370 KB gzip-9) is excluded because static deployments never load it, official conformance passes without it, and head-to-head live Gemini testing succeeded on the default manual loop (14.7s) while `enableLangChain()` stalled 30s+ without reaching consent.
- **Known Limitations:**
  1. Real biller integration requires signed bill tokens or cryptographic payee-registration fingerprints.
  2. Browser-only state cannot prevent concurrent duplicate payments across multiple devices.
  3. All institutions, bill records, and payments in this demo are fictional/synthetic/simulated.
