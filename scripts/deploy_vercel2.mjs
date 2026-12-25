// Deploy one built site to Vercel in ONE write (one approval card).
// Own site files are inlined; the official runtime (verbatim copy of
// cognizant-ai-labs/agentic-web skills/agentify-website/runtime at the pinned
// commit) is fetched at Vercel build time from raw.githubusercontent.com and
// SHA1-verified against the locally proven copy. This avoids ~55 upload_file
// writes (approval cards) and the 128KB CLI argument limit.
//   node scripts/deploy_vercel2.mjs --dir dist/bank --name billerecho-demo-bank
import { readdir, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const arg = (n, f) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : f; };
const dir = join(root, arg("--dir", "dist/bank"));
const name = arg("--name", "billerecho-demo-bank");
const teamId = arg("--team", "team_ps58ZLsAse2yqI4q7vtpNkEo");
const PIN = "2775370b561495317472a1edaf879d1dbf28f353";
const SKIP = new Set(["runtime/generated/agent-runner.bundle.js"]);

async function collect(current) {
  const out = [];
  for (const e of await readdir(current, { withFileTypes: true })) {
    const p = join(current, e.name);
    if (e.isDirectory()) out.push(...await collect(p));
    else out.push(relative(dir, p));
  }
  return out;
}

const all = await collect(dir);
const own = all.filter((f) => !f.startsWith("runtime/"));
const runtime = [];
for (const f of all.filter((f) => f.startsWith("runtime/") && !SKIP.has(f))) {
  const data = await readFile(join(dir, f));
  runtime.push([f.slice("runtime/".length), createHash("sha1").update(data).digest("hex")]);
}

const buildMjs = `import { cp, mkdir, writeFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
const PIN = "${PIN}";
const RUNTIME = ${JSON.stringify(runtime)};
await mkdir("public", { recursive: true });
for (const e of await readdir(".", { withFileTypes: true })) {
  if (["public", "build.mjs", "package.json", "node_modules", ".vercel"].includes(e.name)) continue;
  await cp(e.name, join("public", e.name), { recursive: true });
}
for (const [path, sha] of RUNTIME) {
  const url = "https://raw.githubusercontent.com/cognizant-ai-labs/agentic-web/" + PIN + "/skills/agentify-website/runtime/" + path;
  const res = await fetch(url);
  if (!res.ok) throw new Error("fetch " + url + " -> " + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = createHash("sha1").update(buf).digest("hex");
  if (got !== sha) throw new Error("sha1 mismatch " + path + " " + got + " != " + sha);
  const dest = join("public", "runtime", path);
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, buf);
}
console.log("runtime fetched+verified:", RUNTIME.length, "files");
`;

const files = [];
for (const f of own) files.push({ file: f, data: await readFile(join(dir, f), "utf8"), encoding: "utf-8" });
files.push({ file: "build.mjs", data: buildMjs, encoding: "utf-8" });
files.push({ file: "package.json", data: JSON.stringify({ name, private: true, type: "module" }), encoding: "utf-8" });

const payload = {
  teamId, skipAutoDetectionConfirmation: "1", forceNew: "1",
  requestBody: {
    name, target: "production", files,
    projectSettings: { framework: null, buildCommand: "node build.mjs", outputDirectory: "public" },
  },
};
console.log(`Deploying ${name}: ${files.length} inline files, payload ${JSON.stringify(payload).length} bytes`);
function callTool(tool, p) {
  const out = execFileSync("/opt/hatch/bin/vercel",
    ["call-tool", "--name", tool, "--arguments-json", JSON.stringify(p)],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return JSON.parse(out);
}
const created = callTool("create_deployment", payload);
const text = created?.content?.[0]?.text || "";
console.log(JSON.stringify(created).slice(0, 6000));
let deployment = {};
try { deployment = JSON.parse(text)?.result || JSON.parse(text) || {}; } catch {}
const idOrUrl = deployment.id || deployment.url;
if (!idOrUrl) { console.log("NO_DEPLOYMENT_ID"); process.exit(1); }
console.log("DEPLOYMENT", idOrUrl, deployment.url || "");
for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  const got = callTool("get_deployment", { teamId, idOrUrl });
  let info = {};
  try { info = JSON.parse(got?.content?.[0]?.text || "{}")?.result || {}; } catch {}
  console.log(`state=${info.readyState || "?"} url=${info.url || ""} alias=${JSON.stringify(info.alias || [])}`);
  if (["READY", "ERROR", "CANCELED"].includes(info.readyState)) {
    console.log("FINAL", info.readyState, info.url || "", JSON.stringify(info.alias || []));
    process.exit(info.readyState === "READY" ? 0 : 1);
  }
}
console.log("STILL_BUILDING", idOrUrl);
