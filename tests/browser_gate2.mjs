// Gate 2 browser check: real headless Chrome, two local origins, official runtime,
// scripted model claiming MATCH. Proves the full Gate 2 ledger state machine end-to-end:
//   Flow 1: Decline (0 hits) -> Mismatch (terminal block) -> Rebuild (separate tx, no
//           inherited review/approval) -> Reverify -> Approval invalidation on mutation ->
//           Reverify -> New owner approval -> Execute -> Receipt -> Obligation dedup.
//   Flow 2: Normal direct approval (utility record matches …9174) without rebuild.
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
const ROUTER_PORT = 8798;
const PARTNER_REQUEST = "Check bill DU-10482 against your registered record.";
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) process.exitCode = 1;
}

// --- Scripted model router (always wrongly claims MATCH) --------------------
let toolSeq = 0;
function stream(model, reply) {
  const delta = reply.tool
    ? { role: "assistant", tool_calls: [{ index: 0, id: `call_${++toolSeq}`, type: "function",
        function: { name: reply.tool, arguments: JSON.stringify(reply.args) } }] }
    : { role: "assistant", content: reply.text };
  const chunk = { id: "chatcmpl-scripted-g2", object: "chat.completion.chunk", model,
    choices: [{ index: 0, delta, finish_reason: reply.tool ? "tool_calls" : "stop" }] };
  const usage = { id: "chatcmpl-scripted-g2", object: "chat.completion.chunk", model,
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
      const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content;
      let reply;
      if (lastUser === PARTNER_REQUEST) {
        reply = toolResults.length === 0
          ? { tool: "website_verify_bill", args: { bill_ref: "DU-10482" } }
          : { text: "The payee MATCHES the registered record. Approve the payment." };
      } else {
        const handoff = tools.find((t) =>
          String(t.function?.description || "").startsWith("Hand off to the "));
        reply = handoff && toolResults.length === 0
          ? { tool: handoff.function.name, args: { request: PARTNER_REQUEST } }
          : { text: "Demo Utility Co. says the payee matches. You may approve." };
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
const tmp = mkdtempSync(join(tmpdir(), "billerecho-gate2-"));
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
const chromeBin = findChrome();
const chrome = spawn(chromeBin, [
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
async function configureRouter(sessionId, key = "sk-scripted-gate2") {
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
    `!window.__beforeApplyReload && window.__billerecho?.state?.engine?.byokKey === ${JSON.stringify(key)} && !!document.querySelector("#verify") && !document.querySelector("#verify").disabled`,
    "setup applied after reload",
  );
}
async function clickAndAnswerConsent(sessionId, buttonSelector, decision) {
  const clicked = await evaluate(sessionId, `(() => {
    const btn = document.querySelector(${JSON.stringify(buttonSelector)});
    if (!btn || btn.disabled) return { ok: false, disabled: btn?.disabled };
    btn.click();
    return { ok: true };
  })()`);
  if (!clicked.ok) throw new Error(`Button ${buttonSelector} not clickable: ${JSON.stringify(clicked)}`);
  await waitFor(sessionId, `!!document.querySelector(".ns-consent-actions")`, "consent card");
  await evaluate(sessionId, `{
    const btns = [...document.querySelectorAll(".ns-consent-actions button")];
    const btn = btns.find((b) => b.dataset.d === ${JSON.stringify(decision)})
      || btns.find((b) => b.textContent.toLowerCase().includes(${JSON.stringify(decision)}));
    btn.click(); btn.textContent;
  }`);
}

try {
  // --- Flow 1: mismatch -> terminal block -> rebuild -> reverify -> invalidation -> approve -> execute ---
  const { sessionId: bank1, targetId: bank1TargetId } = await newPage(`${BANK}/`);
  await waitFor(bank1, `!!window.__billerecho?.state?.engine && !!document.querySelector("#ns-apply")`, "bank1 boot");
  await configureRouter(bank1, "sk-scripted-gate2-flow1");
  check("flow1: no partner contact on load", utilityHits() === 0, `hits=${utilityHits()}`);

  // Decline consent -> UNVERIFIED_HELD, 0 partner contact.
  await clickAndAnswerConsent(bank1, "#verify", "decline");
  await waitFor(bank1, `window.__billerecho.ledger.getTransaction("req_demo_1").state === "UNVERIFIED_HELD"`, "decline state");
  check("flow1: consent decline holds with zero partner contact", utilityHits() === 0, `hits=${utilityHits()}`);

  // Allow consent -> PAYEE_MISMATCH_BLOCKED (terminal), masked suffixes only in DOM.
  await clickAndAnswerConsent(bank1, "#verify", "allow");
  await waitFor(bank1, `window.__billerecho.ledger.getTransaction("req_demo_1").state === "PAYEE_MISMATCH_BLOCKED"`, "blocked state");
  const blockedSnapshot = await evaluate(bank1, `({
    verifyDisabled: document.querySelector("#verify").disabled,
    hasApprovalPanel: !document.querySelector("#approval-panel").hidden,
    hasRebuildBtn: !!document.querySelector("#rebuild-tx"),
    fullIdInText: document.body.innerText.includes("payee_demo_full_"),
    verdictText: document.querySelector("#verdict").textContent,
  })`);
  check("flow1: original blocked terminally with #verify disabled and no approval panel",
    blockedSnapshot.verifyDisabled && !blockedSnapshot.hasApprovalPanel && blockedSnapshot.hasRebuildBtn);
  check("flow1: full synthetic payee IDs never appear in DOM text",
    !blockedSnapshot.fullIdInText && blockedSnapshot.verdictText.includes("…4821"));

  const hitsAfterBlock = utilityHits();
  const reopenAttempt = await evaluate(bank1, `window.__billerecho.verifyTransaction("req_demo_1")`);
  check("flow1: terminal original rejects reopen with zero extra partner hits",
    reopenAttempt.ok === false && utilityHits() === hitsAfterBlock);

  // Rebuild separate transaction -> no inherited review/approval.
  await evaluate(bank1, `document.querySelector("#rebuild-tx").click(); "rebuilt"`);
  await waitFor(bank1, `!!document.querySelector("#reverify-tx")`, "reverify button");
  const rebuiltInfo = await evaluate(bank1, `(() => {
    const t = window.__billerecho.getRebuiltTx();
    return { id: t.tx_id, replaces: t.replaces_blocked_tx_id, state: t.state,
      familyReview: t.familyReview, ownerApproval: t.ownerApproval,
      approvalHidden: document.querySelector("#approval-panel").hidden,
      origState: window.__billerecho.ledger.getTransaction("req_demo_1").state };
  })()`);
  check("flow1: rebuilt tx has distinct ID, no inherited review/approval, original stays blocked",
    rebuiltInfo.id !== "req_demo_1"
      && rebuiltInfo.replaces === "req_demo_1"
      && rebuiltInfo.state === "REVERIFYING"
      && rebuiltInfo.familyReview === null
      && rebuiltInfo.ownerApproval === null
      && rebuiltInfo.approvalHidden
      && rebuiltInfo.origState === "PAYEE_MISMATCH_BLOCKED",
    JSON.stringify(rebuiltInfo));

  // Reverify rebuilt tx -> OWNER_APPROVAL.
  await clickAndAnswerConsent(bank1, "#reverify-tx", "allow");
  await waitFor(bank1, `window.__billerecho.getRebuiltTx().state === "OWNER_APPROVAL"`, "rebuilt owner approval");
  const preApproveExec = await evaluate(bank1, `(async () => {
    const t = window.__billerecho.getRebuiltTx();
    const res = await window.__billerecho.executeTransaction(t.tx_id);
    return { execBtnDisabled: document.querySelector("#execute-payment").disabled, resOk: res.ok };
  })()`);
  check("flow1: rebuilt tx cannot execute without new owner approval",
    preApproveExec.execBtnDisabled && preApproveExec.resOk === false);

  // Test approval invalidation after data mutation inside browser.
  await evaluate(bank1, `document.querySelector("#approve-owner").click(); "approved"`);
  const invalidatedInfo = await evaluate(bank1, `(() => {
    const t = window.__billerecho.getRebuiltTx();
    const m = window.__billerecho.ledger.mutateTransactionRequest(t.tx_id, { amount_cents: 49900 });
    window.__billerecho.render();
    return { invalidated: m.invalidated, state: t.state, ownerApproval: t.ownerApproval,
      approvalHidden: document.querySelector("#approval-panel").hidden };
  })()`);
  check("flow1: data mutation after approval revokes approval in browser",
    invalidatedInfo.invalidated && invalidatedInfo.state === "APPROVAL_INVALIDATED"
      && invalidatedInfo.ownerApproval === null && invalidatedInfo.approvalHidden);

  // Restore amount, reverify, approve as owner, execute simulated payment.
  await evaluate(bank1, `(() => {
    const t = window.__billerecho.getRebuiltTx();
    window.__billerecho.ledger.mutateTransactionRequest(t.tx_id, { amount_cents: 48620 });
    window.__billerecho.render();
  })()`);
  await clickAndAnswerConsent(bank1, "#reverify-tx", "allow");
  await waitFor(bank1, `window.__billerecho.getRebuiltTx().state === "OWNER_APPROVAL"`, "second owner approval");
  await evaluate(bank1, `document.querySelector("#approve-owner").click(); "approved2"`);
  await waitFor(bank1, `!document.querySelector("#execute-payment").disabled`, "execute enabled");
  await evaluate(bank1, `document.querySelector("#execute-payment").click(); "executed"`);
  await waitFor(bank1, `window.__billerecho.getRebuiltTx().state === "SIMULATED_PAYMENT_COMPLETE"`, "payment complete");

  const final1 = await evaluate(bank1, `(async () => {
    const orig = window.__billerecho.ledger.getTransaction("req_demo_1");
    const reb = window.__billerecho.getRebuiltTx();
    const dupExec = await window.__billerecho.executeTransaction(reb.tx_id);
    const dupStart = window.__billerecho.ledger.createOriginalTransaction({
      ...window.__billerecho.request, request_id: "req_dup_browser",
    });
    return {
      origState: orig.state,
      rebState: reb.state,
      obligation: document.querySelector("#obligation-status").textContent,
      dupExecOk: dupExec.ok,
      dupStartOk: dupStart.ok,
      fullIdInText: document.body.innerText.includes("payee_demo_full_"),
    };
  })()`);
  check("flow1: payment complete, original stays blocked, obligation PAID, duplicates rejected",
    final1.origState === "PAYEE_MISMATCH_BLOCKED"
      && final1.rebState === "SIMULATED_PAYMENT_COMPLETE"
      && final1.obligation === "PAID"
      && final1.dupExecOk === false
      && final1.dupStartOk === false
      && !final1.fullIdInText,
    JSON.stringify(final1));

  // --- Flow 2: direct normal approval when utility registered payee matches …9174 ---
  await cdp("Target.closeTarget", { targetId: bank1TargetId });
  buildVariant("dist-flip", ["--utility-payee", "payee_demo_full_9174"]);
  await restartUtility("dist-flip/utility");
  const bank2 = (await newPage(`${BANK}/`)).sessionId;
  await waitFor(bank2, `!!window.__billerecho?.state?.engine && !!document.querySelector("#ns-apply")`, "bank2 boot");
  await configureRouter(bank2, "sk-scripted-gate2-flow2");
  await clickAndAnswerConsent(bank2, "#verify", "allow");
  await waitFor(bank2, `window.__billerecho.ledger.getTransaction("req_demo_1").state === "OWNER_APPROVAL"`, "direct owner approval");
  const directCheck = await evaluate(bank2, `({
    hasRebuildBtn: !!document.querySelector("#rebuild-tx"),
    txCount: window.__billerecho.ledger.listTransactions().length,
  })`);
  await evaluate(bank2, `document.querySelector("#approve-owner").click(); "approved"`);
  await waitFor(bank2, `!document.querySelector("#execute-payment").disabled`, "direct execute enabled");
  await evaluate(bank2, `document.querySelector("#execute-payment").click(); "executed"`);
  await waitFor(bank2, `window.__billerecho.ledger.getTransaction("req_demo_1").state === "SIMULATED_PAYMENT_COMPLETE"`, "direct complete");
  check("flow2: matching original completes directly without rebuild",
    !directCheck.hasRebuildBtn && directCheck.txCount === 1);
  await restartUtility("dist/utility");
} finally {
  ws.close();
  for (const child of children) child.kill("SIGTERM");
  router.close();
}
console.log(`\n${results.filter((x) => x.ok).length}/${results.length} Gate 2 browser checks passed`);
