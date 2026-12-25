// Build deploy-ready static sites into dist/bank and dist/utility.
//
//   node scripts/build_sites.mjs [--bank-origin URL] [--utility-origin URL] [--out dist]
//
// Defaults are the local Gate 1 origins. For Vercel, deploy once to learn the two
// production origins, then rebuild with them and redeploy: the partner URL,
// allowed_peers, and bridge callerOrigins must name the real origins.
// Requires the official skill (runtime + build_network.mjs): set OFFICIAL_SKILL_DIR
// or keep the pinned clone at work/official (see README).
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
}
const bankOrigin = arg("--bank-origin", "http://127.0.0.1:4173").replace(/\/$/, "");
const utilityOrigin = arg("--utility-origin", "http://localhost:4174").replace(/\/$/, "");
const outDir = join(root, arg("--out", "dist"));
const utilityPayee = arg("--utility-payee", "");
const utilityOutage = args.includes("--utility-outage");
const skillDir = process.env.OFFICIAL_SKILL_DIR
  || join(root, "work/official/skills/agentify-website");

const SITES = [
  { name: "bank", network: "billerecho" },
  { name: "utility", network: "demo_utility" },
];

async function substitute(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "runtime") await substitute(path);
    } else if (/\.(html|js|json|hocon|css|md)$/.test(entry.name)) {
      const text = await readFile(path, "utf8");
      const replaced = text
        .replaceAll("__BANK_ORIGIN__", bankOrigin)
        .replaceAll("__UTILITY_ORIGIN__", utilityOrigin);
      if (replaced !== text) await writeFile(path, replaced);
    }
  }
}

function vercelJson(network) {
  const cors = [{ key: "Access-Control-Allow-Origin", value: "*" }];
  return JSON.stringify({
    headers: [
      { source: "/agent-manifest.json", headers: cors },
      { source: `/${network}.network.json`, headers: cors },
      { source: "/links.json", headers: cors },
      { source: "/agent-mcp.json", headers: cors },
      { source: "/.well-known/nsdeploy.json", headers: cors },
      { source: "/.well-known/nsdeploy-agent.json", headers: cors },
      {
        source: "/runtime/sandbox-worker.js",
        headers: [{
          key: "Content-Security-Policy",
          value: "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'",
        }],
      },
    ],
  }, null, 2) + "\n";
}

// Sync canonical policy module into sites/bank/policy.js before copying.
const canonicalPolicy = await readFile(join(root, "src", "policy.mjs"), "utf8");
const bankPolicyPath = join(root, "sites", "bank", "policy.js");
let existingBankPolicy = null;
try { existingBankPolicy = await readFile(bankPolicyPath, "utf8"); } catch { /* create */ }
if (existingBankPolicy !== canonicalPolicy) {
  await writeFile(bankPolicyPath, canonicalPolicy);
  console.log("Synced src/policy.mjs -> sites/bank/policy.js");
}

await rm(outDir, { recursive: true, force: true });
for (const site of SITES) {
  const dest = join(outDir, site.name);
  await mkdir(dest, { recursive: true });
  await cp(join(root, "sites", site.name), dest, { recursive: true });
  await cp(join(skillDir, "runtime"), join(dest, "runtime"), { recursive: true });
  await substitute(dest);
  if (site.name === "utility" && (utilityPayee || utilityOutage)) {
    // Gate 1 variants: publish a different registered record / simulated outage.
    // A static site's record changes by redeploying; bridge-frame storage is
    // partitioned, so a toggle on the utility page cannot reach the bank's frame.
    const dataPath = join(dest, "data.js");
    let data = await readFile(dataPath, "utf8");
    if (utilityPayee) data = data.replaceAll("payee_demo_full_4821", utilityPayee);
    if (utilityOutage) data = data.replace('localStorage.getItem("billerecho_outage") === "1"',
      'true /* simulated outage variant */');
    await writeFile(dataPath, data);
  }
  await writeFile(join(dest, "vercel.json"), vercelJson(site.network));
  console.log(`\n== ${site.name} (${site.network}) ==`);
  execFileSync(process.execPath, [
    join(skillDir, "scripts/build_network.mjs"),
    join(dest, `${site.network}.hocon`),
    "--manifest", join(dest, "agent-manifest.json"),
  ], { stdio: "inherit" });
}
console.log(`\nBuilt ${outDir}/bank and ${outDir}/utility`);
console.log(`Bank origin:    ${bankOrigin}`);
console.log(`Utility origin: ${utilityOrigin}`);
