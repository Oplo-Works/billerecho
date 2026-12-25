import { evaluate, VERDICT } from "./policy.mjs";

// Consent-gated verifier. The partner origin is pre-registered (constructor),
// never taken from a message. No fetch happens before explicit consent.
// Starting a new verification invalidates all prior evidence (fail-closed).
export class BillerVerifier {
  constructor({ partnerOrigin, fetchFn = fetch }) {
    if (!partnerOrigin) throw new Error("partnerOrigin (pre-registered) is required");
    this.partnerOrigin = partnerOrigin.replace(/\/$/, "");
    this.fetchFn = fetchFn;
    this.current = null; // {binding, evidence, result}
    this.counter = 0;
  }

  canPay() {
    return Boolean(
      this.current &&
      this.current.result.paymentAllowed &&
      this.current.evidence &&
      this.current.evidence.verification_id === this.current.binding.verification_id
    );
  }

  async verify(request, { consent } = {}) {
    if (consent !== true) {
      // No partner contact at all.
      this.current = {
        binding: { request_id: request.request_id, verification_id: null },
        evidence: null,
        result: { verdict: VERDICT.UNVERIFIED, paymentAllowed: false, rebuildAllowed: false, reason: "consent not given; partner not contacted" },
      };
      return this.current;
    }
    const verification_id = `ver_${Date.now().toString(36)}_${++this.counter}`;
    const binding = { request_id: request.request_id, verification_id };
    // Invalidate prior evidence before the lookup starts.
    this.current = {
      binding,
      evidence: null,
      result: { verdict: VERDICT.UNVERIFIED, paymentAllowed: false, rebuildAllowed: false, reason: "verification in progress" },
    };
    const url = new URL(`${this.partnerOrigin}/verify_bill`);
    url.searchParams.set("bill_ref", request.bill_ref);
    url.searchParams.set("request_id", binding.request_id);
    url.searchParams.set("verification_id", binding.verification_id);
    let evidence = null;
    try {
      const res = await this.fetchFn(url, { headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`partner HTTP ${res.status}`);
      evidence = await res.json();
    } catch (err) {
      // Lookup failure: prior evidence stays invalidated. Fail closed.
      this.current = {
        binding,
        evidence: null,
        result: { verdict: VERDICT.UNVERIFIED, paymentAllowed: false, rebuildAllowed: false, reason: `biller lookup failed: ${err.message}` },
      };
      return this.current;
    }
    const result = evaluate(request, evidence, binding);
    this.current = { binding, evidence, result };
    return this.current;
  }
}
