import { currentRecord, outageSimulated } from "./data.js";

// Demo Utility Co. page: shows the synthetic registered record and Gate 1 test
// The assistant below answers from verify_bill.
function render() {
  const record = currentRecord();
  document.querySelector("#record").textContent = JSON.stringify(
    {
      bill_ref: record.bill_ref,
      amount: "$486.20",
      bill_status: record.bill_status,
      customer_binding: record.customer_binding,
      registered_payee_id: record.registered_payee_id,
      evidence_version: record.evidence_version,
      outage_simulated: outageSimulated(),
    },
    null,
    2,
  );
}


async function start() {
  const status = document.querySelector("#assistant-status");
  const siteBase = new URL("./", import.meta.url).href;
  try {
    const { boot } = await import("./runtime/index.js");
    await boot("#agent-app", {
      originUrl: siteBase,
      sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
    });
    status.textContent = "Assistant connected to this page.";
  } catch (error) {
    status.textContent = "The assistant could not load. You can still read the record above.";
    console.error("Assistant startup failed", error);
  }
  render();
}

window.__demoUtility = { render };
await start();
