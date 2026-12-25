import { currentRecord, outageSimulated } from "./data.js";

// The verify_bill read, shared by this site's own page action and its bridge.
// The structured evidence travels ONLY as sly_data (private context): the runtime
// strips it from the result before any model reads it, and the network allow rules
// carry it to the calling bank page's policy code. The model-visible result holds
// no payee, amount, or binding values, so model text cannot become the evidence.
export function verifyBillDefinition({ availability, callerOrigins }) {
  return {
    name: "verify_bill",
    description:
      "Check a Demo Utility Co. bill against the official registered record. " +
      "Call it with the bill reference when a visitor or a partner bank asks to " +
      "verify a payment recipient. The structured record is returned as private " +
      "context for policy code, not as text to quote. Changes nothing.",
    effect: "read",
    availability,
    ...(callerOrigins ? { callerOrigins } : {}),
    inputSchema: {
      type: "object",
      properties: {
        bill_ref: { type: "string", description: "The bill reference, such as DU-10482." },
      },
      required: ["bill_ref"],
      additionalProperties: false,
    },
    slyData: { reads: ["verification_binding"], writes: ["bill_evidence"] },
    execute(args, context) {
      if (outageSimulated()) {
        // Lookup failure: no evidence is written. The caller must fail closed
        // and must not reuse evidence from an earlier attempt.
        return { ok: false, reason: "Demo Utility Co. record lookup is unavailable (simulated outage)." };
      }
      const record = currentRecord();
      const binding = context?.slyData?.verification_binding || {};
      const evidence = {
        ...record,
        bill_ref: args.bill_ref,
        found: args.bill_ref === record.bill_ref,
        request_id: binding.request_id ?? null,
        verification_id: binding.verification_id ?? null,
      };
      return {
        ok: true,
        checked: true,
        bill_ref: args.bill_ref,
        note: "Structured evidence was returned as private context for deterministic policy code.",
        sly_data: { bill_evidence: evidence },
      };
    },
  };
}
