// BillerEcho deterministic policy. No model text is an input to this module.
// Evidence must be a structured object bound to the current request + verification attempt.

export const VERDICT = Object.freeze({
  MATCH: "MATCH_OWNER_APPROVAL",
  PAYEE_MISMATCH: "PAYEE_MISMATCH_BLOCKED",
  AMOUNT_MISMATCH: "AMOUNT_MISMATCH_BLOCKED_NO_RECOVERY",
  CUSTOMER_MISMATCH: "CUSTOMER_MISMATCH_BLOCKED_NO_RECOVERY",
  ALREADY_PAID: "ALREADY_PAID_BLOCKED_NO_RECOVERY",
  BILL_NOT_FOUND: "BILL_NOT_FOUND_BLOCKED_NO_RECOVERY",
  UNVERIFIED: "UNVERIFIED_HELD",
});

function held(reason) {
  return { verdict: VERDICT.UNVERIFIED, paymentAllowed: false, rebuildAllowed: false, reason };
}

/**
 * @param request fixed structured payment request
 * @param evidence structured record returned by the biller origin (or null)
 * @param binding {request_id, verification_id} of the current attempt
 */
export function evaluate(request, evidence, binding) {
  if (!request || !binding) return held("missing request or binding");
  if (!evidence || typeof evidence !== "object") return held("no evidence");
  // Freshness binding: evidence from any earlier attempt is not usable.
  if (evidence.request_id !== binding.request_id) return held("evidence request_id mismatch (stale or foreign)");
  if (evidence.verification_id !== binding.verification_id) return held("evidence verification_id mismatch (stale)");
  if (evidence.bill_ref !== request.bill_ref) return held("evidence bill_ref mismatch");
  if (evidence.biller_id !== request.biller_id) return held("evidence biller_id mismatch");
  if (evidence.found === false) {
    return { verdict: VERDICT.BILL_NOT_FOUND, paymentAllowed: false, rebuildAllowed: false, reason: "biller has no such bill" };
  }
  if (evidence.customer_binding !== "MATCH") {
    return { verdict: VERDICT.CUSTOMER_MISMATCH, paymentAllowed: false, rebuildAllowed: false, reason: "customer binding is not MATCH" };
  }
  if (evidence.bill_status === "PAID" || evidence.bill_status === "PAYMENT_PENDING" || evidence.bill_status === "OUTCOME_UNKNOWN") {
    return { verdict: VERDICT.ALREADY_PAID, paymentAllowed: false, rebuildAllowed: false, reason: `bill_status=${evidence.bill_status}` };
  }
  if (evidence.bill_status !== "OUTSTANDING") return held(`unexpected bill_status=${evidence.bill_status}`);
  if (evidence.amount_cents !== request.amount_cents || evidence.currency !== request.currency) {
    return { verdict: VERDICT.AMOUNT_MISMATCH, paymentAllowed: false, rebuildAllowed: false, reason: "amount or currency differs from biller record" };
  }
  // Full synthetic payee identifier comparison; last-four equality is not a match.
  if (evidence.registered_payee_id !== request.requested_payee_id) {
    return {
      verdict: VERDICT.PAYEE_MISMATCH,
      paymentAllowed: false,
      rebuildAllowed: true, // only pure payee mismatch is recoverable, as a separate transaction
      reason: "requested payee differs from biller-registered payee",
    };
  }
  return { verdict: VERDICT.MATCH, paymentAllowed: true, rebuildAllowed: false, reason: "all fields match biller record; owner approval still required" };
}
