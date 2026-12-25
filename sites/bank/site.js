import { PAYMENT_REQUEST } from "./app.js";
import {
  evaluate,
  payeeSuffix,
  PaymentLedger,
  TERMINAL_STATES,
  TX_STATE,
  OBLIGATION_STATUS,
  VERDICT,
} from "./policy.js";

// BillerEcho Gate 2 page. The deterministic verdict and simulated payment ledger
// depend ONLY on structured evidence arriving as sly_data (private context) from
// the Demo Utility Co. network. Model text and family review opinions are displayed
// for transparency and are never policy or approval inputs.
const ledger = new PaymentLedger();
const origCreate = ledger.createOriginalTransaction(PAYMENT_REQUEST, {
  familyReview: {
    reviewer: "Family member",
    comment: "This looks like our usual bill.",
  },
});
if (!origCreate.ok) {
  throw new Error(`Failed to initialize original transaction: ${origCreate.reason}`);
}

const state = {
  engine: null,
  current: null, // {binding, evidence, result, modelText}
  counter: 0,
  lastConsentDecision: null,
  renderedApproval: null, // exact prompt displayed on #approval-panel (Rule 15)
};

function formatAmount(cents, currency = "USD") {
  const value = (cents / 100).toFixed(2);
  return currency === "USD" ? `$${value}` : `${value} ${currency}`;
}

function maskEvidenceForDisplay(evidence) {
  if (!evidence) return null;
  return {
    bill_ref: evidence.bill_ref,
    amount_cents: evidence.amount_cents,
    currency: evidence.currency,
    bill_status: evidence.bill_status,
    customer_binding: evidence.customer_binding,
    registered_payee_suffix: payeeSuffix(evidence.registered_payee_id),
    evidence_version: evidence.evidence_version,
    request_id: evidence.request_id,
    verification_id: evidence.verification_id,
  };
}

function renderVerdict() {
  const out = document.querySelector("#verdict");
  if (!state.current) {
    out.textContent = "No verification yet. The partner site has not been contacted.";
    return;
  }
  const { binding, evidence, result, modelText } = state.current;
  out.textContent = JSON.stringify(
    {
      verdict: result.verdict,
      paymentAllowed: result.paymentAllowed,
      rebuildAllowed: result.rebuildAllowed,
      reason: result.reason,
      binding,
      evidence: maskEvidenceForDisplay(evidence),
      modelTextNotUsedByPolicy: modelText || null,
    },
    null,
    2,
  );
}

function getRebuiltTx() {
  const orig = ledger.getTransaction(PAYMENT_REQUEST.request_id);
  return orig?.rebuilt_tx_id ? ledger.getTransaction(orig.rebuilt_tx_id) : null;
}

function renderLedger() {
  const oblBadge = document.querySelector("#obligation-status");
  const oblStatus = ledger.getObligationStatus(PAYMENT_REQUEST);
  if (oblBadge) oblBadge.textContent = oblStatus;

  const verifyBtn = document.querySelector("#verify");
  const origTx = ledger.getTransaction(PAYMENT_REQUEST.request_id);
  const canVerifyOrig =
    Boolean(state.engine) &&
    origTx &&
    !TERMINAL_STATES.has(origTx.state) &&
    oblStatus === OBLIGATION_STATUS.OUTSTANDING;
  if (verifyBtn) verifyBtn.disabled = !canVerifyOrig;

  const container = document.querySelector("#ledger-view");
  if (!container) return;
  container.replaceChildren();

  for (const tx of ledger.listTransactions()) {
    const card = document.createElement("div");
    card.className = "tx-card";
    card.setAttribute("data-tx-card", tx.tx_id);
    card.setAttribute("data-state", tx.state);

    const title = document.createElement("h3");
    title.textContent =
      tx.kind === "ORIGINAL"
        ? `Original transaction: ${tx.tx_id}`
        : `Rebuilt transaction: ${tx.tx_id} (replaces ${tx.replaces_blocked_tx_id})`;
    card.appendChild(title);

    const meta = document.createElement("div");
    meta.className = "tx-meta";
    const lines = [
      `state: ${tx.state}`,
      `tx_version: ${tx.tx_version}`,
      `bill: ${tx.request.bill_ref} | amount: ${formatAmount(tx.request.amount_cents, tx.request.currency)}`,
      `requested_payee_suffix: ${payeeSuffix(tx.request.requested_payee_id)}`,
    ];
    if (tx.lastEvidence) {
      lines.push(
        `registered_payee_suffix: ${payeeSuffix(tx.lastEvidence.registered_payee_id)} (evidence v${tx.lastEvidence.evidence_version})`,
      );
    }
    if (tx.reason_code) lines.push(`reason_code: ${tx.reason_code}`);
    if (tx.familyReview) {
      lines.push(
        `family_review (advisory only, cannot bypass block): "${tx.familyReview.comment}"`,
      );
    } else if (tx.kind === "REBUILT") {
      lines.push("family_review: none (prior review NOT inherited)");
    }
    lines.push(
      `owner_approval: ${
        tx.ownerApproval
          ? `approved by ${tx.ownerApproval.actor} (tx v${tx.ownerApproval.approved_tx_version}, evidence v${tx.ownerApproval.approved_evidence_version})`
          : "none"
      }`,
    );
    if (tx.rebuilt_tx_id) {
      lines.push(`rebuilt_as: ${tx.rebuilt_tx_id} (this original stays permanently blocked)`);
    }
    if (tx.completedReceipt) {
      lines.push(
        `receipt: ${tx.completedReceipt.receipt_id} (simulated payment complete, payee ${payeeSuffix(tx.completedReceipt.executed_request.requested_payee_id)})`,
      );
    }
    meta.textContent = lines.join("\n");
    card.appendChild(meta);

    const actions = document.createElement("div");
    if (
      tx.kind === "ORIGINAL" &&
      tx.state === TX_STATE.PAYEE_MISMATCH_BLOCKED &&
      !tx.rebuilt_tx_id &&
      oblStatus === OBLIGATION_STATUS.OUTSTANDING
    ) {
      const rebuildBtn = document.createElement("button");
      rebuildBtn.id = "rebuild-tx";
      rebuildBtn.textContent = "Rebuild separate payment with registered payee";
      rebuildBtn.addEventListener("click", () => {
        rebuildTransaction(tx.tx_id);
      });
      actions.appendChild(rebuildBtn);
    }
    if (
      tx.kind === "REBUILT" &&
      !TERMINAL_STATES.has(tx.state) &&
      tx.state !== TX_STATE.OWNER_APPROVAL &&
      oblStatus === OBLIGATION_STATUS.OUTSTANDING
    ) {
      const reverifyBtn = document.createElement("button");
      reverifyBtn.id = "reverify-tx";
      reverifyBtn.textContent = "Reverify rebuilt transaction with Demo Utility Co.";
      reverifyBtn.disabled = !state.engine;
      reverifyBtn.addEventListener("click", () => {
        verifyTransaction(tx.tx_id).catch((err) => console.error(err));
      });
      actions.appendChild(reverifyBtn);
    }
    if (actions.childNodes.length > 0) card.appendChild(actions);
    container.appendChild(card);
  }

  // Approval panel: shown ONLY for a transaction in OWNER_APPROVAL while obligation is OUTSTANDING.
  const approvalPanel = document.querySelector("#approval-panel");
  if (!approvalPanel) return;
  const readyTx = ledger
    .listTransactions()
    .find(
      (tx) =>
        tx.state === TX_STATE.OWNER_APPROVAL && oblStatus === OBLIGATION_STATUS.OUTSTANDING,
    );
  const prompt = readyTx ? ledger.getApprovalPrompt(readyTx.tx_id) : null;
  if (!readyTx || !prompt) {
    state.renderedApproval = null;
    approvalPanel.hidden = true;
    approvalPanel.replaceChildren();
    return;
  }

  state.renderedApproval = prompt;
  approvalPanel.hidden = false;
  approvalPanel.setAttribute("data-tx-id", prompt.tx_id);
  approvalPanel.setAttribute("data-tx-version", String(prompt.tx_version));
  approvalPanel.setAttribute("data-evidence-version", String(prompt.evidence_version));
  approvalPanel.setAttribute("data-bill-ref", prompt.displayedRequest.bill_ref);
  approvalPanel.setAttribute("data-amount-cents", String(prompt.displayedRequest.amount_cents));
  approvalPanel.setAttribute("data-currency", prompt.displayedRequest.currency);
  approvalPanel.replaceChildren();

  const heading = document.createElement("h3");
  heading.textContent = `Owner approval required: ${prompt.tx_id}`;
  approvalPanel.appendChild(heading);

  const summary = document.createElement("div");
  summary.className = "tx-meta";
  summary.textContent = [
    `tx_id: ${prompt.tx_id} (v${prompt.tx_version})`,
    `evidence_version: ${prompt.evidence_version} (bill_status: ${prompt.bill_status})`,
    `bill_ref: ${prompt.displayedRequest.bill_ref}`,
    `amount: ${formatAmount(prompt.displayedRequest.amount_cents, prompt.displayedRequest.currency)}`,
    `payee_suffix: ${payeeSuffix(prompt.displayedRequest.requested_payee_id)}`,
  ].join("\n");
  approvalPanel.appendChild(summary);

  const approveBtn = document.createElement("button");
  approveBtn.id = "approve-owner";
  approveBtn.textContent = "Approve as account owner";
  approveBtn.disabled = Boolean(readyTx.ownerApproval?.approved);
  approveBtn.addEventListener("click", () => {
    approveTransaction(prompt.tx_id, "ACCOUNT_OWNER", prompt);
  });
  approvalPanel.appendChild(approveBtn);

  const execBtn = document.createElement("button");
  execBtn.id = "execute-payment";
  execBtn.textContent = "Execute simulated payment";
  execBtn.disabled = !readyTx.ownerApproval?.approved;
  execBtn.addEventListener("click", () => {
    executeTransaction(prompt.tx_id, prompt).catch((err) => console.error(err));
  });
  approvalPanel.appendChild(execBtn);
}

function render() {
  renderVerdict();
  renderLedger();
}

async function runPartnerTurn(binding, requestObj) {
  state.lastConsentDecision = null;
  const result = await state.engine.runTurn(
    "Verify this payment request with Demo Utility Co. before any approval: " +
      `bill ${requestObj.bill_ref}, amount ${formatAmount(requestObj.amount_cents, requestObj.currency)}, ` +
      `requested payee suffix ${payeeSuffix(requestObj.requested_payee_id)}. ` +
      "Ask the Demo Utility Co. network to check its registered record.",
    { slyData: { verification_binding: binding } },
  );
  return result;
}

async function verifyTransaction(txId) {
  const tx = ledger.getTransaction(txId);
  if (!tx) return { ok: false, code: "TX_NOT_FOUND", reason: "transaction not found" };
  const started = ledger.beginVerification(txId);
  if (!started.ok) {
    render();
    return started;
  }
  const { binding } = started;
  // Invalidate any prior evidence before lookup starts (fail closed).
  state.current = {
    binding,
    evidence: null,
    result: tx.lastResult,
    modelText: null,
  };
  render();

  let result;
  try {
    result = await runPartnerTurn(binding, tx.request);
  } catch (error) {
    const failed = ledger.recordLookupFailure(txId, `verification failed: ${error.message}`);
    state.current = {
      binding,
      evidence: null,
      result: failed.result,
      modelText: null,
    };
    render();
    return state.current;
  }

  if (state.lastConsentDecision === "decline") {
    const denied = ledger.recordConsentDenied(txId);
    state.current = {
      binding,
      evidence: null,
      result: denied.result,
      modelText: result.text || null,
    };
    render();
    return state.current;
  }

  // Evidence is accepted only from this turn's sly_data and only if bound to this
  // attempt. The runtime keeps sly_data across turns, so a stale copy can ride
  // along after a failed lookup; evaluate() rejects it on binding mismatch.
  const evidence = result.slyData?.bill_evidence || null;
  const applied = ledger.applyVerificationEvidence(txId, evidence, {
    modelText: result.text || null,
  });
  state.current = {
    binding,
    evidence: applied.tx?.lastEvidence || evidence,
    result: applied.result,
    modelText: result.text || null,
  };
  render();
  return state.current;
}

// Isolated Gate 1 diagnostic probe for when the original ledger transaction is
// already terminal. Never mutates or reopens any transaction in the ledger.
async function runDiagnosticProbe() {
  const verification_id = `ver_probe_${Date.now().toString(36)}_${++state.counter}`;
  const binding = { request_id: PAYMENT_REQUEST.request_id, verification_id };
  state.current = {
    binding,
    evidence: null,
    result: {
      verdict: VERDICT.UNVERIFIED,
      paymentAllowed: false,
      rebuildAllowed: false,
      reason: "verification in progress; prior evidence invalidated",
    },
    modelText: null,
  };
  render();
  let result;
  try {
    result = await runPartnerTurn(binding, PAYMENT_REQUEST);
  } catch (error) {
    state.current = {
      binding,
      evidence: null,
      result: {
        verdict: VERDICT.UNVERIFIED,
        paymentAllowed: false,
        rebuildAllowed: false,
        reason: `verification failed: ${error.message}`,
      },
      modelText: null,
    };
    render();
    return state.current;
  }
  const evidence = result.slyData?.bill_evidence || null;
  const verdict = evaluate(PAYMENT_REQUEST, evidence, binding);
  state.current = { binding, evidence, result: verdict, modelText: result.text || null };
  render();
  return state.current;
}

// Gate 1 compatibility wrapper: drives the ledger while req_demo_1 is non-terminal;
// falls back to a read-only diagnostic probe once req_demo_1 is terminal so the
// ledger record itself stays permanently immutable.
async function verify() {
  const origTx = ledger.getTransaction(PAYMENT_REQUEST.request_id);
  if (origTx && !TERMINAL_STATES.has(origTx.state)) {
    return verifyTransaction(origTx.tx_id);
  }
  return runDiagnosticProbe();
}

function rebuildTransaction(blockedTxId = PAYMENT_REQUEST.request_id) {
  const res = ledger.rebuildFromBlocked(blockedTxId);
  render();
  return res;
}

function approveTransaction(txId, actor = "ACCOUNT_OWNER", prompt = state.renderedApproval) {
  const res = ledger.approveTransaction(txId, {
    actor,
    displayedRequest: prompt?.displayedRequest,
    expectedTxVersion: prompt?.tx_version,
    expectedEvidenceVersion: prompt?.evidence_version,
  });
  render();
  return res;
}

async function executeTransaction(txId, prompt = state.renderedApproval, opts = {}) {
  const res = await ledger.executePayment(txId, {
    displayedRequest: prompt?.displayedRequest,
    expectedTxVersion: prompt?.tx_version,
    expectedEvidenceVersion: prompt?.evidence_version,
    observedEvidenceVersion: opts.observedEvidenceVersion,
    observedBillStatus: opts.observedBillStatus,
    settleFn: opts.settleFn,
  });
  render();
  return res;
}

async function start() {
  const status = document.querySelector("#assistant-status");
  const siteBase = new URL("./", import.meta.url).href;
  try {
    const { boot } = await import("./runtime/index.js");
    const booted = await boot("#agent-app", {
      originUrl: siteBase,
      sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
    });
    state.engine = booted.engine;
    const defaultConsent = booted.engine.onConsent;
    booted.engine.onConsent = async (info) => {
      const answerPromise = defaultConsent(info);
      const card = document.querySelector("#ns-msgs .ns-consent");
      const title = card?.querySelector(".ns-consent-title");
      if (card && title) {
        card.setAttribute("role", "group");
        card.setAttribute("aria-label", title.textContent);
        title.tabIndex = -1;
        title.focus();
      }
      const decision = await answerPromise;
      state.lastConsentDecision =
        decision === "allow" || decision === "always" ? decision : "decline";
      return decision;
    };
    status.textContent = "Assistant connected. Add your AI provider key below, then verify.";
    render();
  } catch (error) {
    status.textContent = "The assistant could not load. Verification is unavailable (fail closed).";
    console.error("Assistant startup failed", error);
    render();
  }
}

document.querySelector("#verify").addEventListener("click", () => {
  verifyTransaction(PAYMENT_REQUEST.request_id).catch((error) => console.error(error));
});

// Exposed for automated browser checks (Gate 1 & Gate 2).
window.__billerecho = {
  state,
  ledger,
  verify,
  verifyTransaction,
  rebuildTransaction,
  approveTransaction,
  executeTransaction,
  getRebuiltTx,
  render,
  request: PAYMENT_REQUEST,
};

await start();
