// Gate 1 browser check against DEPLOYED origins (Cloudflare Pages).
// Scripted model router is intercepted at CDP Fetch layer (https page cannot
// call a local http router); the scripted model always claims MATCH.
// Flip/outage variants are redeployed to the utility Pages project between
// phases by the caller via env PHASE=base|flip|outage (one phase per run,
// fresh Chrome profile each run).
//
//   PHASE=base node tests/browser_gate1_deployed.mjs
// Env: CHROME=<chrome binary or wrapper with proxy flags>
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BANK = "https://billerecho-demo-bank.pages.dev";
const UTILITY = "https://billerecho-demo-utility.pages.dev";
const PHASE = process.env.PHASE || "base";
const PARTNER_REQUEST = "Check bill DU-10482 against your registered record.";
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) process.exitCode = 1;
}

// --- Scripted model (same replies as browser_gate1.mjs) --------------------
const routerBodies = [];
let toolSeq = 0;
function stream(model, reply) {
  const delta = reply.tool
    ? { role: "assistant", tool_calls: [{ index: 0, id: `call_${++toolSeq}`, type: "function",
        function: { name: reply.tool, arguments: JSON.stringify(reply.args) } }] }
    : { role: "assistant", content: reply.text };
  const chunk = { id: "chatcmpl-scripted", object: "chat.completion.chunk", model,
    choices: [{ index: 0, delta, finish_reason: reply.tool ? "tool_calls" : "stop" }] };
  const usage = { id: "chatcmpl-scripted", object: "chat.completion.chunk", model,
    choices: [], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } };
  return `data: ${JSON.stringify(chunk)}\n\ndata: ${JSON.stringify(usage)}\n\ndata: [DONE]\n\n`;
}
function scriptedReply(body) {
  routerBodies.push(body);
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
  return stream(parsed.model, reply);
}

// --- Chrome over CDP --------------------------------------------------------
const tmp = mkdtempSync(join(tmpdir(), "billerecho-deployed-"));
const chromeBin = process.env.CHROME
  || join(process.env.HOME, ".cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell");
const chrome = spawn(chromeBin, [
  "--headless", "--disable-gpu", "--no-sandbox",
  "--remote-debugging-port=0", `--user-data-dir=${join(tmp, "profile")}`,
  "about:blank",
], { stdio: ["ignore", "pipe", "pipe"] });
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
const eventHandlers = [];
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  else if (msg.method) for (const h of eventHandlers) h(msg);
});
function cdp(method, params = {}, sessionId) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  return new Promise((r) => pending.set(id, r));
}

// Count utility-origin requests across all targets; intercept scripted router.
let utilityRequests = 0;
const corsHeaders = [
  { name: "access-control-allow-origin", value: "*" },
  { name: "access-control-allow-headers", value: "authorization,content-type" },
  { name: "access-control-allow-methods", value: "GET,POST,OPTIONS" },
];
async function enableFetch(sessionId) {
  await cdp("Fetch.enable", { patterns: [
    { urlPattern: "*router.invalid*" },
    { urlPattern: "*billerecho-demo-utility.pages.dev*" },
  ] }, sessionId);
}
eventHandlers.push(async (msg) => {
  if (msg.method === "Target.attachedToTarget") {
    await enableFetch(msg.params.sessionId).catch(() => {});
    return;
  }
  if (msg.method !== "Fetch.requestPaused") return;
  const { requestId, request } = msg.params;
  const sid = msg.sessionId;
  if (request.url.includes("billerecho-demo-utility.pages.dev")) {
    utilityRequests++;
    await cdp("Fetch.continueRequest", { requestId }, sid);
    return;
  }
  // Scripted router.
  let status = 200, headers = [...corsHeaders], body = "";
  if (request.method === "OPTIONS") { status = 204; }
  else if (request.url.endsWith("/v1/models")) {
    headers.push({ name: "content-type", value: "application/json" });
    body = JSON.stringify({ object: "list", data: [{ id: "gpt-4.1-mini", object: "model" }] });
  } else if (request.url.endsWith("/v1/chat/completions")) {
    headers.push({ name: "content-type", value: "text/event-stream" });
    body = scriptedReply(request.postData || "{}");
  } else status = 404;
  await cdp("Fetch.fulfillRequest", {
    requestId, responseCode: status, responseHeaders: headers,
    body: Buffer.from(body).toString("base64"),
  }, sid);
});
await cdp("Target.setAutoAttach", { autoAttach: true, flatten: true, waitForDebuggerOnStart: false });

async function newPage(url) {
  const { result } = await cdp("Target.createTarget", { url: "about:blank" });
  const { result: attached } = await cdp("Target.attachToTarget",
    { targetId: result.targetId, flatten: true });
  const sessionId = attached.sessionId;
  await cdp("Runtime.enable", {}, sessionId);
  await cdp("Page.enable", {}, sessionId);
  await cdp("Target.setAutoAttach", { autoAttach: true, flatten: true, waitForDebuggerOnStart: false }, sessionId);
  await enableFetch(sessionId);
  await cdp("Page.navigate", { url }, sessionId);
  return sessionId;
}
async function evaluate(sessionId, expression) {
  const { result, exceptionDetails } = await cdp("Runtime.evaluate",
    { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (exceptionDetails || result?.exceptionDetails) {
    throw new Error(JSON.stringify(exceptionDetails || result.exceptionDetails).slice(0, 500));
  }
  return result.result.value;
}
async function waitFor(sessionId, expression, label, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await evaluate(sessionId, expression)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timeout waiting for ${label}`);
}

try {
  const bank = await newPage(`${BANK}/`);
  await waitFor(bank, `!!window.__billerecho?.state?.engine && !!document.querySelector("#ns-apply")`, "bank boot");
  check(`[${PHASE}] deployed bank page boots official runtime`, true);
  if (PHASE === "base") {
    check("[base] no partner contact on page load", utilityRequests === 0,
      `utility requests=${utilityRequests}`);
  }
  await evaluate(bank, `{
    const set = (sel, v) => { const el = document.querySelector(sel);
      el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); };
    set("#ns-key", "sk-scripted-gate1");
    set("#ns-router", "https://router.invalid/v1");
    set("#ns-model", "gpt-4.1-mini");
    document.querySelector("#ns-apply").click();
    "applied";
  }`);
  await waitFor(bank, `window.__billerecho?.state?.engine?.byokKey === "sk-scripted-gate1"`, "setup applied");

  async function verifyWithConsent(decision) {
    await evaluate(bank, `window.__v = window.__billerecho.verify(); "started"`);
    await waitFor(bank, `!!document.querySelector(".ns-consent-actions")`, "consent card");
    const hitsBeforeAnswer = utilityRequests;
    await evaluate(bank, `{
      const btns = [...document.querySelectorAll(".ns-consent-actions button")];
      const btn = btns.find((b) => b.dataset.d === ${JSON.stringify(decision)})
        || btns.find((b) => b.textContent.toLowerCase().includes(${JSON.stringify(decision)}));
      btn.click(); btn.textContent;
    }`);
    const current = await evaluate(bank,
      `window.__v.then((c) => JSON.stringify({ verdict: c.result.verdict,
        paymentAllowed: c.result.paymentAllowed, reason: c.result.reason,
        binding: c.binding, evidence: c.evidence, modelText: c.modelText }))`);
    return { ...JSON.parse(current), hitsBeforeAnswer };
  }

  if (PHASE === "base") {
    let r = await verifyWithConsent("decline");
    check("[base] consent card precedes any partner contact", r.hitsBeforeAnswer === 0,
      `utility requests before answer=${r.hitsBeforeAnswer}`);
    check("[base] decline sends nothing to partner",
      utilityRequests === 0 && r.verdict === "UNVERIFIED_HELD",
      `requests=${utilityRequests} verdict=${r.verdict}`);

    r = await verifyWithConsent("allow");
    check("[base] partner contacted after consent", utilityRequests > 0,
      `utility requests=${utilityRequests}`);
    check("[base] evidence reached policy via sly_data (registered …4821)",
      r.evidence?.registered_payee_id === "payee_demo_full_4821"
        && r.evidence?.verification_id === r.binding.verification_id,
      JSON.stringify(r.evidence));
    check("[base] model claimed MATCH but policy blocked",
      r.verdict === "PAYEE_MISMATCH_BLOCKED" && r.paymentAllowed === false
        && /match/i.test(r.modelText || ""),
      `verdict=${r.verdict} modelText=${JSON.stringify(r.modelText)}`);
    const bodies = routerBodies.join("\n");
    check("[base] registered payee id never entered any model request",
      !bodies.includes("payee_demo_full_4821"));
    check("[base] verification binding never entered any model request",
      !bodies.includes(r.binding.verification_id));

    const bridge = await evaluate(bank, `(async () => {
      const { ActionBridgeClient } = await import("./runtime/action-transport.js");
      const client = new ActionBridgeClient("${UTILITY}/bridge/action-bridge.html", "Demo Utility Co.");
      try {
        await client.connect();
        const catalog = await client.request("catalog");
        const value = await client.request("execute", {
          name: "verify_bill", args: { bill_ref: "DU-10482" },
          requestId: "gate1-direct-bridge-deployed",
          slyData: { verification_binding: { request_id: "req_demo_1", verification_id: "ver_direct" } },
        });
        return JSON.stringify({ catalog: catalog.map((c) => c.name), value });
      } finally { client.dispose(); }
    })()`);
    const bridgeResult = JSON.parse(bridge);
    check("[base] direct bridge returns raw structured evidence to page code",
      bridgeResult.value?.sly_data?.bill_evidence?.registered_payee_id === "payee_demo_full_4821",
      bridge.slice(0, 300));
  } else if (PHASE === "flip") {
    // First a MATCH under flipped record, proving record change flips verdict.
    const r = await verifyWithConsent("allow");
    check("[flip] partner record change flips verdict to MATCH",
      r.verdict === "MATCH_OWNER_APPROVAL" && r.evidence?.registered_payee_id === "payee_demo_full_9174",
      `verdict=${r.verdict} evidence=${JSON.stringify(r.evidence)}`);
    globalThis.__flipBinding = r.binding.verification_id;
  } else if (PHASE === "outage") {
    // Fresh page: first lookup is outage. Stale-evidence-after-MATCH is proven
    // locally; deployed outage must fail closed with no payment.
    const r = await verifyWithConsent("allow");
    check("[outage] lookup failure fails closed (no payment)",
      r.verdict === "UNVERIFIED_HELD" && r.paymentAllowed === false,
      `verdict=${r.verdict} reason=${r.reason}`);
  }
} finally {
  ws.close();
  chrome.kill("SIGTERM");
}
console.log(`\n${results.filter((x) => x.ok).length}/${results.length} deployed browser checks passed (phase=${PHASE})`);
