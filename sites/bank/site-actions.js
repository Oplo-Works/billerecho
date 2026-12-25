import { App } from "./app.js";

export function registerActions(actions) {
  actions.register({
    name: "get_payment_request",
    description:
      "Read the payment request under review on this page: biller, bill reference, " +
      "amount, requested payee suffix, and the biller's page link. Call it before " +
      "answering about the payment. Changes nothing.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute() {
      return App.page.getState();
    },
  });
}
