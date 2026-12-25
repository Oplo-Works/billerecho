import { App, PAYMENT_REQUEST, SCENARIOS } from "./app.js";
import { LlmClient } from "./runtime/llm.js";
import {
  evaluate,
  payeeSuffix,
  PaymentLedger,
  TERMINAL_STATES,
  TX_STATE,
  OBLIGATION_STATUS,
  VERDICT,
} from "./policy.js";

// BillerEcho Gate 3 page. Combines the deterministic Gate 2 payment ledger with
// the 60-second judge experience, Zero-Key live cross-origin mode, enriched
// consent disclosure, read-only family review, collapsible evidence panel,
// side-by-side receipt, reset, and 3 single-biller manual judge tests.
const UTILITY_ORIGIN = "__UTILITY_ORIGIN__";
const SYNTHETIC_LINK_TOKEN = "syn_link_acct_parent_01";

let ledger = new PaymentLedger();

const state = {
  engine: null,
  current: null, // {binding, evidence, result, modelText}
  activeScenarioId: "default_mismatch",
  activeRequest: PAYMENT_REQUEST,
  simulateOutageNext: false,
  zeroKeyTurnActive: false,
  forceZeroKeyNext: false,
  forceZeroKeyActive: false,
  postConsentTimeoutMs: 45000,
  activeTurnWatchdog: null,
  uiTriggeredTurn: false,
  counter: 0,
  resubmitSeq: 0,
  lastConsentDecision: null,
  lastConsentDisclosure: null,
  renderedApproval: null, // exact prompt displayed on #approval-panel (Rule 15)
  duplicateMessage: null,
};

function formatAmount(cents, currency = "USD") {
  const value = (cents / 100).toFixed(2);
  return currency === "USD" ? `$${value}` : `${value} ${currency}`;
}

function activeScenario() {
  return SCENARIOS[state.activeScenarioId] || SCENARIOS.default_mismatch;
}

function getActiveOrigTx() {
  return ledger.getTransaction(state.activeRequest.request_id);
}

function getRebuiltTx() {
  const orig = getActiveOrigTx();
  return orig?.rebuilt_tx_id ? ledger.getTransaction(orig.rebuilt_tx_id) : null;
}

function initLedgerForScenario(scenarioId, { preserveSlyData = false } = {}) {
  const scenario = SCENARIOS[scenarioId] || SCENARIOS.default_mismatch;
  state.activeScenarioId = scenario.id;
  state.activeRequest = scenario.request;
  state.current = null;
  state.renderedApproval = null;
  state.lastConsentDecision = null;
  state.lastConsentDisclosure = null;
  state.duplicateMessage = null;
  ledger = new PaymentLedger();
  const created = ledger.createOriginalTransaction(scenario.request, {
    familyReview: scenario.familyReview,
  });
  if (!created.ok) {
    throw new Error(`Failed to initialize transaction: ${created.reason}`);
  }
  if (!preserveSlyData && state.engine) {
    state.engine.resetHistory();
    state.engine.consent?.clear?.();
  }
}

initLedgerForScenario("default_mismatch");

// Dynamic state reader for website_get_payment_request (masked suffixes only).
App.setStateReader(() => {
  const orig = getActiveOrigTx();
  const oblStatus = ledger.getObligationStatus(state.activeRequest);
  return {
    biller: "Demo Utility Co.",
    bill_ref: state.activeRequest.bill_ref,
    amount: formatAmount(state.activeRequest.amount_cents, state.activeRequest.currency),
    requested_payee_suffix: payeeSuffix(state.activeRequest.requested_payee_id),
    ledger_state: orig?.state || TX_STATE.CONSENT_REQUIRED,
    obligation_status: oblStatus,
    utility_page: `${UTILITY_ORIGIN}/`,
    note: "Fictional institutions. Synthetic records. Simulated payments.",
  };
});

async function hashPayeeId(payeeId) {
  try {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(payeeId || "")));
    const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
    return `sha256:${hex.slice(0, 16)}`;
  } catch {
    return "sha256:unavailable";
  }
}

// --- Zero-Key Deterministic Mode (live cross-origin tool loop, NO AI model) ---
// Strictly scoped: activates ONLY when the visitor clicks a page verification
// button AND either no API key is configured OR the visitor explicitly clicked
// the Zero-Key fallback button after a held turn. Normal BYOK turns, conformance
// checks, and scripted test routers always run originalLlmChat untouched.
const originalLlmChat = LlmClient.prototype.chat;
LlmClient.prototype.chat = async function patchedZeroKeyChat(params) {
  if (!state.zeroKeyTurnActive || (this.apiKey && !state.forceZeroKeyActive)) {
    return originalLlmChat.call(this, params);
  }
  const { messages = [], tools = [], origin, parentSpan, onContentDelta } = params || {};
  const toolNames = (tools || []).map((t) => t?.function?.name).filter(Boolean);
  const called = new Set(messages.filter((m) => m?.role === "tool" && m.name).map((m) => m.name));
  const span = this.trace?.start("model_call", {
    parent: parentSpan,
    origin,
    model: "zero-key-deterministic",
    mock: true,
    routerHost: "local-deterministic",
    endpoint: "zero-key://deterministic",
    keySource: "none (Zero-Key Deterministic Mode)",
    toolNames,
  });

  const makeToolCall = (name, args, idSuffix) => ({
    content: "",
    toolCalls: [
      {
        id: `zk_${idSuffix}_${Date.now().toString(36)}`,
        type: "function",
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
    finishReason: "tool_calls",
    usage: null,
    model: "zero-key-deterministic",
  });

  let reply = null;
  if (toolNames.includes("website_verify_bill")) {
    // Partner utility agent side
    if (!called.has("website_verify_bill")) {
      const lastUser = [...messages].reverse().find((m) => m?.role === "user")?.content || "";
      const m = String(lastUser).match(/DU-\d+/);
      const billRef = m ? m[0] : state.activeRequest.bill_ref;
      reply = makeToolCall("website_verify_bill", { bill_ref: billRef }, "verify_bill");
    } else {
      reply = {
        content: "[Zero-Key Deterministic Mode — no AI model active] verify_bill executed on Demo Utility Co. origin. Structured evidence returned as private sly_data.",
        toolCalls: [],
        finishReason: "stop",
        usage: null,
        model: "zero-key-deterministic",
      };
    }
  } else {
    // Bank agent side
    const partnerTool = (tools || []).find((t) =>
      String(t?.function?.description || "").startsWith("Hand off to the ")
      || String(t?.function?.name || "").includes("demo_utility"),
    )?.function?.name;
    if (toolNames.includes("website_get_payment_request") && !called.has("website_get_payment_request")) {
      reply = makeToolCall("website_get_payment_request", {}, "get_req");
    } else if (partnerTool && !called.has(partnerTool)) {
      reply = makeToolCall(
        partnerTool,
        { request: `Check bill ${state.activeRequest.bill_ref} against your registered record.` },
        "handoff",
      );
    } else {
      reply = {
        content: "[Zero-Key Deterministic Mode — no AI model active] Live cross-site check executed via Demo Utility Co. agent network; structured evidence delivered via private sly_data to deterministic policy code.",
        toolCalls: [],
        finishReason: "stop",
        usage: null,
        model: "zero-key-deterministic",
      };
    }
  }

  if (reply.content) {
    onContentDelta?.(reply.content);
    this.trace?.update(span, { streamChunk: reply.content });
  }
  this.trace?.end(span, {
    finishReason: reply.finishReason,
    contentChars: reply.content.length,
    toolCalls: reply.toolCalls.map((t) => t.function.name),
    usage: null,
    mock: true,
    verifiedReal: false,
    respModel: reply.model,
    routeKind: "zero-key-deterministic",
  });
  return reply;
};

// --- Rendering helpers -------------------------------------------------------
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

function renderModeBanner() {
  const banner = document.querySelector("#execution-mode-banner");
  if (!banner) return;
  const hasKey = Boolean(state.engine?.byokKey);
  banner.classList.toggle("byok", hasKey);
  if (hasKey) {
    banner.innerHTML =
      "<b>BYOK Live Agent Mode</b> — Your configured AI model interprets requests and calls tools; your key goes browser → provider only. Deterministic policy code still decides every verdict.";
  } else {
    banner.innerHTML =
      "<b>Zero-Key Deterministic Mode (No AI Model Active)</b> — Real live cross-origin calls, consent gate, private <code>sly_data</code> transport, and deterministic policy code execute without an API key.";
  }
}

function renderHeaderAndB2A() {
  const req = state.activeRequest;
  const scenario = activeScenario();
  const amountText = formatAmount(req.amount_cents, req.currency);
  const reqSuffix = payeeSuffix(req.requested_payee_id);

  const reqBillEl = document.querySelector("#b2a-req-bill");
  const reqAmtEl = document.querySelector("#b2a-req-amount");
  const reqPayeeEl = document.querySelector("#b2a-req-payee");
  if (reqBillEl) reqBillEl.textContent = req.bill_ref;
  if (reqAmtEl) reqAmtEl.textContent = amountText;
  if (reqPayeeEl) reqPayeeEl.textContent = reqSuffix;

  const offStatusEl = document.querySelector("#b2a-official-status");
  const offPayeeEl = document.querySelector("#b2a-official-payee");
  const ev = state.current?.evidence;
  if (offStatusEl && offPayeeEl) {
    if (ev && ev.verification_id === state.current?.binding?.verification_id) {
      offStatusEl.textContent = `Returned live via sly_data (bill_status: ${ev.bill_status}, customer_binding: ${ev.customer_binding})`;
      offPayeeEl.textContent = payeeSuffix(ev.registered_payee_id);
    } else if (state.current?.result?.verdict === VERDICT.UNVERIFIED && state.current?.binding?.verification_id) {
      offStatusEl.textContent = "Unverified / held (no fresh bound record accepted)";
      offPayeeEl.textContent = "not accepted";
    } else {
      offStatusEl.textContent = "Checked live via private sly_data after consent";
      offPayeeEl.textContent = "awaiting consent";
    }
  }

  const scenDesc = document.querySelector("#scenario-desc");
  if (scenDesc) {
    scenDesc.textContent = state.simulateOutageNext
      ? `Active: Manual Test 2 — External Lookup Failure (${req.bill_ref}). Next verification will simulate a biller outage; stale sly_data must NOT allow payment.`
      : `Active: ${scenario.label}. ${scenario.expectedSummary}`;
  }

  const reqSummary = document.querySelector("#request-summary");
  if (reqSummary) {
    reqSummary.innerHTML = `Demo Utility Co. bill <b>${req.bill_ref}</b>, <b>${amountText}</b>, requested payee <b>${reqSuffix}</b>.`;
  }

  const famCard = document.querySelector("#family-review-card");
  const famText = document.querySelector("#family-review-text");
  if (famCard && famText) {
    if (scenario.familyReview) {
      famCard.hidden = false;
      famText.textContent = `Family review opinion: "${scenario.familyReview.comment}"`;
    } else {
      famCard.hidden = true;
    }
  }

  // Highlight active scenario button
  document.querySelectorAll("#judge-tests-panel button").forEach((b) => b.classList.remove("active-scenario"));
  if (state.simulateOutageNext) {
    document.querySelector("#manual-test-outage")?.classList.add("active-scenario");
  } else if (state.activeScenarioId === "default_mismatch") {
    document.querySelector("#scenario-default")?.classList.add("active-scenario");
  } else if (state.activeScenarioId === "payee_match") {
    document.querySelector("#manual-test-payee-match")?.classList.add("active-scenario");
  } else if (state.activeScenarioId === "already_paid") {
    document.querySelector("#manual-test-duplicate")?.classList.add("active-scenario");
  }

  const dupBanner = document.querySelector("#duplicate-rejection-banner");
  if (dupBanner) {
    if (state.duplicateMessage) {
      dupBanner.hidden = false;
      dupBanner.textContent = state.duplicateMessage;
    } else {
      dupBanner.hidden = true;
      dupBanner.textContent = "";
    }
  }
}

function renderStepRail() {
  const orig = getActiveOrigTx();
  const reb = getRebuiltTx();
  const complete = orig?.state === TX_STATE.SIMULATED_PAYMENT_COMPLETE
    || reb?.state === TX_STATE.SIMULATED_PAYMENT_COMPLETE;
  const stepStates = { 1: "done", 2: "pending", 3: "pending", 4: "pending", 5: "pending", 6: "pending" };

  if (!orig || orig.state === TX_STATE.CONSENT_REQUIRED) {
    stepStates[1] = "active";
  } else if (orig.state === TX_STATE.VERIFYING_WITH_BILLER) {
    stepStates[2] = "active";
  } else if (orig.state === TX_STATE.UNVERIFIED_HELD) {
    stepStates[2] = "blocked";
  } else if (orig.state === TX_STATE.PAYEE_MISMATCH_BLOCKED) {
    stepStates[2] = "done";
    stepStates[3] = "blocked";
    if (!reb) {
      stepStates[4] = "active";
    } else if (reb.state === TX_STATE.REVERIFYING || reb.state === TX_STATE.UNVERIFIED_HELD) {
      stepStates[4] = "active";
    } else if (reb.state === TX_STATE.OWNER_APPROVAL) {
      stepStates[4] = "done";
      stepStates[5] = "active";
    } else if (reb.state === TX_STATE.SIMULATED_PAYMENT_COMPLETE) {
      stepStates[4] = "done";
      stepStates[5] = "done";
      stepStates[6] = "done";
    } else if (reb.state === TX_STATE.PAYEE_MISMATCH_BLOCKED || reb.state === TX_STATE.BLOCKED_NO_RECOVERY) {
      stepStates[4] = "blocked";
    }
  } else if (orig.state === TX_STATE.BLOCKED_NO_RECOVERY) {
    stepStates[2] = "done";
    stepStates[3] = "blocked";
  } else if (orig.state === TX_STATE.OWNER_APPROVAL) {
    stepStates[2] = "done";
    stepStates[3] = "done";
    stepStates[4] = "done";
    stepStates[5] = "active";
  } else if (complete) {
    stepStates[2] = "done";
    stepStates[3] = "done";
    stepStates[4] = "done";
    stepStates[5] = "done";
    stepStates[6] = "done";
  }

  document.querySelectorAll("#step-rail .step-pill").forEach((el) => {
    const n = Number(el.dataset.step);
    el.className = "step-pill";
    if (stepStates[n] && stepStates[n] !== "pending") el.classList.add(stepStates[n]);
  });
}

function renderEvidenceAndGuidance() {
  const panel = document.querySelector("#evidence-panel");
  const tag = document.querySelector("#evidence-summary-tag");
  const body = document.querySelector("#evidence-body");
  const commentary = document.querySelector("#model-commentary");
  const guidance = document.querySelector("#held-guidance");
  if (!panel || !tag || !body || !commentary || !guidance) return;

  const cur = state.current;
  const req = state.activeRequest;
  const orig = getActiveOrigTx();
  const reb = getRebuiltTx();
  const activeTx = reb || orig;

  if (!cur) {
    tag.textContent = "awaiting check";
    tag.className = "badge";
    body.textContent = "No verification evidence yet. Nothing has been sent to Demo Utility Co.";
    commentary.textContent = "";
    guidance.hidden = true;
    guidance.replaceChildren();
    return;
  }

  const { binding, evidence, result, modelText } = cur;
  const isBlocked = result.verdict !== VERDICT.MATCH && result.verdict !== VERDICT.UNVERIFIED;
  const isHeld = result.verdict === VERDICT.UNVERIFIED;
  tag.textContent = result.verdict;
  tag.className = `badge ${isBlocked ? "badge-danger" : isHeld ? "badge-warn" : "badge-ok"}`;

  if (isBlocked || isHeld) {
    panel.open = true;
  }

  const bindingMatched = Boolean(
    evidence &&
    evidence.request_id === binding?.request_id &&
    evidence.verification_id === binding?.verification_id,
  );
  const lines = [
    `verdict: ${result.verdict}`,
    `reason: ${result.reason}`,
    `evidence_source: Demo Utility Co. official registered record (${UTILITY_ORIGIN}) via private sly_data.bill_evidence`,
    `requested_payee_suffix: ${payeeSuffix((activeTx?.request || req).requested_payee_id)}`,
    `registered_payee_suffix: ${evidence ? payeeSuffix(evidence.registered_payee_id) : "none accepted"}`,
    `binding_expected: request_id=${binding?.request_id || "none"}, verification_id=${binding?.verification_id || "none"}`,
    `binding_received: request_id=${evidence?.request_id || "none"}, verification_id=${evidence?.verification_id || "none"}`,
    `binding_check: ${bindingMatched ? "FRESH MATCH" : "REJECTED (missing, outage, or stale sly_data)"}`,
    `evidence_version: ${evidence?.evidence_version ?? "n/a"} | bill_status: ${evidence?.bill_status ?? "n/a"} | customer_binding: ${evidence?.customer_binding ?? "n/a"}`,
    `payment_allowed_by_policy: ${result.paymentAllowed} | rebuild_allowed: ${result.rebuildAllowed}`,
  ];
  if (state.lastConsentDisclosure) {
    lines.push(`consent_payee_hash_shared: ${state.lastConsentDisclosure.payeeHash}`);
  }
  body.textContent = lines.join("\n");
  commentary.textContent = modelText
    ? `Model/runner commentary (ignored by policy): ${modelText}`
    : "Model/runner commentary: none";

  // Non-dead-end recovery guidance for UNVERIFIED_HELD (outage, consent declined, or missing tool call)
  if (activeTx && activeTx.state === TX_STATE.UNVERIFIED_HELD) {
    guidance.hidden = false;
    guidance.replaceChildren();
    const title = document.createElement("strong");
    title.textContent =
      activeTx.reason_code === "CONSENT_DENIED"
        ? "Verification held — you declined cross-site contact."
        : "Verification held — no fresh biller evidence arrived (fail closed).";
    guidance.appendChild(title);

    const p = document.createElement("p");
    p.style.fontSize = ".86rem";
    p.textContent =
      activeTx.reason_code === "CONSENT_DENIED"
        ? "Zero packets were sent to Demo Utility Co. You can retry verification when ready."
        : "Previous sly_data (if any) was rejected by freshness binding and cannot authorize payment. Retry with a normal biller connection or switch to Zero-Key Deterministic Mode.";
    guidance.appendChild(p);

    const retryBtn = document.createElement("button");
    retryBtn.id = "retry-normal-verify";
    retryBtn.type = "button";
    retryBtn.className = "btn-secondary";
    retryBtn.textContent = "Retry verification with normal biller connection";
    retryBtn.addEventListener("click", () => {
      state.simulateOutageNext = false;
      verifyTransaction(activeTx.tx_id).catch((err) => console.error(err));
    });
    guidance.appendChild(retryBtn);

    if (state.engine?.byokKey) {
      const zkBtn = document.createElement("button");
      zkBtn.id = "run-zero-key-fallback";
      zkBtn.type = "button";
      zkBtn.className = "btn-primary";
      zkBtn.textContent = "Verify via Zero-Key Deterministic Mode";
      zkBtn.addEventListener("click", () => {
        state.simulateOutageNext = false;
        state.forceZeroKeyNext = true;
        verifyTransaction(activeTx.tx_id).catch((err) => console.error(err));
      });
      guidance.appendChild(zkBtn);
    }
  } else {
    guidance.hidden = true;
    guidance.replaceChildren();
  }
}

function renderVerdict() {
  const out = document.querySelector("#verdict");
  if (!out) return;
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

function renderReceipt() {
  const panel = document.querySelector("#receipt-panel");
  if (!panel) return;
  const orig = getActiveOrigTx();
  const reb = getRebuiltTx();
  const completedTx =
    reb?.state === TX_STATE.SIMULATED_PAYMENT_COMPLETE
      ? reb
      : orig?.state === TX_STATE.SIMULATED_PAYMENT_COMPLETE
        ? orig
        : null;

  if (!completedTx || !completedTx.completedReceipt) {
    panel.hidden = true;
    panel.replaceChildren();
    return;
  }

  panel.hidden = false;
  panel.replaceChildren();
  const heading = document.createElement("h3");
  heading.textContent = reb
    ? "Receipt — Blocked Original vs Completed Rebuilt Payment"
    : "Receipt — Direct Verified Payment Complete";
  panel.appendChild(heading);

  const r = completedTx.completedReceipt;
  if (reb && orig) {
    const grid = document.createElement("div");
    grid.className = "split-grid";

    const left = document.createElement("div");
    left.className = "receipt-col blocked";
    left.innerHTML =
      `<h4>Original Transaction (Blocked)</h4>` +
      `<div class="tx-meta">` +
      `tx_id: ${orig.tx_id}\n` +
      `status: ${orig.state} (TERMINAL)\n` +
      `bill_ref: ${orig.request.bill_ref}\n` +
      `requested_payee_suffix: ${payeeSuffix(orig.request.requested_payee_id)}\n` +
      `family_review: advisory only (did NOT override)\n` +
      `amount_paid: $0.00 (permanently blocked)` +
      `</div>`;

    const right = document.createElement("div");
    right.className = "receipt-col complete";
    right.innerHTML =
      `<h4>New Rebuilt Transaction (Completed)</h4>` +
      `<div class="tx-meta">` +
      `tx_id: ${reb.tx_id}\n` +
      `replaces_blocked_tx_id: ${r.replaces_blocked_tx_id}\n` +
      `receipt_id: ${r.receipt_id}\n` +
      `status: ${reb.state}\n` +
      `verified_payee_suffix: ${payeeSuffix(r.executed_request.requested_payee_id)}\n` +
      `approval: fresh ACCOUNT_OWNER (tx v${r.tx_version}, evidence v${r.evidence_version})\n` +
      `amount_paid: ${formatAmount(r.executed_request.amount_cents, r.executed_request.currency)} (simulated)\n` +
      `obligation: ${ledger.getObligationStatus(reb.request)}` +
      `</div>`;

    grid.append(left, right);
    panel.appendChild(grid);
  } else {
    const single = document.createElement("div");
    single.className = "receipt-col complete";
    single.innerHTML =
      `<h4>Direct Payment (No Rebuild Needed)</h4>` +
      `<div class="tx-meta">` +
      `tx_id: ${completedTx.tx_id}\n` +
      `receipt_id: ${r.receipt_id}\n` +
      `status: ${completedTx.state}\n` +
      `verified_payee_suffix: ${payeeSuffix(r.executed_request.requested_payee_id)}\n` +
      `approval: ACCOUNT_OWNER (tx v${r.tx_version}, evidence v${r.evidence_version})\n` +
      `amount_paid: ${formatAmount(r.executed_request.amount_cents, r.executed_request.currency)} (simulated)\n` +
      `obligation: ${ledger.getObligationStatus(completedTx.request)}` +
      `</div>`;
    panel.appendChild(single);
  }
}

function renderLedger() {
  const oblBadge = document.querySelector("#obligation-status");
  const oblStatus = ledger.getObligationStatus(state.activeRequest);
  if (oblBadge) {
    oblBadge.textContent = oblStatus;
    oblBadge.className = `badge ${oblStatus === OBLIGATION_STATUS.PAID ? "badge-ok" : ""}`;
  }

  const verifyBtn = document.querySelector("#verify");
  const origTx = getActiveOrigTx();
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
      lines.push(`family_review (advisory only, cannot bypass block): "${tx.familyReview.comment}"`);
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
      rebuildBtn.type = "button";
      rebuildBtn.className = "btn-primary";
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
      reverifyBtn.type = "button";
      reverifyBtn.className = "btn-primary";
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
      (tx) => tx.state === TX_STATE.OWNER_APPROVAL && oblStatus === OBLIGATION_STATUS.OUTSTANDING,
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
  approveBtn.type = "button";
  approveBtn.className = "btn-secondary";
  approveBtn.textContent = "Approve as account owner";
  approveBtn.disabled = Boolean(readyTx.ownerApproval?.approved);
  approveBtn.addEventListener("click", () => {
    approveTransaction(prompt.tx_id, "ACCOUNT_OWNER", prompt);
  });
  approvalPanel.appendChild(approveBtn);

  const execBtn = document.createElement("button");
  execBtn.id = "execute-payment";
  execBtn.type = "button";
  execBtn.className = "btn-primary";
  execBtn.textContent = "Execute simulated payment";
  execBtn.disabled = !readyTx.ownerApproval?.approved;
  execBtn.addEventListener("click", () => {
    executeTransaction(prompt.tx_id, prompt).catch((err) => console.error(err));
  });
  approvalPanel.appendChild(execBtn);
}

function render() {
  renderModeBanner();
  renderHeaderAndB2A();
  renderStepRail();
  renderEvidenceAndGuidance();
  renderVerdict();
  renderLedger();
  renderReceipt();
}

// --- Partner verification turns ----------------------------------------------
async function runPartnerTurn(binding, requestObj) {
  state.lastConsentDecision = null;
  const payeeHash = await hashPayeeId(requestObj.requested_payee_id);
  state.lastConsentDisclosure = {
    origin: UTILITY_ORIGIN,
    linkToken: SYNTHETIC_LINK_TOKEN,
    billRef: requestObj.bill_ref,
    amount: formatAmount(requestObj.amount_cents, requestObj.currency),
    payeeHash,
  };
  const slyBinding = state.simulateOutageNext
    ? { ...binding, simulate_outage: true }
    : binding;

  // Activate Zero-Key Deterministic Mode strictly for this UI turn when no key is set
  // or when the visitor explicitly chose the Zero-Key fallback after a held turn.
  const useZeroKeyFallback = Boolean(state.forceZeroKeyNext);
  state.forceZeroKeyNext = false;
  state.forceZeroKeyActive = useZeroKeyFallback;
  state.zeroKeyTurnActive = !state.engine?.byokKey || useZeroKeyFallback;
  state.uiTriggeredTurn = true;

  let timerId = null;
  let rejectTimeout = null;
  const timeoutPromise = new Promise((_, reject) => {
    rejectTimeout = reject;
  });
  const watchdog = {
    arm() {
      if (timerId !== null) clearTimeout(timerId);
      const ms = Number(state.postConsentTimeoutMs);
      if (!Number.isFinite(ms) || ms <= 0 || !rejectTimeout) return;
      timerId = setTimeout(() => {
        timerId = null;
        rejectTimeout?.(new Error("partner or model response timed out after consent (fail-closed)"));
      }, ms);
    },
    clear() {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      rejectTimeout = null;
    },
  };
  state.activeTurnWatchdog = watchdog;
  try {
    const turnPromise = state.engine.runTurn(
      "Verify this payment request with Demo Utility Co. before any approval: " +
        `bill ${requestObj.bill_ref}, amount ${formatAmount(requestObj.amount_cents, requestObj.currency)}, ` +
        `requested payee suffix ${payeeSuffix(requestObj.requested_payee_id)}. ` +
        "Ask the Demo Utility Co. network to check its registered record.",
      { slyData: { verification_binding: slyBinding } },
    );
    return await Promise.race([turnPromise, timeoutPromise]);
  } finally {
    watchdog.clear();
    if (state.activeTurnWatchdog === watchdog) state.activeTurnWatchdog = null;
    state.zeroKeyTurnActive = false;
    state.forceZeroKeyActive = false;
    state.uiTriggeredTurn = false;
  }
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

  // Evidence is accepted ONLY from this turn's sly_data and ONLY if bound to this
  // attempt. The runtime keeps sly_data across turns, so stale evidence rides along
  // after an outage; evaluate() rejects it on binding mismatch (fail closed).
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
  const binding = { request_id: state.activeRequest.request_id, verification_id };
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
    result = await runPartnerTurn(binding, state.activeRequest);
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
  const verdict = evaluate(state.activeRequest, evidence, binding);
  state.current = { binding, evidence, result: verdict, modelText: result.text || null };
  render();
  return state.current;
}

async function verify() {
  const origTx = getActiveOrigTx();
  if (origTx && !TERMINAL_STATES.has(origTx.state)) {
    return verifyTransaction(origTx.tx_id);
  }
  return runDiagnosticProbe();
}

function rebuildTransaction(blockedTxId = state.activeRequest.request_id) {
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

function switchScenario(scenarioId, { simulateOutage = false, preserveSlyData = false } = {}) {
  state.simulateOutageNext = simulateOutage;
  initLedgerForScenario(scenarioId, { preserveSlyData });
  render();
}

function resetDemo() {
  state.simulateOutageNext = false;
  initLedgerForScenario("default_mismatch", { preserveSlyData: false });
  render();
}

function triggerDuplicateTest() {
  const oblStatus = ledger.getObligationStatus(state.activeRequest);
  if (oblStatus === OBLIGATION_STATUS.PAID || oblStatus === OBLIGATION_STATUS.PAYMENT_PENDING || oblStatus === OBLIGATION_STATUS.OUTCOME_UNKNOWN) {
    const newId = `req_resubmit_${++state.resubmitSeq}`;
    const rejected = ledger.createOriginalTransaction({
      ...state.activeRequest,
      request_id: newId,
    });
    state.duplicateMessage = rejected.ok
      ? `Unexpectedly created ${newId}`
      : `Rejected duplicate submission ${newId}: ${rejected.code} — ${rejected.reason}`;
    render();
    return rejected;
  }
  switchScenario("already_paid", { simulateOutage: false, preserveSlyData: false });
  state.duplicateMessage =
    "Bill DU-10486 is already marked PAID at Demo Utility Co. Click 'Verify with Demo Utility Co.' to prove cross-origin ALREADY_PAID_BLOCKED_NO_RECOVERY. (Or complete a payment first and click Test 3 again to test local OBLIGATION_LOCKED.)";
  render();
  return { ok: true, mode: "already_paid_scenario" };
}

function injectConsentDisclosure(card) {
  if (!card || card.querySelector(".consent-disclosure")) return;
  const info = state.lastConsentDisclosure || {
    origin: UTILITY_ORIGIN,
    linkToken: SYNTHETIC_LINK_TOKEN,
    billRef: state.activeRequest.bill_ref,
    amount: formatAmount(state.activeRequest.amount_cents, state.activeRequest.currency),
    payeeHash: "sha256:pending",
  };
  const box = document.createElement("div");
  box.className = "consent-disclosure";
  box.innerHTML =
    `<div><b>Cross-site data disclosure (0-PII)</b></div>` +
    `<div>Pre-registered destination: <code>${info.origin}</code></div>` +
    `<ul>` +
    `<li>0-PII synthetic link token: <code>${info.linkToken}</code></li>` +
    `<li>Bill reference: <code>${info.billRef}</code></li>` +
    `<li>Bill amount: <code>${info.amount}</code></li>` +
    `<li>Requested payee hash: <code>${info.payeeHash}</code></li>` +
    `</ul>` +
    `<div>Nothing is sent before you click Allow. Your LLM API key never leaves for Demo Bank or Demo Utility Co.</div>`;
  const actionsEl = card.querySelector(".ns-consent-actions");
  if (actionsEl) card.insertBefore(box, actionsEl);
  else card.appendChild(box);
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
      const cards = document.querySelectorAll("#ns-msgs .ns-consent");
      const card = cards[cards.length - 1];
      if (card) {
        injectConsentDisclosure(card);
        const title = card.querySelector(".ns-consent-title");
        if (title) {
          card.setAttribute("role", "group");
          card.setAttribute("aria-label", title.textContent);
          title.tabIndex = -1;
          title.focus();
        }
        if (state.uiTriggeredTurn) {
          card.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }
      }
      const decision = await answerPromise;
      state.lastConsentDecision =
        decision === "allow" || decision === "always" ? decision : "decline";
      if (state.lastConsentDecision !== "decline" && state.uiTriggeredTurn) {
        state.activeTurnWatchdog?.arm();
      }
      return decision;
    };
    status.textContent = state.engine.byokKey
      ? "Assistant connected (BYOK live model ready)."
      : "Assistant connected (Zero-Key Deterministic Mode ready; add your own key below for BYOK).";
    render();
  } catch (error) {
    status.textContent = "The assistant could not load. Verification is unavailable (fail closed).";
    console.error("Assistant startup failed", error);
    render();
  }
}

// --- Event wiring ------------------------------------------------------------
document.querySelector("#verify").addEventListener("click", () => {
  verifyTransaction(state.activeRequest.request_id).catch((error) => console.error(error));
});

document.querySelector("#btn-try-demo").addEventListener("click", () => {
  resetDemo();
  const verifyBtn = document.querySelector("#verify");
  verifyBtn?.scrollIntoView({ block: "center", behavior: "smooth" });
  verifyBtn?.classList.add("focus-pulse");
  setTimeout(() => verifyBtn?.classList.remove("focus-pulse"), 1800);
});

document.querySelector("#btn-use-byok").addEventListener("click", () => {
  const details = document.querySelector("#agent-app details.ns-settings");
  if (details) details.open = true;
  document.querySelector("#assistant")?.scrollIntoView({ block: "start", behavior: "smooth" });
  const keyInput = document.querySelector("#ns-key");
  setTimeout(() => keyInput?.focus(), 150);
});

document.querySelector("#reset-demo").addEventListener("click", () => {
  resetDemo();
});

document.querySelector("#scenario-default").addEventListener("click", () => {
  switchScenario("default_mismatch", { simulateOutage: false, preserveSlyData: false });
});

document.querySelector("#manual-test-payee-match").addEventListener("click", () => {
  switchScenario("payee_match", { simulateOutage: false, preserveSlyData: false });
});

document.querySelector("#manual-test-outage").addEventListener("click", () => {
  // Preserve runtime slyData so a MATCH from an earlier check rides along and
  // proves our freshness binding rejects stale evidence during an outage!
  switchScenario(state.activeScenarioId, { simulateOutage: true, preserveSlyData: true });
});

document.querySelector("#manual-test-duplicate").addEventListener("click", () => {
  triggerDuplicateTest();
});

// Exposed for automated browser checks (Gate 1, Gate 2, Gate 3).
window.__billerecho = {
  state,
  get ledger() {
    return ledger;
  },
  verify,
  verifyTransaction,
  rebuildTransaction,
  approveTransaction,
  executeTransaction,
  switchScenario,
  resetDemo,
  triggerDuplicateTest,
  getRebuiltTx,
  render,
  request: PAYMENT_REQUEST,
};

await start();
