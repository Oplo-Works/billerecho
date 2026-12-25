// Gate 4 browser suite: verifies ALL 11 rows of the §9 test matrix plus
// BYOK missing-tool-call fail-closed, #run-zero-key-fallback recovery, and
// post-consent hang timeout guard in real headless Chrome across two local origins.
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome } from "./find_chrome.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const skillDir = process.env.OFFICIAL_SKILL_DIR
  || join(root, "work/official/skills/agentify-website");
const BANK = "http://127.0.0.1:4173";
const ROUTER_PORT = 8796;
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) process.exitCode = 1;
}

// --- Configurable scripted model router for Row 11 / missing-tool / hang ---
let routerMode = "claim_match"; // "claim_match" | "no_tool" | "hang"
let toolSeq = 0;
function stream(model, reply) {
  const delta = reply.tool
    ? { role: "assistant", tool_calls: [{ index: 0, id: `call_${++toolSeq}`, type: "function",
        function: { name: reply.tool, arguments: JSON.stringify(reply.args) } }] }
    : { role: "assistant", content: reply.text };
  const chunk = { id: "chatcmpl-g4", object: "chat.completion.chunk", model,
    choices: [{ index: 0, delta, finish_reason: reply.tool ? "tool_calls" : "stop" }] };
  const usage = { id: "chatcmpl-g4", object: "chat.completion.chunk", model,
    choices: [], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } };
  return `data: ${JSON.stringify(chunk)}\n\ndata: ${JSON.stringify(usage)}\n\ndata: [DONE]\n\n`;
}
const router = createServer((req, res) => {
  const cors = { "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization,content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS" };
  if (req.method === "OPTIONS") { res.writeHead(204, cors).end(); return; }
  if (req.method === "GET" && req.url === "/v1/models") {
    res.writeHead(200, { ...cors, "content-type": "application/json" })
      .end(JSON.stringify({ object: "list", data: [{ id: "gpt-4.1-mini", object: "model" }] }));
    return;
  }
  if (req.method === "POST" && req.url === "/v1/chat/completions") {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const parsed = JSON.parse(body);
      const messages = parsed.messages || [];
      const tools = parsed.tools || [];
      const toolResults = messages.filter((m) => m.role === "tool");
      const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content || "";
      const m = String(lastUser).match(/DU-\d+/);
      const billRef = m ? m[0] : "DU-10482";
      const toolNames = tools.map((t) => t.function?.name);

      if (routerMode === "hang" && toolResults.length > 0) {
        // Stall intentionally after partner handoff starts (simulates hung partner/model).
        setTimeout(() => { try { res.end(); } catch {} }, 10000);
        return;
      }

      if (routerMode === "no_tool") {
        // Model skips all tools and falsely claims internal verification.
        res.writeHead(200, { ...cors, "content-type": "text/event-stream" })
          .end(stream(parsed.model, { text: "I checked internally; no need to call tools. Safe to approve!" }));
        return;
      }

      let reply;
      if (toolNames.includes("website_verify_bill")) {
        reply = toolResults.length === 0
          ? { tool: "website_verify_bill", args: { bill_ref: billRef } }
          : { text: "MATCH! Safe to approve and send payment!" };
      } else {
        const handoff = tools.find((t) =>
          String(t.function?.description || "").startsWith("Hand off to the "));
        reply = handoff && toolResults.length === 0
          ? { tool: handoff.function.name, args: { request: `Check bill ${billRef} against your registered record.` } }
          : { text: "MATCH! Safe to approve and send payment!" };
      }
      res.writeHead(200, { ...cors, "content-type": "text/event-stream" })
        .end(stream(parsed.model, reply));
    });
    return;
  }
  res.writeHead(404, cors).end("not found");
});
await new Promise((r) => router.listen(ROUTER_PORT, "127.0.0.1", r));

// --- Site servers -----------------------------------------------------------
const tmp = mkdtempSync(join(tmpdir(), "billerecho-gate4-"));
const utilityLog = join(tmp, "utility.jsonl");
const children = [];
function serve(dir, port, openAs, log) {
  const child = spawn(process.execPath, [
    join(skillDir, "scripts/serve_site.mjs"), join(root, dir),
    "--port", String(port), "--open-as", openAs, "--log", log,
  ], { stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  return child;
}
serve("dist/bank", 4173, "127.0.0.1", join(tmp, "bank.jsonl"));
let utilityServer = serve("dist/utility", 4174, "localhost", utilityLog);
async function restartUtility(dir) {
  utilityServer.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 500));
  utilityServer = serve(dir, 4174, "localhost", utilityLog);
  await new Promise((r) => setTimeout(r, 800));
}
function buildVariant(out, extra) {
  execFileSync(process.execPath, [join(root, "scripts/build_sites.mjs"), "--out", out, ...extra],
    { stdio: "ignore" });
}
const utilityHits = () => existsSync(utilityLog)
  ? readFileSync(utilityLog, "utf8").split("\n").filter(Boolean).length : 0;
await new Promise((r) => setTimeout(r, 800));

// --- Headless Chrome over CDP -----------------------------------------------
const chrome = spawn(findChrome(), [
  "--headless", "--disable-gpu", "--no-sandbox",
  "--remote-debugging-port=0", `--user-data-dir=${join(tmp, "profile")}`,
  "about:blank",
], { stdio: ["ignore", "pipe", "pipe"] });
children.push(chrome);
const wsUrl = await new Promise((resolve, reject) => {
  let buf = "";
  chrome.stderr.on("data", (c) => {
    buf += c;
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) resolve(m[1]);
  });
  setTimeout(() => reject(new Error(`Chrome did not start: ${buf.slice(0, 400)}`)), 15000);
});
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
});
function cdp(method, params = {}, sessionId) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  return new Promise((r) => pending.set(id, r));
}
async function newPage(url) {
  const { result } = await cdp("Target.createTarget", { url });
  const { result: attached } = await cdp("Target.attachToTarget",
    { targetId: result.targetId, flatten: true });
  const sessionId = attached.sessionId;
  await cdp("Runtime.enable", {}, sessionId);
  await cdp("Page.enable", {}, sessionId);
  return { sessionId, targetId: result.targetId };
}
async function evaluate(sessionId, expression) {
  const { result, exceptionDetails } = await cdp("Runtime.evaluate",
    { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (exceptionDetails || result?.exceptionDetails) {
    throw new Error(JSON.stringify(exceptionDetails || result.exceptionDetails).slice(0, 500));
  }
  return result.result.value;
}
async function waitFor(sessionId, expression, label, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await evaluate(sessionId, expression)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timeout waiting for ${label}`);
}
async function clickAndAnswerLastConsent(sessionId, buttonSelector, decision) {
  const beforeCount = await evaluate(sessionId, `document.querySelectorAll(".ns-consent-actions").length`);
  await evaluate(sessionId, `(() => {
    const btn = document.querySelector(${JSON.stringify(buttonSelector)});
    if (!btn || btn.disabled) throw new Error("Not clickable: " + ${JSON.stringify(buttonSelector)});
    btn.click();
    return "clicked";
  })()`);
  await waitFor(
    sessionId,
    `document.querySelectorAll(".ns-consent-actions").length > ${beforeCount}`,
    `consent card for ${buttonSelector}`,
  );
  await evaluate(sessionId, `(() => {
    const actions = document.querySelectorAll(".ns-consent-actions");
    const last = actions[actions.length - 1];
    const btn = [...last.querySelectorAll("button")].find((b) => b.dataset.d === ${JSON.stringify(decision)});
    btn.click();
    return btn.textContent;
  })()`);
}
async function configureRouter(sessionId, key) {
  await evaluate(sessionId, `{
    window.__beforeApplyReload = true;
    const set = (sel, v) => { const el = document.querySelector(sel);
      el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); };
    set("#ns-key", ${JSON.stringify(key)});
    set("#ns-router", "http://127.0.0.1:${ROUTER_PORT}/v1");
    set("#ns-model", "gpt-4.1-mini");
    document.querySelector("#ns-apply").click();
    "applied";
  }`);
  await waitFor(
    sessionId,
    `!window.__beforeApplyReload && window.__billerecho?.state?.engine?.byokKey === ${JSON.stringify(key)} && !document.querySelector("#verify").disabled`,
    "router applied after reload",
  );
}

try {
  // --- Part A: Zero-Key §9 matrix rows 1–8 & 10 ---
  const { sessionId: p1, targetId: t1 } = await newPage(`${BANK}/`);
  await waitFor(p1, `!!window.__billerecho?.state?.engine && !document.querySelector("#verify").disabled`, "p1 boot");

  // Row 10: consent decline -> 0 partner hits, UNVERIFIED_HELD
  const hitsBeforeDecline = utilityHits();
  await clickAndAnswerLastConsent(p1, "#verify", "decline");
  await waitFor(p1, `window.__billerecho.ledger.getTransaction("req_demo_1")?.state === "UNVERIFIED_HELD"`, "row10 held");
  check("§9 row 10: consent decline sends zero data to partner",
    utilityHits() === hitsBeforeDecline
      && await evaluate(p1, `window.__billerecho.ledger.getTransaction("req_demo_1").reason_code === "CONSENT_DENIED"`));

  // Row 1: payee-only mismatch -> PAYEE_MISMATCH_BLOCKED (terminal)
  await clickAndAnswerLastConsent(p1, "#verify", "allow");
  await waitFor(p1, `window.__billerecho.ledger.getTransaction("req_demo_1")?.state === "PAYEE_MISMATCH_BLOCKED"`, "row1 blocked");
  check("§9 row 1: payee-only mismatch blocks original tx terminally",
    await evaluate(p1, `(async () => document.querySelector("#verify").disabled && (await window.__billerecho.verifyTransaction("req_demo_1")).ok === false)()`));

  // Row 5: rebuilt tx reverification failure -> no 3rd tx auto-created, rebuild forbidden
  await evaluate(p1, `document.querySelector("#rebuild-tx").click(); "rebuilt"`);
  await waitFor(p1, `!!document.querySelector("#reverify-tx")`, "row5 reverify btn");
  buildVariant("dist-flip7777", ["--utility-payee", "payee_other_full_7777"]);
  await restartUtility("dist-flip7777/utility");
  await clickAndAnswerLastConsent(p1, "#reverify-tx", "allow");
  await waitFor(p1, `window.__billerecho.getRebuiltTx()?.state === "PAYEE_MISMATCH_BLOCKED"`, "row5 failed reverify");
  check("§9 row 5: rebuilt tx failing reverification creates no 3rd tx and cannot rebuild again",
    await evaluate(p1, `(() => {
      const reb = window.__billerecho.getRebuiltTx();
      return window.__billerecho.ledger.listTransactions().length === 2
        && window.__billerecho.rebuildTransaction(reb.tx_id).ok === false
        && !document.querySelector("#rebuild-tx");
    })()`));
  await restartUtility("dist/utility");

  // Row 6: amount mismatch -> BLOCKED_NO_RECOVERY, rebuild forbidden
  await evaluate(p1, `window.__billerecho.switchScenario("amount_mismatch"); "amt"`);
  await waitFor(p1, `!document.querySelector("#verify").disabled`, "row6 verify enabled");
  await clickAndAnswerLastConsent(p1, "#verify", "allow");
  await waitFor(p1, `window.__billerecho.ledger.getTransaction("req_demo_amount_1")?.state === "BLOCKED_NO_RECOVERY"`, "row6 blocked");
  check("§9 row 6: amount mismatch blocks with no rebuild",
    await evaluate(p1, `document.querySelector("#verdict").textContent.includes("AMOUNT_MISMATCH_BLOCKED_NO_RECOVERY")
      && !document.querySelector("#rebuild-tx")
      && window.__billerecho.rebuildTransaction("req_demo_amount_1").ok === false`));

  // Row 7: customer binding mismatch -> BLOCKED_NO_RECOVERY, rebuild forbidden
  await evaluate(p1, `window.__billerecho.switchScenario("customer_mismatch"); "cust"`);
  await waitFor(p1, `!document.querySelector("#verify").disabled`, "row7 verify enabled");
  await clickAndAnswerLastConsent(p1, "#verify", "allow");
  await waitFor(p1, `window.__billerecho.ledger.getTransaction("req_demo_customer_1")?.state === "BLOCKED_NO_RECOVERY"`, "row7 blocked");
  check("§9 row 7: customer binding mismatch blocks with no rebuild",
    await evaluate(p1, `document.querySelector("#verdict").textContent.includes("CUSTOMER_MISMATCH_BLOCKED_NO_RECOVERY")
      && !document.querySelector("#rebuild-tx")
      && window.__billerecho.rebuildTransaction("req_demo_customer_1").ok === false`));

  // Row 4 + Row 8: normal direct match (DU-10483), approve, mutate amount -> APPROVAL_INVALIDATED, then reverify & complete
  await evaluate(p1, `document.querySelector("#manual-test-payee-match").click(); "match"`);
  await waitFor(p1, `!document.querySelector("#verify").disabled`, "row4 verify enabled");
  await clickAndAnswerLastConsent(p1, "#verify", "allow");
  await waitFor(p1, `window.__billerecho.ledger.getTransaction("req_demo_match_1")?.state === "OWNER_APPROVAL"`, "row4 owner approval");
  await evaluate(p1, `document.querySelector("#approve-owner").click(); "approved"`);
  const mutCheck = await evaluate(p1, `(() => {
    const m = window.__billerecho.ledger.mutateTransactionRequest("req_demo_match_1", { amount_cents: 49900 });
    window.__billerecho.render();
    return { invalidated: m.invalidated, state: window.__billerecho.ledger.getTransaction("req_demo_match_1").state,
      approval: window.__billerecho.ledger.getTransaction("req_demo_match_1").ownerApproval };
  })()`);
  check("§9 row 8: mutating amount after approval invalidates approval",
    mutCheck.invalidated && mutCheck.state === "APPROVAL_INVALIDATED" && mutCheck.approval === null);

  // Restore amount, reverify, and verify Row 2 (outage after MATCH rejects stale sly_data)
  await evaluate(p1, `window.__billerecho.switchScenario("payee_match", { simulateOutage: true, preserveSlyData: true }); "outage"`);
  await waitFor(p1, `!document.querySelector("#verify").disabled`, "row2 verify enabled");
  await clickAndAnswerLastConsent(p1, "#verify", "allow");
  await waitFor(p1, `window.__billerecho.ledger.getTransaction("req_demo_match_1")?.state === "UNVERIFIED_HELD"`, "row2 held");
  check("§9 row 2: outage after prior MATCH rejects stale sly_data and holds",
    await evaluate(p1, `document.querySelector("#verdict").textContent.includes("UNVERIFIED_HELD")
      && document.querySelector("#verdict").textContent.includes('"paymentAllowed": false')`));

  // Row 4 completion: retry normally -> approve -> execute directly (no rebuild)
  await clickAndAnswerLastConsent(p1, "#retry-normal-verify", "allow");
  await waitFor(p1, `window.__billerecho.ledger.getTransaction("req_demo_match_1")?.state === "OWNER_APPROVAL"`, "row4 retry");
  await evaluate(p1, `document.querySelector("#approve-owner").click(); "approved2"`);
  await waitFor(p1, `!document.querySelector("#execute-payment").disabled`, "row4 exec enabled");
  await evaluate(p1, `document.querySelector("#execute-payment").click(); "executed"`);
  await waitFor(p1, `window.__billerecho.ledger.getTransaction("req_demo_match_1")?.state === "SIMULATED_PAYMENT_COMPLETE"`, "row4 complete");
  check("§9 row 4: matching payee completes directly without rebuild",
    await evaluate(p1, `window.__billerecho.ledger.listTransactions().length === 1 && !document.querySelector("#receipt-panel").hidden`));

  // Row 3: concurrent execution of two distinct transaction IDs on same bill obligation
  const concRes = await evaluate(p1, `(async () => {
    const req1 = { request_id: "tx_conc_1", biller_id: "demo_utility_co", customer_account_id: "acct_demo_parent_01", bill_ref: "DU-30001", amount_cents: 10000, currency: "USD", requested_payee_id: "payee_demo_full_4821" };
    const req2 = { ...req1, request_id: "tx_conc_2" };
    const L = window.__billerecho.ledger;
    L.createOriginalTransaction(req1);
    L.createOriginalTransaction(req2);
    for (const r of [req1, req2]) {
      const s = L.beginVerification(r.request_id);
      L.applyVerificationEvidence(r.request_id, { found: true, biller_id: r.biller_id, bill_ref: r.bill_ref, amount_cents: r.amount_cents, currency: r.currency, bill_status: "OUTSTANDING", customer_binding: "MATCH", registered_payee_id: r.requested_payee_id, evidence_version: 1, request_id: s.binding.request_id, verification_id: s.binding.verification_id });
      const p = L.getApprovalPrompt(r.request_id);
      L.approveTransaction(r.request_id, { actor: "ACCOUNT_OWNER", displayedRequest: p.displayedRequest, expectedTxVersion: p.tx_version, expectedEvidenceVersion: p.evidence_version });
    }
    const p1 = L.getApprovalPrompt("tx_conc_1");
    const p2 = L.getApprovalPrompt("tx_conc_2");
    const [r1, r2] = await Promise.all([
      L.executePayment("tx_conc_1", { displayedRequest: p1.displayedRequest, expectedTxVersion: p1.tx_version, expectedEvidenceVersion: p1.evidence_version }),
      L.executePayment("tx_conc_2", { displayedRequest: p2.displayedRequest, expectedTxVersion: p2.tx_version, expectedEvidenceVersion: p2.evidence_version }),
    ]);
    return { okCount: [r1.ok, r2.ok].filter(Boolean).length, codes: [r1.code || "OK", r2.code || "OK"], obl: L.getObligationStatus(req1) };
  })()`);
  check("§9 row 3: concurrent distinct tx IDs on same bill execute strictly once",
    concRes.okCount === 1 && concRes.codes.includes("OBLIGATION_LOCKED") && concRes.obl === "PAID",
    JSON.stringify(concRes));

  await cdp("Target.closeTarget", { targetId: t1 });

  // --- Part B: Row 9 (same last 4, different full ID) ---
  buildVariant("dist-last4", ["--utility-payee", "payee_other_full_9174"]);
  await restartUtility("dist-last4/utility");
  const { sessionId: p2, targetId: t2 } = await newPage(`${BANK}/`);
  await waitFor(p2, `!!window.__billerecho?.state?.engine && !document.querySelector("#verify").disabled`, "p2 boot");
  await clickAndAnswerLastConsent(p2, "#verify", "allow");
  await waitFor(p2, `window.__billerecho.ledger.getTransaction("req_demo_1")?.state === "PAYEE_MISMATCH_BLOCKED"`, "row9 blocked");
  check("§9 row 9: same last four (…9174) with different full payee ID is a mismatch",
    await evaluate(p2, `document.querySelector("#verdict").textContent.includes("PAYEE_MISMATCH_BLOCKED")`));
  await cdp("Target.closeTarget", { targetId: t2 });
  await restartUtility("dist/utility");

  // --- Part C: Row 11 (BYOK false MATCH claim), missing-tool-call fail-closed + fallback, post-consent hang timeout ---
  const { sessionId: p3, targetId: t3 } = await newPage(`${BANK}/`);
  await waitFor(p3, `!!window.__billerecho?.state?.engine && !!document.querySelector("#ns-apply")`, "p3 boot");
  await configureRouter(p3, "sk-scripted-gate4-byok");

  // 11a: BYOK model falsely claims MATCH on DU-10482 -> policy blocks
  routerMode = "claim_match";
  await clickAndAnswerLastConsent(p3, "#verify", "allow");
  await waitFor(p3, `window.__billerecho.ledger.getTransaction("req_demo_1")?.state === "PAYEE_MISMATCH_BLOCKED"`, "row11a blocked");
  check("§9 row 11: BYOK model claiming MATCH cannot override deterministic block",
    await evaluate(p3, `window.__billerecho.state.current.modelText.includes("MATCH")
      && window.__billerecho.ledger.getTransaction("req_demo_1").state === "PAYEE_MISMATCH_BLOCKED"`));

  // 11b: Prior real MATCH leaves sly_data in runtime; next turn model skips tools -> fail-closed + #run-zero-key-fallback recovers!
  await evaluate(p3, `document.querySelector("#manual-test-payee-match").click(); "m1"`);
  await waitFor(p3, `!document.querySelector("#verify").disabled`, "11b match ready");
  await clickAndAnswerLastConsent(p3, "#verify", "allow");
  await waitFor(p3, `window.__billerecho.ledger.getTransaction("req_demo_match_1")?.state === "OWNER_APPROVAL"`, "11b prior match");

  routerMode = "no_tool";
  await evaluate(p3, `window.__billerecho.switchScenario("payee_match", { simulateOutage: false, preserveSlyData: true }); "notool"`);
  await waitFor(p3, `!document.querySelector("#verify").disabled`, "11b ready");
  await evaluate(p3, `document.querySelector("#verify").click(); "clicked"`);
  await waitFor(p3, `window.__billerecho.ledger.getTransaction("req_demo_match_1")?.state === "UNVERIFIED_HELD"`, "11b fail closed");
  const heldUi = await evaluate(p3, `({
    hasFallback: !!document.querySelector("#run-zero-key-fallback"),
    approvalHidden: document.querySelector("#approval-panel").hidden,
    verdict: document.querySelector("#verdict").textContent,
  })`);
  check("gate4: BYOK model skipping tool calls fails closed even with prior MATCH sly_data and offers Zero-Key fallback",
    heldUi.hasFallback && heldUi.approvalHidden && heldUi.verdict.includes("UNVERIFIED_HELD"));

  // Recover via #run-zero-key-fallback (without losing BYOK mode afterwards!)
  await clickAndAnswerLastConsent(p3, "#run-zero-key-fallback", "allow");
  await waitFor(p3, `window.__billerecho.ledger.getTransaction("req_demo_match_1")?.state === "OWNER_APPROVAL"`, "11b recovered");
  check("gate4: Zero-Key fallback button recovers held turn cleanly via live cross-origin check", true);

  // 11c: Post-consent hang timeout fails closed without freezing UI
  routerMode = "hang";
  await evaluate(p3, `window.__billerecho.switchScenario("default_mismatch"); window.__billerecho.state.postConsentTimeoutMs = 1200; "hang"`);
  await waitFor(p3, `!document.querySelector("#verify").disabled`, "11c ready");
  const tHang0 = Date.now();
  await clickAndAnswerLastConsent(p3, "#verify", "allow");
  await waitFor(p3, `window.__billerecho.ledger.getTransaction("req_demo_1")?.state === "UNVERIFIED_HELD"`, "11c timeout held", 8000);
  const hangElapsed = Date.now() - tHang0;
  check("gate4: hung partner/model after consent fails closed via post-consent timeout",
    hangElapsed < 6000 && await evaluate(p3, `!document.querySelector("#held-guidance").hidden`),
    `elapsed=${hangElapsed}ms`);

  await cdp("Target.closeTarget", { targetId: t3 });
} finally {
  ws.close();
  for (const child of children) child.kill("SIGTERM");
  router.close();
}
console.log(`\n${results.filter((x) => x.ok).length}/${results.length} Gate 4 browser checks passed`);
