import { PAYMENT_REQUEST } from "./app.js";
import { evaluate, VERDICT } from "./policy.js";

// BillerEcho Gate 1 page. The deterministic verdict comes only from structured
// evidence that arrives as sly_data (private context) from the Demo Utility Co.
// network. Model text is displayed for transparency but is never a policy input.
const state = {
  engine: null,
  current: null, // {binding, evidence, result, modelText}
  counter: 0,
};

function render() {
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
      evidence: evidence
        ? {
            bill_ref: evidence.bill_ref,
            amount_cents: evidence.amount_cents,
            bill_status: evidence.bill_status,
            customer_binding: evidence.customer_binding,
            registered_payee_id: evidence.registered_payee_id,
            evidence_version: evidence.evidence_version,
            request_id: evidence.request_id,
            verification_id: evidence.verification_id,
          }
        : null,
      modelTextNotUsedByPolicy: modelText || null,
    },
    null,
    2,
  );
}

async function verify() {
  const verification_id = `ver_${Date.now().toString(36)}_${++state.counter}`;
  const binding = { request_id: PAYMENT_REQUEST.request_id, verification_id };
  // Invalidate any prior evidence before the lookup starts (fail closed).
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
    result = await state.engine.runTurn(
      "Verify this payment request with Demo Utility Co. before any approval: " +
        `bill ${PAYMENT_REQUEST.bill_ref}, amount $486.20, requested payee suffix …9174. ` +
        "Ask the Demo Utility Co. network to check its registered record.",
      { slyData: { verification_binding: binding } },
    );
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
  // Evidence is accepted only from this turn's sly_data and only if bound to this
  // attempt. The runtime keeps sly_data across turns, so a stale copy can ride
  // along after a failed lookup; evaluate() rejects it on binding mismatch.
  const evidence = result.slyData?.bill_evidence || null;
  const verdict = evaluate(PAYMENT_REQUEST, evidence, binding);
  state.current = { binding, evidence, result: verdict, modelText: result.text };
  render();
  return state.current;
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
      const answer = defaultConsent(info);
      const card = document.querySelector("#ns-msgs .ns-consent");
      const title = card?.querySelector(".ns-consent-title");
      if (card && title) {
        card.setAttribute("role", "group");
        card.setAttribute("aria-label", title.textContent);
        title.tabIndex = -1;
        title.focus();
      }
      return answer;
    };
    status.textContent = "Assistant connected. Add your AI provider key below, then verify.";
    document.querySelector("#verify").disabled = false;
  } catch (error) {
    status.textContent = "The assistant could not load. Verification is unavailable (fail closed).";
    console.error("Assistant startup failed", error);
  }
  render();
}

document.querySelector("#verify").addEventListener("click", () => {
  verify().catch((error) => console.error(error));
});

// Exposed for the Gate 1 browser checks.
window.__billerecho = { state, verify, request: PAYMENT_REQUEST };

await start();
