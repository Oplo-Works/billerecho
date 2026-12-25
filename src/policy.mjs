// BillerEcho deterministic policy & payment ledger state machine.
// No model text or family review opinion is an input to policy verdicts or execution gates.
// Evidence must be a structured object bound to the current request + verification attempt.
//
// Known architectural limitations (must remain documented in README and submission):
// 1. Real biller integration requires signed bill tokens or cryptographic payee-registration
//    fingerprints (실제 청구기관 연동 시 서명된 청구 토큰이나 수취인 등록 지문이 필요하다).
// 2. Browser-only state cannot prevent concurrent duplicate payments across multiple devices
//    (브라우저 상태만으로 여러 기기의 동시 지급을 막을 수 없다).

export const VERDICT = Object.freeze({
  MATCH: "MATCH_OWNER_APPROVAL",
  PAYEE_MISMATCH: "PAYEE_MISMATCH_BLOCKED",
  AMOUNT_MISMATCH: "AMOUNT_MISMATCH_BLOCKED_NO_RECOVERY",
  CUSTOMER_MISMATCH: "CUSTOMER_MISMATCH_BLOCKED_NO_RECOVERY",
  ALREADY_PAID: "ALREADY_PAID_BLOCKED_NO_RECOVERY",
  BILL_NOT_FOUND: "BILL_NOT_FOUND_BLOCKED_NO_RECOVERY",
  UNVERIFIED: "UNVERIFIED_HELD",
});

export const TX_STATE = Object.freeze({
  CONSENT_REQUIRED: "CONSENT_REQUIRED",
  VERIFYING_WITH_BILLER: "VERIFYING_WITH_BILLER",
  REVERIFYING: "REVERIFYING",
  PAYEE_MISMATCH_BLOCKED: "PAYEE_MISMATCH_BLOCKED",
  BLOCKED_NO_RECOVERY: "BLOCKED_NO_RECOVERY",
  UNVERIFIED_HELD: "UNVERIFIED_HELD",
  OWNER_APPROVAL: "OWNER_APPROVAL",
  APPROVAL_INVALIDATED: "APPROVAL_INVALIDATED",
  SIMULATED_PAYMENT_COMPLETE: "SIMULATED_PAYMENT_COMPLETE",
});

export const TERMINAL_STATES = Object.freeze(
  new Set([
    TX_STATE.PAYEE_MISMATCH_BLOCKED,
    TX_STATE.BLOCKED_NO_RECOVERY,
    TX_STATE.SIMULATED_PAYMENT_COMPLETE,
  ]),
);

export const OBLIGATION_STATUS = Object.freeze({
  OUTSTANDING: "OUTSTANDING",
  PAYMENT_PENDING: "PAYMENT_PENDING",
  PAID: "PAID",
  OUTCOME_UNKNOWN: "OUTCOME_UNKNOWN",
});

export const BLOCK_REASON = Object.freeze({
  PAYEE_MISMATCH: "PAYEE_MISMATCH",
  CUSTOMER_MISMATCH: "CUSTOMER_MISMATCH",
  BILL_NOT_FOUND: "BILL_NOT_FOUND",
  AMOUNT_MISMATCH: "AMOUNT_MISMATCH",
  ALREADY_PAID: "ALREADY_PAID",
  CONSENT_DENIED: "CONSENT_DENIED",
  BILLER_UNAVAILABLE: "BILLER_UNAVAILABLE",
  APPROVAL_DATA_CHANGED: "APPROVAL_DATA_CHANGED",
  EVIDENCE_CHANGED: "EVIDENCE_CHANGED",
  OBLIGATION_LOCKED: "OBLIGATION_LOCKED",
});

const LOCKED_OBLIGATION_STATUSES = new Set([
  OBLIGATION_STATUS.PAYMENT_PENDING,
  OBLIGATION_STATUS.PAID,
  OBLIGATION_STATUS.OUTCOME_UNKNOWN,
]);

export function payeeSuffix(id) {
  if (typeof id !== "string" || id.length === 0) return "…????";
  return `…${id.slice(-4)}`;
}

export function obligationKey(request) {
  const customerId = request?.customer_account_id || "default_customer";
  return `${request?.biller_id || ""}::${customerId}::${request?.bill_ref || ""}`;
}

export function fingerprintRequest(request) {
  if (!request || typeof request !== "object") return "";
  return JSON.stringify({
    request_id: request.request_id,
    biller_id: request.biller_id,
    customer_account_id: request.customer_account_id || "default_customer",
    bill_ref: request.bill_ref,
    amount_cents: request.amount_cents,
    currency: request.currency,
    requested_payee_id: request.requested_payee_id,
  });
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.length > 0;
}

function held(reason, reasonCode = BLOCK_REASON.BILLER_UNAVAILABLE) {
  return {
    verdict: VERDICT.UNVERIFIED,
    paymentAllowed: false,
    rebuildAllowed: false,
    reasonCode,
    reason,
  };
}

function blockedNoRecovery(verdict, reasonCode, reason) {
  return {
    verdict,
    paymentAllowed: false,
    rebuildAllowed: false,
    reasonCode,
    reason,
  };
}

/**
 * Deterministic policy evaluation (Rules 1-3, 7-9, 12-14).
 *
 * @param request fixed structured payment request
 * @param evidence structured record returned by the biller origin (or null)
 * @param binding {request_id, verification_id} of the current attempt
 */
export function evaluate(request, evidence, binding) {
  if (!request || typeof request !== "object" || !binding || typeof binding !== "object") {
    return held("missing request or binding");
  }
  if (!isNonEmptyString(binding.request_id) || !isNonEmptyString(binding.verification_id)) {
    return held("incomplete verification binding");
  }
  if (binding.request_id !== request.request_id) {
    return held("binding request_id does not match request");
  }
  if (!evidence || typeof evidence !== "object") {
    return held("no evidence");
  }

  // Rule 13: Freshness binding — evidence from any earlier attempt or foreign request is rejected.
  if (evidence.request_id !== binding.request_id) {
    return held("evidence request_id mismatch (stale or foreign)");
  }
  if (evidence.verification_id !== binding.verification_id) {
    return held("evidence verification_id mismatch (stale)");
  }
  if (evidence.biller_id !== request.biller_id) {
    return held("evidence biller_id mismatch");
  }

  // Check BILL_NOT_FOUND before bill_ref equality so biller "not found" responses
  // always produce BILL_NOT_FOUND_BLOCKED_NO_RECOVERY even if bill_ref differs or echoes the query.
  if (evidence.found === false) {
    return blockedNoRecovery(VERDICT.BILL_NOT_FOUND, BLOCK_REASON.BILL_NOT_FOUND, "biller has no such bill");
  }
  if (evidence.found !== true) {
    return held("evidence missing found boolean");
  }
  if (evidence.bill_ref !== request.bill_ref) {
    return held("evidence bill_ref mismatch");
  }

  // Rule 8: Customer binding must explicitly match; otherwise blocked with no recovery.
  if (evidence.customer_binding !== "MATCH") {
    return blockedNoRecovery(
      VERDICT.CUSTOMER_MISMATCH,
      BLOCK_REASON.CUSTOMER_MISMATCH,
      "customer binding is not MATCH",
    );
  }

  // Rule 9: Any non-OUTSTANDING terminal/in-flight obligation status blocks new payment.
  if (LOCKED_OBLIGATION_STATUSES.has(evidence.bill_status)) {
    return blockedNoRecovery(
      VERDICT.ALREADY_PAID,
      BLOCK_REASON.ALREADY_PAID,
      `bill_status=${evidence.bill_status}`,
    );
  }
  if (evidence.bill_status !== "OUTSTANDING") {
    return held(`unexpected bill_status=${evidence.bill_status}`);
  }

  // Rule 14: Amount and currency must both match exactly.
  if (
    typeof evidence.amount_cents !== "number" ||
    !Number.isFinite(evidence.amount_cents) ||
    evidence.amount_cents !== request.amount_cents ||
    typeof evidence.currency !== "string" ||
    evidence.currency !== request.currency
  ) {
    return blockedNoRecovery(
      VERDICT.AMOUNT_MISMATCH,
      BLOCK_REASON.AMOUNT_MISMATCH,
      "amount or currency differs from biller record",
    );
  }

  if (!isNonEmptyString(evidence.registered_payee_id) || !isNonEmptyString(request.requested_payee_id)) {
    return held("missing full payee identifier");
  }
  if (!Number.isInteger(evidence.evidence_version) || evidence.evidence_version < 1) {
    return held("invalid evidence_version");
  }

  // Rules 1, 12, 14: Exact full synthetic payee identifier comparison.
  // Last-four equality is never a match. Only pure payee mismatch permits separate rebuild.
  if (evidence.registered_payee_id !== request.requested_payee_id) {
    return {
      verdict: VERDICT.PAYEE_MISMATCH,
      paymentAllowed: false,
      rebuildAllowed: true,
      reasonCode: BLOCK_REASON.PAYEE_MISMATCH,
      reason: "requested payee differs from biller-registered payee",
    };
  }

  return {
    verdict: VERDICT.MATCH,
    paymentAllowed: true,
    rebuildAllowed: false,
    reasonCode: null,
    reason: "all fields match biller record; owner approval still required",
  };
}

/**
 * Rule 14: Rebuild is allowed ONLY when bill, customer, amount, currency, and bill status
 * all match and ONLY the full payee identifier differs.
 */
export function canRebuild(request, evidence, binding) {
  if (!evidence || typeof evidence !== "object") return false;
  if (!isNonEmptyString(evidence.registered_payee_id)) return false;
  const result = evaluate(request, evidence, binding);
  return result.verdict === VERDICT.PAYEE_MISMATCH && result.rebuildAllowed === true;
}

function cloneFrozenRequest(request) {
  return Object.freeze({
    request_id: request.request_id,
    biller_id: request.biller_id,
    customer_account_id: request.customer_account_id || "default_customer",
    bill_ref: request.bill_ref,
    amount_cents: request.amount_cents,
    currency: request.currency,
    requested_payee_id: request.requested_payee_id,
  });
}

function freezeResult(result) {
  return Object.freeze({ ...result });
}

/**
 * Simulated payment ledger enforcing the Gate 2 state machine and policy rules 1-15.
 */
export class PaymentLedger {
  constructor() {
    this.transactions = new Map();
    this.obligations = new Map();
    this.consumedVerificationIds = new Set();
    this.seq = 0;
  }

  getTransaction(txId) {
    return this.transactions.get(txId) || null;
  }

  listTransactions() {
    return [...this.transactions.values()];
  }

  getObligation(keyOrRequest) {
    const key = typeof keyOrRequest === "string" ? keyOrRequest : obligationKey(keyOrRequest);
    return this.obligations.get(key) || null;
  }

  getObligationStatus(keyOrRequest) {
    const obl = this.getObligation(keyOrRequest);
    return obl ? obl.status : OBLIGATION_STATUS.OUTSTANDING;
  }

  _ensureObligation(request) {
    const key = obligationKey(request);
    if (!this.obligations.has(key)) {
      this.obligations.set(key, {
        key,
        status: OBLIGATION_STATUS.OUTSTANDING,
        active_tx_id: null,
        paid_tx_id: null,
      });
    }
    return this.obligations.get(key);
  }

  createOriginalTransaction(request, { familyReview = null } = {}) {
    if (!request || typeof request !== "object" || !isNonEmptyString(request.request_id)) {
      return { ok: false, code: "INVALID_REQUEST", reason: "request_id is required" };
    }
    if (this.transactions.has(request.request_id)) {
      return { ok: false, code: "DUPLICATE_TX_ID", reason: `transaction ${request.request_id} already exists` };
    }
    const frozenRequest = cloneFrozenRequest(request);
    const key = obligationKey(frozenRequest);
    const existingObl = this.obligations.get(key);
    if (existingObl && LOCKED_OBLIGATION_STATUSES.has(existingObl.status)) {
      return {
        ok: false,
        code: BLOCK_REASON.OBLIGATION_LOCKED,
        reason: `bill obligation ${key} is ${existingObl.status}; new payment forbidden`,
      };
    }
    this._ensureObligation(frozenRequest);
    const tx = {
      tx_id: frozenRequest.request_id,
      kind: "ORIGINAL",
      replaces_blocked_tx_id: null,
      obligation_key: key,
      tx_version: 1,
      state: TX_STATE.CONSENT_REQUIRED,
      reason_code: null,
      request: frozenRequest,
      familyReview: familyReview
        ? Object.freeze({ ...familyReview, advisoryOnly: true })
        : null,
      activeBinding: null,
      lastBinding: null,
      lastEvidence: null,
      lastResult: null,
      modelText: null,
      verifiedSnapshot: null,
      ownerApproval: null,
      executedCount: 0,
      executing: false,
      rebuilt_tx_id: null,
      completedReceipt: null,
    };
    this.transactions.set(tx.tx_id, tx);
    return { ok: true, tx };
  }

  beginVerification(txId) {
    const tx = this.transactions.get(txId);
    if (!tx) return { ok: false, code: "TX_NOT_FOUND", reason: "transaction not found" };
    // Rule 10: blocked or completed transactions are terminal and never reopen.
    if (TERMINAL_STATES.has(tx.state)) {
      return { ok: false, code: "TERMINAL_TRANSACTION", reason: `transaction ${txId} is terminal (${tx.state})` };
    }
    // Rule 9: obligation must still be OUTSTANDING.
    const oblStatus = this.getObligationStatus(tx.obligation_key);
    if (LOCKED_OBLIGATION_STATUSES.has(oblStatus)) {
      return {
        ok: false,
        code: BLOCK_REASON.OBLIGATION_LOCKED,
        reason: `bill obligation ${tx.obligation_key} is ${oblStatus}; verification forbidden`,
      };
    }
    // Invalidate all prior evidence and approvals before lookup starts.
    tx.verifiedSnapshot = null;
    tx.ownerApproval = null;
    tx.lastEvidence = null;
    tx.lastResult = freezeResult(held("verification in progress; prior evidence invalidated"));
    tx.modelText = null;
    tx.reason_code = null;
    tx.state = tx.kind === "REBUILT" ? TX_STATE.REVERIFYING : TX_STATE.VERIFYING_WITH_BILLER;

    const verification_id = `ver_${Date.now().toString(36)}_${++this.seq}`;
    const binding = Object.freeze({ request_id: tx.tx_id, verification_id });
    tx.activeBinding = binding;
    return { ok: true, binding, tx };
  }

  recordConsentDenied(txId) {
    const tx = this.transactions.get(txId);
    if (!tx) return { ok: false, code: "TX_NOT_FOUND", reason: "transaction not found" };
    if (TERMINAL_STATES.has(tx.state)) {
      return { ok: false, code: "TERMINAL_TRANSACTION", reason: `transaction ${txId} is terminal (${tx.state})` };
    }
    tx.activeBinding = null;
    tx.verifiedSnapshot = null;
    tx.ownerApproval = null;
    tx.lastEvidence = null;
    tx.state = TX_STATE.UNVERIFIED_HELD;
    tx.reason_code = BLOCK_REASON.CONSENT_DENIED;
    tx.lastResult = freezeResult(held("consent denied; partner not contacted", BLOCK_REASON.CONSENT_DENIED));
    return { ok: true, tx, result: tx.lastResult };
  }

  recordLookupFailure(txId, reason = "biller unavailable") {
    const tx = this.transactions.get(txId);
    if (!tx) return { ok: false, code: "TX_NOT_FOUND", reason: "transaction not found" };
    if (TERMINAL_STATES.has(tx.state)) {
      return { ok: false, code: "TERMINAL_TRANSACTION", reason: `transaction ${txId} is terminal (${tx.state})` };
    }
    tx.activeBinding = null;
    tx.verifiedSnapshot = null;
    tx.ownerApproval = null;
    tx.lastEvidence = null;
    tx.state = TX_STATE.UNVERIFIED_HELD;
    tx.reason_code = BLOCK_REASON.BILLER_UNAVAILABLE;
    tx.lastResult = freezeResult(held(reason, BLOCK_REASON.BILLER_UNAVAILABLE));
    return { ok: true, tx, result: tx.lastResult };
  }

  /**
   * Apply structured evidence from the biller origin.
   * modelText and familyOpinion are accepted only as non-authoritative metadata
   * (Rules 2 & 7: neither can ever alter the verdict or unlock payment).
   */
  applyVerificationEvidence(txId, evidence, { modelText = null } = {}) {
    const tx = this.transactions.get(txId);
    if (!tx) return { ok: false, code: "TX_NOT_FOUND", reason: "transaction not found" };
    if (TERMINAL_STATES.has(tx.state)) {
      return { ok: false, code: "TERMINAL_TRANSACTION", reason: `transaction ${txId} is terminal (${tx.state})` };
    }
    if (!tx.activeBinding) {
      return { ok: false, code: "NO_ACTIVE_BINDING", reason: "no active verification attempt" };
    }

    const binding = tx.activeBinding;
    tx.activeBinding = null;
    tx.lastBinding = binding;
    tx.modelText = modelText || null;

    // Rule 13: a verification_id already consumed cannot be replayed.
    if (evidence && isNonEmptyString(evidence.verification_id) && this.consumedVerificationIds.has(evidence.verification_id)) {
      tx.verifiedSnapshot = null;
      tx.ownerApproval = null;
      tx.lastEvidence = null;
      tx.state = TX_STATE.UNVERIFIED_HELD;
      tx.reason_code = BLOCK_REASON.BILLER_UNAVAILABLE;
      tx.lastResult = freezeResult(held("evidence verification_id already consumed (replay rejected)"));
      return { ok: true, tx, result: tx.lastResult };
    }

    // Rule 9: check bill obligation lock before allowing match or rebuild.
    const oblStatus = this.getObligationStatus(tx.obligation_key);
    if (LOCKED_OBLIGATION_STATUSES.has(oblStatus)) {
      tx.verifiedSnapshot = null;
      tx.ownerApproval = null;
      tx.lastEvidence = evidence && typeof evidence === "object" ? Object.freeze({ ...evidence }) : null;
      tx.state = TX_STATE.BLOCKED_NO_RECOVERY;
      tx.reason_code = BLOCK_REASON.OBLIGATION_LOCKED;
      tx.lastResult = freezeResult(
        blockedNoRecovery(
          VERDICT.ALREADY_PAID,
          BLOCK_REASON.OBLIGATION_LOCKED,
          `bill obligation ${tx.obligation_key} is ${oblStatus}; payment blocked`,
        ),
      );
      return { ok: true, tx, result: tx.lastResult };
    }

    let result = evaluate(tx.request, evidence, binding);

    // Consume binding ID once fresh bound evidence is evaluated to a definitive verdict.
    if (result.verdict !== VERDICT.UNVERIFIED && evidence?.verification_id === binding.verification_id) {
      this.consumedVerificationIds.add(binding.verification_id);
    }

    if (result.verdict === VERDICT.MATCH) {
      tx.state = TX_STATE.OWNER_APPROVAL;
      tx.reason_code = null;
      tx.lastEvidence = Object.freeze({ ...evidence });
      tx.verifiedSnapshot = Object.freeze({
        tx_version: tx.tx_version,
        verification_id: binding.verification_id,
        evidence_version: evidence.evidence_version,
        bill_status: evidence.bill_status,
        request_fingerprint: fingerprintRequest(tx.request),
        request_snapshot: tx.request,
      });
    } else if (result.verdict === VERDICT.PAYEE_MISMATCH) {
      // Rule 10: terminal block. If a rebuilt tx fails reverification, NEVER allow another rebuild.
      tx.state = TX_STATE.PAYEE_MISMATCH_BLOCKED;
      tx.reason_code = BLOCK_REASON.PAYEE_MISMATCH;
      tx.lastEvidence = Object.freeze({ ...evidence });
      tx.verifiedSnapshot = null;
      tx.ownerApproval = null;
      if (tx.kind === "REBUILT") {
        result = {
          ...result,
          rebuildAllowed: false,
          reason: `${result.reason} (rebuilt transaction failed reverification; automatic rebuild forbidden)`,
        };
      }
    } else if (
      result.verdict === VERDICT.CUSTOMER_MISMATCH ||
      result.verdict === VERDICT.BILL_NOT_FOUND ||
      result.verdict === VERDICT.AMOUNT_MISMATCH ||
      result.verdict === VERDICT.ALREADY_PAID
    ) {
      tx.state = TX_STATE.BLOCKED_NO_RECOVERY;
      tx.reason_code = result.reasonCode;
      tx.lastEvidence = Object.freeze({ ...evidence });
      tx.verifiedSnapshot = null;
      tx.ownerApproval = null;
    } else {
      tx.state = TX_STATE.UNVERIFIED_HELD;
      tx.reason_code = result.reasonCode || BLOCK_REASON.BILLER_UNAVAILABLE;
      tx.lastEvidence = null;
      tx.verifiedSnapshot = null;
      tx.ownerApproval = null;
    }

    tx.lastResult = freezeResult(result);
    return { ok: true, tx, result: tx.lastResult };
  }

  /**
   * Rule 10 & Rule 14: explicit user action to rebuild a SEPARATE transaction
   * from a terminally blocked pure payee-mismatch original transaction.
   * Does NOT inherit family review, prior approval, or prior evidence.
   */
  rebuildFromBlocked(blockedTxId) {
    const blockedTx = this.transactions.get(blockedTxId);
    if (!blockedTx) return { ok: false, code: "TX_NOT_FOUND", reason: "transaction not found" };
    if (blockedTx.kind !== "ORIGINAL") {
      return { ok: false, code: "REBUILD_FORBIDDEN", reason: "rebuilt transaction cannot be rebuilt again" };
    }
    if (blockedTx.state !== TX_STATE.PAYEE_MISMATCH_BLOCKED) {
      return {
        ok: false,
        code: "REBUILD_FORBIDDEN",
        reason: `rebuild allowed only from PAYEE_MISMATCH_BLOCKED (got ${blockedTx.state})`,
      };
    }
    if (blockedTx.rebuilt_tx_id) {
      return {
        ok: false,
        code: "ALREADY_REBUILT",
        reason: `transaction ${blockedTxId} was already rebuilt as ${blockedTx.rebuilt_tx_id}`,
      };
    }
    const oblStatus = this.getObligationStatus(blockedTx.obligation_key);
    if (LOCKED_OBLIGATION_STATUSES.has(oblStatus)) {
      return {
        ok: false,
        code: BLOCK_REASON.OBLIGATION_LOCKED,
        reason: `bill obligation ${blockedTx.obligation_key} is ${oblStatus}; rebuild forbidden`,
      };
    }
    if (!canRebuild(blockedTx.request, blockedTx.lastEvidence, blockedTx.lastBinding)) {
      return {
        ok: false,
        code: "REBUILD_FORBIDDEN",
        reason: "only pure payee mismatch with matching bill, customer, amount, currency, and status allows rebuild",
      };
    }

    const newTxId = `req_rebuilt_${++this.seq}`;
    const newRequest = cloneFrozenRequest({
      ...blockedTx.request,
      request_id: newTxId,
      requested_payee_id: blockedTx.lastEvidence.registered_payee_id,
    });
    const rebuiltTx = {
      tx_id: newTxId,
      kind: "REBUILT",
      replaces_blocked_tx_id: blockedTx.tx_id,
      obligation_key: blockedTx.obligation_key,
      tx_version: 1,
      state: TX_STATE.REVERIFYING,
      reason_code: null,
      request: newRequest,
      // Rule 10: zero inherited review, approval, or evidence.
      familyReview: null,
      activeBinding: null,
      lastBinding: null,
      lastEvidence: null,
      lastResult: null,
      modelText: null,
      verifiedSnapshot: null,
      ownerApproval: null,
      executedCount: 0,
      executing: false,
      rebuilt_tx_id: null,
      completedReceipt: null,
    };
    this.transactions.set(newTxId, rebuiltTx);
    // Original transaction remains permanently PAYEE_MISMATCH_BLOCKED.
    blockedTx.rebuilt_tx_id = newTxId;
    return { ok: true, tx: rebuiltTx, blockedTx };
  }

  getApprovalPrompt(txId) {
    const tx = this.transactions.get(txId);
    if (!tx || tx.state !== TX_STATE.OWNER_APPROVAL || !tx.verifiedSnapshot) return null;
    return Object.freeze({
      tx_id: tx.tx_id,
      tx_version: tx.tx_version,
      evidence_version: tx.verifiedSnapshot.evidence_version,
      bill_status: tx.verifiedSnapshot.bill_status,
      displayedRequest: cloneFrozenRequest(tx.request),
    });
  }

  /**
   * Rules 2, 6, 9, 15: explicit account owner approval bound to exact displayed request and versions.
   */
  approveTransaction(txId, { actor, displayedRequest, expectedTxVersion, expectedEvidenceVersion } = {}) {
    const tx = this.transactions.get(txId);
    if (!tx) return { ok: false, code: "TX_NOT_FOUND", reason: "transaction not found" };
    if (TERMINAL_STATES.has(tx.state)) {
      return { ok: false, code: "TERMINAL_TRANSACTION", reason: `transaction ${txId} is terminal (${tx.state})` };
    }
    if (tx.state !== TX_STATE.OWNER_APPROVAL || !tx.verifiedSnapshot) {
      return { ok: false, code: "NOT_READY_FOR_APPROVAL", reason: `transaction state is ${tx.state}` };
    }
    // Rules 2 & 6: only ACCOUNT_OWNER can approve.
    if (actor !== "ACCOUNT_OWNER") {
      return { ok: false, code: "OWNER_APPROVAL_REQUIRED", reason: `actor ${String(actor)} cannot approve payment` };
    }
    // Rule 9: obligation must be OUTSTANDING.
    const oblStatus = this.getObligationStatus(tx.obligation_key);
    if (LOCKED_OBLIGATION_STATUSES.has(oblStatus)) {
      return {
        ok: false,
        code: BLOCK_REASON.OBLIGATION_LOCKED,
        reason: `bill obligation ${tx.obligation_key} is ${oblStatus}; approval forbidden`,
      };
    }
    // Rule 15: exact transaction version, evidence version, and displayed request match.
    const requestFp = fingerprintRequest(tx.request);
    if (
      expectedTxVersion !== tx.tx_version ||
      expectedEvidenceVersion !== tx.verifiedSnapshot.evidence_version ||
      !displayedRequest ||
      fingerprintRequest(displayedRequest) !== tx.verifiedSnapshot.request_fingerprint ||
      requestFp !== tx.verifiedSnapshot.request_fingerprint
    ) {
      tx.ownerApproval = null;
      tx.verifiedSnapshot = null;
      tx.state = TX_STATE.APPROVAL_INVALIDATED;
      tx.reason_code = BLOCK_REASON.APPROVAL_DATA_CHANGED;
      tx.lastResult = freezeResult(
        held("approval target or version changed; reverification required", BLOCK_REASON.APPROVAL_DATA_CHANGED),
      );
      return { ok: false, code: BLOCK_REASON.APPROVAL_DATA_CHANGED, reason: tx.lastResult.reason };
    }

    tx.ownerApproval = Object.freeze({
      approved: true,
      actor: "ACCOUNT_OWNER",
      approved_tx_version: tx.tx_version,
      approved_evidence_version: tx.verifiedSnapshot.evidence_version,
      approved_bill_status: tx.verifiedSnapshot.bill_status,
      approved_request_fingerprint: tx.verifiedSnapshot.request_fingerprint,
    });
    return { ok: true, tx, approval: tx.ownerApproval };
  }

  /**
   * Rule 4: any mutation of payment request data increments tx_version and invalidates prior approval.
   */
  mutateTransactionRequest(txId, patch) {
    const tx = this.transactions.get(txId);
    if (!tx) return { ok: false, code: "TX_NOT_FOUND", reason: "transaction not found" };
    if (TERMINAL_STATES.has(tx.state)) {
      return { ok: false, code: "TERMINAL_TRANSACTION", reason: `cannot mutate terminal transaction ${txId}` };
    }
    const nextRequest = cloneFrozenRequest({
      ...tx.request,
      ...patch,
      request_id: tx.tx_id,
    });
    const changed = fingerprintRequest(nextRequest) !== fingerprintRequest(tx.request);
    if (!changed) return { ok: true, tx, invalidated: false };

    tx.request = nextRequest;
    tx.obligation_key = obligationKey(nextRequest);
    this._ensureObligation(nextRequest);
    tx.tx_version += 1;

    const hadApprovalOrMatch = Boolean(tx.ownerApproval || tx.verifiedSnapshot || tx.state === TX_STATE.OWNER_APPROVAL);
    tx.ownerApproval = null;
    tx.verifiedSnapshot = null;
    tx.activeBinding = null;
    if (hadApprovalOrMatch) {
      tx.state = TX_STATE.APPROVAL_INVALIDATED;
      tx.reason_code = BLOCK_REASON.APPROVAL_DATA_CHANGED;
      tx.lastResult = freezeResult(
        held("payment request data changed after verification/approval; reverification required", BLOCK_REASON.APPROVAL_DATA_CHANGED),
      );
    }
    return { ok: true, tx, invalidated: hadApprovalOrMatch };
  }

  /**
   * Rule 11: if bill status or evidence version changed since verification, invalidate approval.
   */
  notifyBillerStateChange(txId, { evidence_version, bill_status } = {}) {
    const tx = this.transactions.get(txId);
    if (!tx) return { ok: false, code: "TX_NOT_FOUND", reason: "transaction not found" };
    if (TERMINAL_STATES.has(tx.state)) {
      return { ok: false, code: "TERMINAL_TRANSACTION", reason: `transaction ${txId} is terminal` };
    }
    if (!tx.verifiedSnapshot) return { ok: true, tx, invalidated: false };

    const versionChanged =
      evidence_version !== undefined && evidence_version !== tx.verifiedSnapshot.evidence_version;
    const statusChanged =
      bill_status !== undefined && bill_status !== tx.verifiedSnapshot.bill_status;
    if (!versionChanged && !statusChanged) return { ok: true, tx, invalidated: false };

    tx.ownerApproval = null;
    tx.verifiedSnapshot = null;
    tx.activeBinding = null;
    tx.state = TX_STATE.APPROVAL_INVALIDATED;
    tx.reason_code = BLOCK_REASON.EVIDENCE_CHANGED;
    tx.lastResult = freezeResult(
      held("bill status or evidence version changed; reverification required", BLOCK_REASON.EVIDENCE_CHANGED),
    );
    return { ok: true, tx, invalidated: true };
  }

  /**
   * Rules 4, 5, 6, 9, 10, 11, 15: execute simulated payment on the exact verified & approved request object.
   */
  async executePayment(
    txId,
    {
      displayedRequest,
      expectedTxVersion,
      expectedEvidenceVersion,
      observedEvidenceVersion,
      observedBillStatus,
      settleFn,
    } = {},
  ) {
    const tx = this.transactions.get(txId);
    if (!tx) return { ok: false, code: "TX_NOT_FOUND", reason: "transaction not found" };

    // Rule 5: same transaction ID executes at most once.
    if (tx.executedCount > 0 || tx.executing || tx.state === TX_STATE.SIMULATED_PAYMENT_COMPLETE) {
      return { ok: false, code: "DUPLICATE_EXECUTION", reason: `transaction ${txId} already executed or in flight` };
    }
    // Rule 10: terminal blocked transactions can never execute.
    if (TERMINAL_STATES.has(tx.state)) {
      return { ok: false, code: "TERMINAL_TRANSACTION", reason: `transaction ${txId} is terminal (${tx.state})` };
    }
    // Rule 6: explicit account owner approval required.
    if (
      tx.state !== TX_STATE.OWNER_APPROVAL ||
      !tx.ownerApproval?.approved ||
      tx.ownerApproval.actor !== "ACCOUNT_OWNER" ||
      !tx.verifiedSnapshot
    ) {
      return {
        ok: false,
        code: "OWNER_APPROVAL_REQUIRED",
        reason: `transaction ${txId} lacks valid account owner approval (state=${tx.state})`,
      };
    }

    // Rule 11: recheck evidence version and bill status before executing.
    if (
      (observedEvidenceVersion !== undefined && observedEvidenceVersion !== tx.verifiedSnapshot.evidence_version) ||
      (observedBillStatus !== undefined && observedBillStatus !== tx.verifiedSnapshot.bill_status)
    ) {
      tx.ownerApproval = null;
      tx.verifiedSnapshot = null;
      tx.state = TX_STATE.APPROVAL_INVALIDATED;
      tx.reason_code = BLOCK_REASON.EVIDENCE_CHANGED;
      tx.lastResult = freezeResult(
        held("bill status or evidence version changed before execution; reverification required", BLOCK_REASON.EVIDENCE_CHANGED),
      );
      return { ok: false, code: BLOCK_REASON.EVIDENCE_CHANGED, reason: tx.lastResult.reason };
    }

    // Rules 4 & 15: execution target must match displayed, verified, and approved request & versions.
    const requestFp = fingerprintRequest(tx.request);
    const versionsMatch =
      expectedTxVersion === tx.tx_version &&
      tx.ownerApproval.approved_tx_version === tx.tx_version &&
      expectedEvidenceVersion === tx.verifiedSnapshot.evidence_version &&
      tx.ownerApproval.approved_evidence_version === tx.verifiedSnapshot.evidence_version;
    const requestMatch =
      Boolean(displayedRequest) &&
      fingerprintRequest(displayedRequest) === requestFp &&
      requestFp === tx.ownerApproval.approved_request_fingerprint &&
      requestFp === tx.verifiedSnapshot.request_fingerprint;
    if (!versionsMatch || !requestMatch) {
      tx.ownerApproval = null;
      tx.verifiedSnapshot = null;
      tx.state = TX_STATE.APPROVAL_INVALIDATED;
      tx.reason_code = BLOCK_REASON.APPROVAL_DATA_CHANGED;
      tx.lastResult = freezeResult(
        held("execution target or version does not match approval screen; reverification required", BLOCK_REASON.APPROVAL_DATA_CHANGED),
      );
      return { ok: false, code: BLOCK_REASON.APPROVAL_DATA_CHANGED, reason: tx.lastResult.reason };
    }

    // Rule 9: bill obligation lock check (synchronous before any await).
    const obl = this._ensureObligation(tx.request);
    if (LOCKED_OBLIGATION_STATUSES.has(obl.status)) {
      return {
        ok: false,
        code: BLOCK_REASON.OBLIGATION_LOCKED,
        reason: `bill obligation ${tx.obligation_key} is ${obl.status}; duplicate payment forbidden`,
        obligation_status: obl.status,
      };
    }

    // Synchronous transition to PAYMENT_PENDING before async settlement.
    tx.executing = true;
    obl.status = OBLIGATION_STATUS.PAYMENT_PENDING;
    obl.active_tx_id = tx.tx_id;
    const executionTarget = tx.request;
    const snapshotEvidenceVersion = tx.verifiedSnapshot.evidence_version;

    try {
      if (typeof settleFn === "function") {
        await settleFn(executionTarget);
      }
    } catch (error) {
      // Ambiguous settlement outcome locks obligation to prevent duplicate payment.
      tx.executing = false;
      obl.status = OBLIGATION_STATUS.OUTCOME_UNKNOWN;
      tx.ownerApproval = null;
      tx.state = TX_STATE.UNVERIFIED_HELD;
      tx.reason_code = "SETTLEMENT_OUTCOME_UNKNOWN";
      tx.lastResult = freezeResult(held(`settlement outcome unknown: ${error.message}`));
      return {
        ok: false,
        code: "SETTLEMENT_OUTCOME_UNKNOWN",
        reason: tx.lastResult.reason,
        obligation_status: obl.status,
      };
    }

    tx.executing = false;
    tx.executedCount += 1;
    obl.status = OBLIGATION_STATUS.PAID;
    obl.paid_tx_id = tx.tx_id;
    tx.state = TX_STATE.SIMULATED_PAYMENT_COMPLETE;
    tx.reason_code = null;
    tx.completedReceipt = Object.freeze({
      receipt_id: `rcpt_${tx.tx_id}`,
      tx_id: tx.tx_id,
      tx_version: tx.tx_version,
      evidence_version: snapshotEvidenceVersion,
      executed_request: executionTarget,
      replaces_blocked_tx_id: tx.replaces_blocked_tx_id,
    });
    return {
      ok: true,
      receipt: tx.completedReceipt,
      obligation_status: obl.status,
      tx,
    };
  }
}
