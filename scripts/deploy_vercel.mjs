// Deploy one built site (dist/bank or dist/utility) to Vercel via the Muse
// Vercel connector. Each call is a write and may ask Minkyu to approve a card.
//
//   node scripts/deploy_vercel.mjs --dir dist/utility --name billerecho-demo-utility
//   node scripts/deploy_vercel.mjs --dir dist/bank    --name billerecho-demo-bank
//
// First deploy with placeholder origins only to learn the production origins,
// then rebuild with --bank-origin/--utility-origin and redeploy both.
//
// Note: runtime/generated/agent-runner.bundle.js (1.5 MB, LangChain runner) is
// excluded: inline deployment arguments would exceed the OS argument limit, and
// a static deployment never loads it (runtime/index.js only enables it for
// non-static deployments with ?runner=langchain). Everything else is inlined.
import { readdir, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const dir = join(root, arg("--dir", "dist/bank"));
const name = arg("--name", "billerecho-demo-bank");
const teamId = arg("--team", "team_ps58ZLsAse2yqI4q7vtpNkEo");
const SKIP = new Set(["runtime/generated/agent-runner.bundle.js"]);

async function collect(current) {
  const files = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isDirectory()) files.push(...await collect(path));
    else {
      const rel = relative(dir, path);
      if (SKIP.has(rel)) { console.log(`excluding ${rel} (see header note)`); continue; }
      files.push({ file: rel, data: await readFile(path, "utf8"), encoding: "utf-8" });
    }
  }
  return files;
}

function callTool(tool, payload) {
  const out = execFileSync("/opt/hatch/bin/vercel",
    ["call-tool", "--name", tool, "--arguments-json", JSON.stringify(payload)],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return JSON.parse(out);
}

const files = await collect(dir);
console.log(`Deploying ${files.length} files from ${dir} as ${name} (production)…`);
const created = callTool("create_deployment", {
  teamId,
  skipAutoDetectionConfirmation: "1",
  requestBody: {
    name,
    target: "production",
    files,
    projectSettings: { framework: null, buildCommand: null, outputDirectory: null },
  },
});
console.log(JSON.stringify(created, null, 2).slice(0, 4000));
const text = created?.content?.[0]?.text || "";
const deployment = JSON.parse(text || "{}")?.result || {};
const idOrUrl = deployment.id || deployment.url;
if (!idOrUrl) { console.log("No deployment id returned; check state before retrying."); process.exit(1); }
for (let i = 0; i < 30; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  const got = callTool("get_deployment", { teamId, idOrUrl });
  const info = JSON.parse(got?.content?.[0]?.text || "{}")?.result || {};
  console.log(`state=${info.readyState || info.state || "?"} url=${info.url || ""}`);
  if (["READY", "ERROR", "CANCELED"].includes(info.readyState)) {
    console.log(JSON.stringify(info, null, 2).slice(0, 2000));
    process.exit(info.readyState === "READY" ? 0 : 1);
  }
}
console.log("Still building; check deployment state before any retry.");
