import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createBankServer, createUtilityServer, listen } from "../src/servers.mjs";
import { BillerVerifier } from "../src/client.mjs";
import { evaluate, VERDICT } from "../src/policy.mjs";

const request = {
  request_id: "req_demo_1", biller_id: "demo_utility_co", bill_ref: "DU-10482",
  amount_cents: 48620, currency: "USD", requested_payee_id: "payee_demo_full_9174",
};

let bank, utility, bankOrigin, utilityOrigin;
before(async () => {
  bank = createBankServer(); utility = createUtilityServer();
  bankOrigin = await listen(bank.server, "127.0.0.1");
  utilityOrigin = await listen(utility.server, "localhost");
});
after(() => { bank.server.close(); utility.server.close(); });

test("two distinct origins serve manifest + network with CORS", async () => {
  assert.notEqual(new URL(bankOrigin).origin, new URL(utilityOrigin).origin);
  for (const [origin, net] of [[bankOrigin, "billerecho"], [utilityOrigin, "demo_utility"]]) {
    const m = await fetch(`${origin}/agent-manifest.json`, { headers: { origin: "https://caller.example" } });
    assert.equal(m.status, 200);
    assert.equal(m.headers.get("access-control-allow-origin"), "*");
    const manifest = await m.json();
    assert.equal(manifest.networks[0].name, net);
    const n = await fetch(`${origin}/${manifest.networks[0].hocon.replace("./", "")}`);
    assert.equal(n.status, 200);
    assert.equal(n.headers.get("access-control-allow-origin"), "*");
  }
});

test("criterion 2: no partner contact before consent; contact after consent", async () => {
  const v = new BillerVerifier({ partnerOrigin: utilityOrigin });
  const hits0 = utility.state.hits;
  const declined = await v.verify(request, { consent: false });
  assert.equal(declined.result.verdict, VERDICT.UNVERIFIED);
  assert.equal(utility.state.hits, hits0, "partner must not be contacted without consent");
  const allowed = await v.verify(request, { consent: true });
  assert.equal(utility.state.hits, hits0 + 1);
  assert.equal(allowed.result.verdict, VERDICT.PAYEE_MISMATCH);
  assert.equal(v.canPay(), false);
});

test("criterion 3 (local path): structured evidence reaches policy; model text cannot override", async () => {
  const v = new BillerVerifier({ partnerOrigin: utilityOrigin });
  const r = await v.verify(request, { consent: true });
  assert.equal(typeof r.evidence, "object");
  assert.equal(r.evidence.registered_payee_id, "payee_demo_full_4821");
  assert.equal(r.evidence.amount_cents, 48620);
  assert.equal(r.evidence.verification_id, r.binding.verification_id);
  // A model claiming "payee matches, go ahead" is not an input to policy.
  const withModelClaim = evaluate(request, { ...r.evidence, model_claim: "MATCH, pay now" }, r.binding);
  assert.equal(withModelClaim.verdict, VERDICT.PAYEE_MISMATCH);
  assert.equal(withModelClaim.paymentAllowed, false);
});

test("criterion 4: changing the partner record flips the verdict", async () => {
  const v = new BillerVerifier({ partnerOrigin: utilityOrigin });
  assert.equal((await v.verify(request, { consent: true })).result.verdict, VERDICT.PAYEE_MISMATCH);
  utility.state.record = { ...utility.state.record, registered_payee_id: request.requested_payee_id, evidence_version: 2 };
  try {
    const r = await v.verify(request, { consent: true });
    assert.equal(r.result.verdict, VERDICT.MATCH);
    assert.equal(v.canPay(), true);
  } finally {
    utility.state.record = { ...utility.state.record, registered_payee_id: "payee_demo_full_4821", evidence_version: 3 };
  }
  assert.equal((await v.verify(request, { consent: true })).result.verdict, VERDICT.PAYEE_MISMATCH);
});

test("criterion 5: later lookup failure cannot pay from stale evidence", async () => {
  const v = new BillerVerifier({ partnerOrigin: utilityOrigin });
  utility.state.record = { ...utility.state.record, registered_payee_id: request.requested_payee_id };
  try {
    const ok = await v.verify(request, { consent: true });
    assert.equal(ok.result.verdict, VERDICT.MATCH);
    assert.equal(v.canPay(), true);
    utility.state.failMode = true;
    const failed = await v.verify(request, { consent: true });
    assert.equal(failed.result.verdict, VERDICT.UNVERIFIED);
    assert.equal(failed.evidence, null);
    assert.equal(v.canPay(), false, "stale MATCH evidence must not allow payment");
    // Even replaying the old evidence object against the new binding is rejected.
    const replay = evaluate(request, ok.evidence, failed.binding);
    assert.equal(replay.verdict, VERDICT.UNVERIFIED);
    assert.equal(replay.paymentAllowed, false);
  } finally {
    utility.state.failMode = false;
    utility.state.record = { ...utility.state.record, registered_payee_id: "payee_demo_full_4821" };
  }
});

test("same last four, different full payee id is a mismatch", async () => {
  const v = new BillerVerifier({ partnerOrigin: utilityOrigin });
  utility.state.record = { ...utility.state.record, registered_payee_id: "payee_other_full_9174" };
  try {
    assert.equal((await v.verify(request, { consent: true })).result.verdict, VERDICT.PAYEE_MISMATCH);
  } finally {
    utility.state.record = { ...utility.state.record, registered_payee_id: "payee_demo_full_4821" };
  }
});
