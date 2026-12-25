// Gate 3 browser check: real headless Chrome, two local origins, ZERO API KEY.
// Proves the complete first-time judge experience end-to-end with live cross-origin
// verify_bill calls (NO scripted model router and NO BYOK key):
//   1. First screen hero copy, B2A opening, read-only family card, masked IDs on both origins.
//   2. Enriched consent disclosure (origin + 0-PII fields + sha256 hash) & Decline = 0 hits.
//   3. Full 60-second Zero-Key flow: Mismatch block -> Evidence panel -> Separate rebuild ->
//      Reverify -> New owner approval -> Execute -> Side-by-side receipt.
//   4. Manual Test 3: Duplicate resubmission after PAID rejected (OBLIGATION_LOCKED).
//   5. Manual Test 1: Official payee change (DU-10483) flips live verdict to MATCH.
//   6. Manual Test 2: External lookup failure right after MATCH rejects stale sly_data and
//      provides non-dead-end retry recovery.
//   7. Reset demo & re-run reproducibility + "Use my own AI model" settings CTA.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome } from "./find_chrome.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const skillDir = process.env.OFFICIAL_SKILL_DIR
  || join(root, "work/official/skills/agentify-website");
const BANK = "http://127.0.0.1:4173";
const UTILITY = "http://localhost:4174";
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) process.exitCode = 1;
}

const tmp = mkdtempSync(join(tmpdir(), "billerecho-gate3-"));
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
serve("dist/utility", 4174, "localhost", utilityLog);
const utilityHits = () => existsSync(utilityLog)
  ? readFileSync(utilityLog, "utf8").split("\n").filter(Boolean).length : 0;
await new Promise((r) => setTimeout(r, 800));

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
async function clickAndAnswerLastConsent(sessionId, buttonSelector, decision) {
  const beforeCount = await evaluate(sessionId, `document.querySelectorAll(".ns-consent-actions").length`);
  await evaluate(sessionId, `(() => {
    const btn = document.querySelector(${JSON.stringify(buttonSelector)});
    if (!btn || btn.disabled) throw new Error("Button not clickable: " + ${JSON.stringify(buttonSelector)});
    btn.click();
    return "clicked";
  })()`);
  await waitFor(
    sessionId,
    `document.querySelectorAll(".ns-consent-actions").length > ${beforeCount}`,
    `consent card for ${buttonSelector}`,
  );
  const disclosure = await evaluate(sessionId, `(() => {
    const cards = document.querySelectorAll(".ns-consent");
    const last = cards[cards.length - 1];
    return {
      text: last?.innerText || "",
      hits: null,
    };
  })()`);
  const hitsBeforeAnswer = utilityHits();
  await evaluate(sessionId, `(() => {
    const actions = document.querySelectorAll(".ns-consent-actions");
    const last = actions[actions.length - 1];
    const btn = [...last.querySelectorAll("button")].find((b) => b.dataset.d === ${JSON.stringify(decision)})
      || [...last.querySelectorAll("button")].find((b) => b.textContent.toLowerCase().includes(${JSON.stringify(decision)}));
    btn.click();
    return btn.textContent;
  })()`);
  return { disclosureText: disclosure.text, hitsBeforeAnswer };
}

try {
  // Open Bank page FIRST with ZERO API key so utilityHits() === 0 is an absolute proof.
  const bank = await newPage(`${BANK}/`);
  await waitFor(bank, `!!window.__billerecho?.state?.engine && !document.querySelector("#verify").disabled`, "bank boot");
  check("zero-key: no partner contact on page load", utilityHits() === 0, `hits=${utilityHits()}`);

  const hero = await evaluate(bank, `({
    h1: document.querySelector("h1")?.textContent?.trim(),
    body: document.body.innerText,
    hasTryBtn: document.querySelector("#btn-try-demo")?.textContent?.trim(),
    hasByokBtn: document.querySelector("#btn-use-byok")?.textContent?.trim(),
    hasFamilyCard: !document.querySelector("#family-review-card")?.hidden,
    hasFullId: document.body.innerText.includes("payee_demo_full_"),
    modeBanner: document.querySelector("#execution-mode-banner")?.innerText || "",
    byokKey: window.__billerecho.state.engine.byokKey,
  })`);
  check("first screen has exact hero copy, CTAs, B2A opening, read-only family card, and zero-key banner",
    hero.h1 === "Real bill. Right amount. Wrong recipient."
      && hero.body.includes("Your utility bill is genuine. But where is your $486.20 going?")
      && hero.body.includes("BillerEcho checks directly with the utility company before you approve the payment.")
      && hero.body.includes("Fictional institutions. Synthetic records. Simulated payments. Live cross-site verification.")
      && hero.body.includes("To human eyes, the bill was genuine. To the agent, the recipient did not match.")
      && hero.hasTryBtn === "Try the 60-second demo"
      && hero.hasByokBtn === "Use my own AI model"
      && hero.hasFamilyCard
      && !hero.hasFullId
      && /Zero-Key Deterministic Mode/i.test(hero.modeBanner)
      && !hero.byokKey);

  // Step 1-2: Start demo -> Verify -> verify disclosure -> Decline (0 partner hits).
  await evaluate(bank, `document.querySelector("#btn-try-demo").click(); "started"`);
  const declineRes = await clickAndAnswerLastConsent(bank, "#verify", "decline");
  await waitFor(bank, `window.__billerecho.ledger.getTransaction("req_demo_1")?.state === "UNVERIFIED_HELD"`, "decline held");
  check("consent card discloses origin + 0-PII fields + sha256 payee hash before contact",
    declineRes.hitsBeforeAnswer === 0
      && declineRes.disclosureText.includes("localhost:4174")
      && declineRes.disclosureText.includes("syn_link_acct_parent_01")
      && declineRes.disclosureText.includes("DU-10482")
      && declineRes.disclosureText.includes("$486.20")
      && /sha256:[0-9a-f]{16}/.test(declineRes.disclosureText));
  check("decline sends zero packets to partner and shows recovery guidance",
    utilityHits() === 0
      && await evaluate(bank, `!document.querySelector("#held-guidance").hidden`));

  // Step 3-6: Complete full 60-second Zero-Key live cross-origin flow.
  await clickAndAnswerLastConsent(bank, "#verify", "allow");
  await waitFor(bank, `window.__billerecho.ledger.getTransaction("req_demo_1")?.state === "PAYEE_MISMATCH_BLOCKED"`, "mismatch blocked");
  const hitsAfterVerify = utilityHits();
  const blockSnap = await evaluate(bank, `({
    evidenceOpen: document.querySelector("#evidence-panel").open,
    evidenceText: document.querySelector("#evidence-panel").innerText,
    verifyDisabled: document.querySelector("#verify").disabled,
    approvalHidden: document.querySelector("#approval-panel").hidden,
    hasFullId: document.body.innerText.includes("payee_demo_full_"),
  })`);
  check("zero-key live cross-origin verification blocks mismatch and populates evidence panel",
    hitsAfterVerify > 0
      && blockSnap.evidenceOpen
      && blockSnap.evidenceText.includes("Why was this blocked?")
      && blockSnap.evidenceText.includes("…9174")
      && blockSnap.evidenceText.includes("…4821")
      && blockSnap.evidenceText.includes("Demo Utility Co.")
      && blockSnap.evidenceText.includes("Model text is NOT a policy input")
      && blockSnap.verifyDisabled
      && blockSnap.approvalHidden
      && !blockSnap.hasFullId,
    `utility hits=${hitsAfterVerify}`);

  await evaluate(bank, `document.querySelector("#rebuild-tx").click(); "rebuilt"`);
  await waitFor(bank, `!!document.querySelector("#reverify-tx")`, "reverify btn");
  await clickAndAnswerLastConsent(bank, "#reverify-tx", "allow");
  await waitFor(bank, `window.__billerecho.getRebuiltTx()?.state === "OWNER_APPROVAL"`, "rebuilt owner approval");
  await evaluate(bank, `document.querySelector("#approve-owner").click(); "approved"`);
  await waitFor(bank, `!document.querySelector("#execute-payment").disabled`, "execute enabled");
  await evaluate(bank, `document.querySelector("#execute-payment").click(); "executed"`);
  await waitFor(bank, `!document.querySelector("#receipt-panel").hidden`, "receipt shown");
  const receiptText = await evaluate(bank, `document.querySelector("#receipt-panel").innerText`);
  check("side-by-side receipt shows permanently blocked original and completed rebuilt tx",
    receiptText.includes("PAYEE_MISMATCH_BLOCKED")
      && receiptText.includes("$0.00")
      && receiptText.includes("SIMULATED_PAYMENT_COMPLETE")
      && receiptText.includes("…4821")
      && receiptText.includes("PAID"));

  // Manual Test 3: Resubmit same bill after PAID -> OBLIGATION_LOCKED.
  await evaluate(bank, `document.querySelector("#manual-test-duplicate").click(); "dup"`);
  const dupText = await evaluate(bank, `document.querySelector("#duplicate-rejection-banner").innerText`);
  check("manual test 3: duplicate resubmission after PAID is rejected (OBLIGATION_LOCKED)",
    dupText.includes("OBLIGATION_LOCKED") && dupText.includes("req_resubmit_"));

  // Manual Test 1: Official payee change (DU-10483) flips live verdict to MATCH.
  await evaluate(bank, `document.querySelector("#manual-test-payee-match").click(); "match-scenario"`);
  await waitFor(bank, `!document.querySelector("#verify").disabled`, "verify re-enabled for DU-10483");
  await clickAndAnswerLastConsent(bank, "#verify", "allow");
  await waitFor(bank, `window.__billerecho.ledger.getTransaction("req_demo_match_1")?.state === "OWNER_APPROVAL"`, "DU-10483 match");
  check("manual test 1: live cross-origin lookup for DU-10483 matches without rebuild",
    await evaluate(bank, `!document.querySelector("#rebuild-tx") && document.querySelector("#verdict").textContent.includes("MATCH_OWNER_APPROVAL")`));

  // Manual Test 2: Outage right after MATCH rejects stale sly_data and offers retry recovery.
  await evaluate(bank, `document.querySelector("#manual-test-outage").click(); "outage-armed"`);
  await waitFor(bank, `!document.querySelector("#verify").disabled`, "verify enabled for outage");
  await clickAndAnswerLastConsent(bank, "#verify", "allow");
  await waitFor(bank, `window.__billerecho.ledger.getTransaction("req_demo_match_1")?.state === "UNVERIFIED_HELD"`, "outage held");
  const outageSnap = await evaluate(bank, `({
    verdict: document.querySelector("#verdict").textContent,
    guidanceVisible: !document.querySelector("#held-guidance").hidden,
    hasRetryBtn: !!document.querySelector("#retry-normal-verify"),
    approvalHidden: document.querySelector("#approval-panel").hidden,
  })`);
  check("manual test 2: outage after MATCH fails closed (stale sly_data rejected) with retry recovery",
    outageSnap.verdict.includes("UNVERIFIED_HELD")
      && outageSnap.verdict.includes('"paymentAllowed": false')
      && outageSnap.guidanceVisible
      && outageSnap.hasRetryBtn
      && outageSnap.approvalHidden);

  // Retry button clears outage flag and recovers cleanly to OWNER_APPROVAL.
  await clickAndAnswerLastConsent(bank, "#retry-normal-verify", "allow");
  await waitFor(bank, `window.__billerecho.ledger.getTransaction("req_demo_match_1")?.state === "OWNER_APPROVAL"`, "retry recovered");
  check("manual test 2 recovery: retry button restores normal verification", true);

  // Reset & reproducible re-run (Criterion 5).
  await evaluate(bank, `document.querySelector("#reset-demo").click(); "reset"`);
  const resetSnap = await evaluate(bank, `({
    obligation: document.querySelector("#obligation-status").textContent,
    txCount: window.__billerecho.ledger.listTransactions().length,
    origState: window.__billerecho.ledger.getTransaction("req_demo_1")?.state,
    receiptHidden: document.querySelector("#receipt-panel").hidden,
  })`);
  await clickAndAnswerLastConsent(bank, "#verify", "allow");
  await waitFor(bank, `window.__billerecho.ledger.getTransaction("req_demo_1")?.state === "PAYEE_MISMATCH_BLOCKED"`, "rerun blocked");
  check("reset clears obligation/ledger/receipt and re-run reproduces mismatch block",
    resetSnap.obligation === "OUTSTANDING"
      && resetSnap.txCount === 1
      && resetSnap.origState === "CONSENT_REQUIRED"
      && resetSnap.receiptHidden);

  // "Use my own AI model" CTA opens runtime settings.
  await evaluate(bank, `document.querySelector("#btn-use-byok").click(); "byok"`);
  check("Use my own AI model button opens runtime AI model settings",
    await evaluate(bank, `document.querySelector("#agent-app details.ns-settings")?.open === true`));

  // Check Utility page displays the synthetic registry with masked suffixes only.
  const utilPage = await newPage(`${UTILITY}/`);
  await waitFor(utilPage, `document.querySelector("#record")?.textContent?.includes("DU-10482")`, "utility boot");
  const utilSnap = await evaluate(utilPage, `({
    hasFullId: document.body.innerText.includes("payee_demo_full_"),
    hasMatches: document.body.innerText.includes("DU-10483") && document.body.innerText.includes("DU-10486"),
  })`);
  check("utility page displays synthetic registry with masked suffixes only",
    !utilSnap.hasFullId && utilSnap.hasMatches);
} finally {
  ws.close();
  for (const child of children) child.kill("SIGTERM");
}
console.log(`\n${results.filter((x) => x.ok).length}/${results.length} Gate 3 browser checks passed`);
