// Demo Utility Co. synthetic record. Fictional institution, synthetic data.
// Test overrides live in this origin's localStorage so the Gate 1 checks (and a
// judge on the utility page) can flip the registered payee or simulate an outage
// without a server. They affect only this browser.
export const DEFAULT_RECORD = Object.freeze({
  found: true,
  biller_id: "demo_utility_co",
  bill_ref: "DU-10482",
  amount_cents: 48620,
  currency: "USD",
  bill_status: "OUTSTANDING",
  customer_binding: "MATCH",
  registered_payee_id: "payee_demo_full_4821",
  evidence_version: 1,
});

export function currentRecord() {
  const record = { ...DEFAULT_RECORD };
  try {
    const payee = localStorage.getItem("billerecho_registered_payee");
    if (payee) {
      record.registered_payee_id = payee;
      record.evidence_version = 2;
    }
  } catch { /* storage unavailable: default record */ }
  return record;
}

export function outageSimulated() {
  try {
    return localStorage.getItem("billerecho_outage") === "1";
  } catch {
    return false;
  }
}
