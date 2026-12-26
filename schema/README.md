# `verify_bill` Common Verification Schema

Just as merchants publish structured product feeds so AI agents can read catalog data, billing institutions (utilities, telecom, insurance, rent, tuition) can publish a read-only `verify_bill` website action so a payer's bank agent can verify the registered recipient before approving a payment.

## Files

- [`verify_bill.schema.json`](./verify_bill.schema.json) — JSON Schema (Draft 2020-12) covering inputs, private `sly_data` binding, model-visible receipt, and private `sly_data.bill_evidence`.
- [`examples/valid-match-du-10483.json`](./examples/valid-match-du-10483.json) — Direct match (`MATCH_OWNER_APPROVAL`).
- [`examples/valid-rebuilt-du-10482.json`](./examples/valid-rebuilt-du-10482.json) — Rebuilt separate transaction verified against official payee (`MATCH_OWNER_APPROVAL`).
- [`examples/fail-payee-mismatch-du-10482.json`](./examples/fail-payee-mismatch-du-10482.json) — Payee-only mismatch (`PAYEE_MISMATCH_BLOCKED`, rebuild allowed as a new transaction).
- [`examples/fail-customer-mismatch-du-10485.json`](./examples/fail-customer-mismatch-du-10485.json) — Customer binding mismatch (`CUSTOMER_MISMATCH_BLOCKED_NO_RECOVERY`, rebuild forbidden).

## Minimal Integration Contract (Open Agentic Web Profile 0.3)

On the **biller** site:

```js
// bridge/bridge-actions.js
actions.register(verifyBillDefinition({
  availability: "bridge",
  callerOrigins: ["https://billerecho-demo-bank.pages.dev"],
}));
```

```hocon
// demo_utility.hocon (front agent allow rule)
"allow": {
  "to_upstream": { "sly_data": ["bill_evidence"] }
}
```

On the **bank** site:

```hocon
// billerecho.hocon (front agent allow rule)
"allow": {
  "to_downstream": { "sly_data": ["verification_binding"] },
  "from_downstream": { "sly_data": ["bill_evidence"] },
  "to_upstream": { "sly_data": ["bill_evidence"] }
}
```

The bank page invalidates prior evidence before each lookup, passes a fresh `{ request_id, verification_id }` binding, and accepts `result.slyData.bill_evidence` only when both IDs match the current attempt. Model text is never a policy input.
