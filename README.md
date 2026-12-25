# BillerEcho — Gate 1 proof build

**Real bill. Right amount. Wrong recipient. Check with the biller before you pay.**

Fictional institutions (Demo Bank, Demo Utility Co.). Synthetic records. Simulated payments.
Bill DU-10482, $486.20, requested payee …9174 vs biller-registered …4821.

This is the Gate 1 architecture proof, not the product UI. It proves the deterministic
policy/evidence logic locally across two origins. It does **not** yet embed the official
Open Agentic Web runtime, and official conformance has **not** been run — see the Gate 1
report for blockers.

## Run

```bash
npm test          # 6 tests: consent gate, structured evidence, record-change flip,
                  # stale-evidence fail-closed, same-last-four mismatch, CORS/manifests
npm run serve     # Demo Bank http://127.0.0.1:4173/  Demo Utility Co. http://localhost:4174/
```

Open the bank origin, read the consent card, choose **Allow and verify**. The bank page
contacts only the pre-registered utility origin, receives the structured record as JSON,
and deterministic policy code (`src/policy.mjs`) returns `PAYEE_MISMATCH_BLOCKED`.
Declining makes no partner contact. No model text is an input to policy.

## Layout

- `src/policy.mjs` — deterministic verdicts; evidence bound to `request_id` + `verification_id`
- `src/client.mjs` — consent-gated verifier; a new attempt invalidates prior evidence
- `src/servers.mjs` — two local origins; utility record is mutable in tests, can simulate outage
- `sites/bank/`, `sites/utility/` — pages, `agent-manifest.json`, network JSON, `links.json`
  (local origins in manifests; replace with deployed HTTPS origins, then embed the official
  runtime and run conformance)
- `tests/gate1.test.mjs` — automated Gate 1 criteria 2/4/5 + local structured path
- `work/official/` — pinned clone of the official spec repo (gitignored, reference only)

## Security notes

- Visitor LLM keys are never sent to the bank or utility server (no key handling exists yet;
  BYOK must go browser → provider directly when the runtime is embedded).
- Partner origin is pre-registered in code/manifest, never taken from a message.
- Full synthetic payee IDs are compared; last-four equality is not a match.
