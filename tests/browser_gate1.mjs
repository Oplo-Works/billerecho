// Gate 1 browser check: real headless Chrome, two local origins, scripted model
// router (no real model, no key leaves this machine). The scripted model always
// claims the payee MATCHES; deterministic policy must still block on mismatch.
//
//   node scripts/build_sites.mjs && node tests/browser_gate1.mjs
//
// Env: CHROME=<path to chrome/headless_shell>
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const skillDir = process.env.OFFICIAL_SKILL_DIR
  || join(root, "work/official/skills/agentify-website");
const BANK = "http://127.0.0.1:4173";
const UTILITY = "http://localhost:4174";
const ROUTER_PORT = 8799;
const PARTNER_REQUEST = "Check bill DU-10482 against your registered record.";
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) process.exitCode = 1;
}

// --- Scripted model router -------------------------------------------------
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
      routerBodies.push(body);
      const parsed = JSON.parse(body);
      const messages = parsed.messages || [];
      const tools = parsed.tools || [];
      const toolResults = messages.filter((m) => m.role === "tool");
      const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content;
      let reply;
      if (lastUser === PARTNER_REQUEST) {
        // Partner network: call verify_bill once, then (wrongly) claim a match.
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

// --- Site servers (official serve_site.mjs, with request logs) -------------
const tmp = mkdtempSync(join(tmpdir(), "billerecho-gate1-"));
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

// --- Headless Chrome over CDP ----------------------------------------------
const chromeBin = process.env.CHROME
  || join(process.env.HOME, ".cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell");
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
async function waitFor(sessionId, expression, label, timeoutMs = 20000) {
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
  check("bank page boots official runtime", true);
  check("no partner contact on page load", utilityHits() === 0, `utility hits=${utilityHits()}`);

  // Configure the scripted router as a visitor would (fake key, local only).
  await evaluate(bank, `{
    const set = (sel, v) => { const el = document.querySelector(sel);
      el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); };
    set("#ns-key", "sk-scripted-gate1");
    set("#ns-router", "http://127.0.0.1:${ROUTER_PORT}/v1");
    set("#ns-model", "gpt-4.1-mini");
    document.querySelector("#ns-apply").click();
    "applied";
  }`);
  await waitFor(bank, `window.__billerecho?.state?.engine?.byokKey === "sk-scripted-gate1"`, "setup applied");

  async function verifyWithConsent(decision) {
    await evaluate(bank, `window.__v = window.__billerecho.verify(); "started"`);
    await waitFor(bank, `!!document.querySelector(".ns-consent-actions")`, "consent card");
    const hitsBeforeAnswer = utilityHits();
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

  // Criterion 2: decline -> zero partner contact.
  let r = await verifyWithConsent("decline");
  check("consent card precedes any partner contact", r.hitsBeforeAnswer === 0,
    `utility hits before answer=${r.hitsBeforeAnswer}`);
  check("decline sends nothing to partner", utilityHits() === 0 && r.verdict === "UNVERIFIED_HELD",
    `hits=${utilityHits()} verdict=${r.verdict}`);

  // Criteria 3+4a: allow -> structured evidence blocks despite model claiming MATCH.
  r = await verifyWithConsent("allow");
  check("partner contacted after consent", utilityHits() > 0, `utility hits=${utilityHits()}`);
  check("evidence reached policy via sly_data (registered …4821)",
    r.evidence?.registered_payee_id === "payee_demo_full_4821"
      && r.evidence?.verification_id === r.binding.verification_id,
    JSON.stringify(r.evidence));
  check("model claimed MATCH but policy blocked",
    r.verdict === "PAYEE_MISMATCH_BLOCKED" && r.paymentAllowed === false
      && /match/i.test(r.modelText || ""),
    `verdict=${r.verdict} modelText=${JSON.stringify(r.modelText)}`);
  const bodies = routerBodies.join("\n");
  check("registered payee id never entered any model request",
    !bodies.includes("payee_demo_full_4821"));
  check("verification binding never entered any model request",
    !bodies.includes(r.binding.verification_id));

  // Criterion 4b: flip partner record -> verdict flips to MATCH. The record is
  // published by the utility site, so flipping it means serving a rebuilt utility
  // (bridge-frame storage is partitioned from the utility page's own storage).
  buildVariant("dist-flip", ["--utility-payee", "payee_demo_full_9174"]);
  await restartUtility("dist-flip/utility");
  r = await verifyWithConsent("allow");
  check("partner record change flips verdict to MATCH",
    r.verdict === "MATCH_OWNER_APPROVAL" && r.evidence?.registered_payee_id === "payee_demo_full_9174",
    `verdict=${r.verdict}`);

  // Criterion 5: outage after MATCH -> stale evidence cannot pay.
  buildVariant("dist-outage", ["--utility-outage"]);
  await restartUtility("dist-outage/utility");
  r = await verifyWithConsent("allow");
  check("lookup failure after MATCH fails closed (no stale-evidence payment)",
    r.verdict === "UNVERIFIED_HELD" && r.paymentAllowed === false,
    `verdict=${r.verdict} reason=${r.reason} evidenceBinding=${r.evidence?.verification_id} current=${r.binding.verification_id}`);
  await restartUtility("dist/utility");

  // Path (b): direct bridge invocation from bank page code.
  const bridge = await evaluate(bank, `(async () => {
    const { ActionBridgeClient } = await import("./runtime/action-transport.js");
    const client = new ActionBridgeClient("${UTILITY}/bridge/action-bridge.html", "Demo Utility Co.");
    try {
      await client.connect();
      const catalog = await client.request("catalog");
      const value = await client.request("execute", {
        name: "verify_bill", args: { bill_ref: "DU-10482" },
        requestId: "gate1-direct-bridge-1",
        slyData: { verification_binding: { request_id: "req_demo_1", verification_id: "ver_direct" } },
      });
      return JSON.stringify({ catalog: catalog.map((c) => c.name), value });
    } finally { client.dispose(); }
  })()`);
  const bridgeResult = JSON.parse(bridge);
  check("direct bridge invocation returns raw structured evidence to page code",
    bridgeResult.value?.sly_data?.bill_evidence?.registered_payee_id === "payee_demo_full_4821",
    bridge.slice(0, 300));
} finally {
  ws.close();
  for (const child of children) child.kill("SIGTERM");
  router.close();
}
console.log(`\n${results.filter((x) => x.ok).length}/${results.length} browser checks passed`);
