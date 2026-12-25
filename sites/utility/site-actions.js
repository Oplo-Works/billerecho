import { verifyBillDefinition } from "./verify.js";

// This site's own page action. The bridge shares the same read with the bank origin.
export function registerActions(actions) {
  actions.register(verifyBillDefinition({ availability: "local-only" }));
}
