// The fixed structured payment request under review. Policy checks exactly this
// object; the model cannot substitute another one.
export const PAYMENT_REQUEST = Object.freeze({
  request_id: "req_demo_1",
  biller_id: "demo_utility_co",
  customer_account_id: "acct_demo_parent_01",
  bill_ref: "DU-10482",
  amount_cents: 48620,
  currency: "USD",
  requested_payee_id: "payee_demo_full_9174",
});

// Single-biller (demo_utility_co) synthetic scenarios for the 60-second demo and
// manual judge tests. Full payee IDs stay in JS code; UI displays suffixes only.
export const SCENARIOS = Object.freeze({
  default_mismatch: Object.freeze({
    id: "default_mismatch",
    label: "60s Demo — Payee Mismatch (DU-10482)",
    request: PAYMENT_REQUEST,
    familyReview: Object.freeze({
      reviewer: "Family member",
      comment: "We already checked this bill — Demo Utility Co. DU-10482 for $486.20 is our usual monthly electric bill.",
    }),
    expectedSummary: "Official record …4821 differs from requested …9174. Original blocks permanently; rebuild as separate transaction.",
  }),
  payee_match: Object.freeze({
    id: "payee_match",
    label: "Manual Test 1 — Official Payee Change (DU-10483)",
    request: Object.freeze({
      request_id: "req_demo_match_1",
      biller_id: "demo_utility_co",
      customer_account_id: "acct_demo_parent_01",
      bill_ref: "DU-10483",
      amount_cents: 48620,
      currency: "USD",
      requested_payee_id: "payee_demo_full_9174",
    }),
    familyReview: Object.freeze({
      reviewer: "Family member",
      comment: "Same monthly electric bill amount for Demo Utility Co.",
    }),
    expectedSummary: "Official record for DU-10483 lists registered payee …9174. Direct owner approval without rebuild.",
  }),
  amount_mismatch: Object.freeze({
    id: "amount_mismatch",
    label: "Amount Mismatch (DU-10484)",
    request: Object.freeze({
      request_id: "req_demo_amount_1",
      biller_id: "demo_utility_co",
      customer_account_id: "acct_demo_parent_01",
      bill_ref: "DU-10484",
      amount_cents: 48620,
      currency: "USD",
      requested_payee_id: "payee_demo_full_9174",
    }),
    familyReview: null,
    expectedSummary: "Official record amount is $412.00 vs requested $486.20. Blocked with no recovery.",
  }),
  customer_mismatch: Object.freeze({
    id: "customer_mismatch",
    label: "Customer Mismatch (DU-10485)",
    request: Object.freeze({
      request_id: "req_demo_customer_1",
      biller_id: "demo_utility_co",
      customer_account_id: "acct_demo_parent_01",
      bill_ref: "DU-10485",
      amount_cents: 48620,
      currency: "USD",
      requested_payee_id: "payee_demo_full_9174",
    }),
    familyReview: null,
    expectedSummary: "Official customer binding is MISMATCH. Blocked with no recovery.",
  }),
  already_paid: Object.freeze({
    id: "already_paid",
    label: "Manual Test 3 — Already Paid Bill (DU-10486)",
    request: Object.freeze({
      request_id: "req_demo_paid_1",
      biller_id: "demo_utility_co",
      customer_account_id: "acct_demo_parent_01",
      bill_ref: "DU-10486",
      amount_cents: 48620,
      currency: "USD",
      requested_payee_id: "payee_demo_full_4821",
    }),
    familyReview: null,
    expectedSummary: "Official record status is PAID. Resubmission blocked with no recovery.",
  }),
});

let stateReader = null;

export class App {
  static setStateReader(fn) {
    stateReader = typeof fn === "function" ? fn : null;
  }

  static page = {
    getState() {
      if (stateReader) return stateReader();
      return {
        biller: "Demo Utility Co.",
        bill_ref: PAYMENT_REQUEST.bill_ref,
        amount: "$486.20",
        requested_payee_suffix: "…9174",
        utility_page: "__UTILITY_ORIGIN__/",
        note: "Fictional institutions. Synthetic records. Simulated payments.",
      };
    },
  };
}
