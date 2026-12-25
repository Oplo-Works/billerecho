import { listPublishedRecords, outageSimulated } from "./data.js";

function payeeSuffix(id) {
  if (typeof id !== "string" || id.length === 0) return "…????";
  return `…${id.slice(-4)}`;
}

function formatAmount(cents, currency = "USD") {
  const value = (cents / 100).toFixed(2);
  return currency === "USD" ? `$${value}` : `${value} ${currency}`;
}

// Demo Utility Co. page: shows the synthetic published bill registry (masked suffixes only).
// The assistant below answers from verify_bill.
function render() {
  const records = listPublishedRecords().map((record) => ({
    bill_ref: record.bill_ref,
    amount: formatAmount(record.amount_cents, record.currency),
    bill_status: record.bill_status,
    customer_binding: record.customer_binding,
    registered_payee_suffix: payeeSuffix(record.registered_payee_id),
    evidence_version: record.evidence_version,
  }));
  document.querySelector("#record").textContent = JSON.stringify(
    {
      biller_id: "demo_utility_co",
      outage_simulated: outageSimulated(),
      published_records: records,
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
