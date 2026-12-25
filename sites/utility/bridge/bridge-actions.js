import { verifyBillDefinition } from "../verify.js";

// Reads shared with other agent sites through the action bridge.
// Only the pre-registered Demo Bank origin may call verify_bill.
// __BANK_ORIGIN__ is replaced at build time (scripts/build_sites.mjs).
export function registerActions(actions) {
  actions.register(
    verifyBillDefinition({ availability: "bridge", callerOrigins: ["__BANK_ORIGIN__"] }),
  );
}
