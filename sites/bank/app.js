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

export class App {
  static page = {
    getState() {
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
