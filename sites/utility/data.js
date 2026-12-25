// Demo Utility Co. synthetic record registry. Fictional institution, synthetic data.
//
// Mechanism for Manual Test #1 (payee change) without a second biller or redeploy:
// Third-party storage partitioning isolates top-level utility localStorage from the
// hidden bridge iframe loaded by Demo Bank. Publishing multiple synthetic bills under
// the single Demo Utility Co. (demo_utility_co) origin lets a judge trigger real live
// cross-origin verify_bill calls that flip the deterministic verdict.
//
// Note: scripts/build_sites.mjs patches the default payee literal and the
// outage check inside outageSimulated() for --utility-payee / --utility-outage variants.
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

export const PUBLISHED_RECORDS = Object.freeze({
  "DU-10482": DEFAULT_RECORD,
  "DU-10483": Object.freeze({
    found: true,
    biller_id: "demo_utility_co",
    bill_ref: "DU-10483",
    amount_cents: 48620,
    currency: "USD",
    bill_status: "OUTSTANDING",
    customer_binding: "MATCH",
    registered_payee_id: "payee_demo_full_9174",
    evidence_version: 1,
  }),
  "DU-10484": Object.freeze({
    found: true,
    biller_id: "demo_utility_co",
    bill_ref: "DU-10484",
    amount_cents: 41200,
    currency: "USD",
    bill_status: "OUTSTANDING",
    customer_binding: "MATCH",
    registered_payee_id: "payee_demo_full_9174",
    evidence_version: 1,
  }),
  "DU-10485": Object.freeze({
    found: true,
    biller_id: "demo_utility_co",
    bill_ref: "DU-10485",
    amount_cents: 48620,
    currency: "USD",
    bill_status: "OUTSTANDING",
    customer_binding: "MISMATCH",
    registered_payee_id: "payee_demo_full_9174",
    evidence_version: 1,
  }),
  "DU-10486": Object.freeze({
    found: true,
    biller_id: "demo_utility_co",
    bill_ref: "DU-10486",
    amount_cents: 48620,
    currency: "USD",
    bill_status: "PAID",
    customer_binding: "MATCH",
    registered_payee_id: "payee_demo_full_4821",
    evidence_version: 2,
  }),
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

export function lookupBillRecord(billRef) {
  const ref = String(billRef || "").trim();
  if (!ref || ref === "DU-10482") {
    return { ...currentRecord(), bill_ref: "DU-10482", found: true };
  }
  if (Object.hasOwn(PUBLISHED_RECORDS, ref)) {
    return { ...PUBLISHED_RECORDS[ref], found: true };
  }
  return { ...currentRecord(), bill_ref: ref, found: false };
}

export function listPublishedRecords() {
  return Object.keys(PUBLISHED_RECORDS).map((billRef) => lookupBillRecord(billRef));
}

export function outageSimulated() {
  try {
    return localStorage.getItem("billerecho_outage") === "1";
  } catch {
    return false;
  }
}
