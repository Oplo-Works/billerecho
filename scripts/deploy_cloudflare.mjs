// Deploy a built site dir to a Cloudflare Pages project via Direct Upload API,
// through the Muse Cloudflare connector CLI (/opt/hatch/bin/cloudflare execute).
//
//   node scripts/deploy_cloudflare.mjs --dir dist/bank --project billerecho-demo-bank --network billerecho
//
// Asset hash: md5(base64(bytes) + extension) hex (32 chars). The documented
// formula is BLAKE3 slice(0,32) for Wrangler dedup; format is what the API
// validates, and md5 keeps hashes unique per content+extension.
// Excluded: runtime/generated/agent-runner.bundle.js (1.5 MB LangChain bundle;
// default manual runner never loads it, and one CLI argument cannot carry it),
// vercel.json (Vercel-only; _headers carries the equivalent rules).
import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { execFile } from "node:child_process";
import { join, extname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const arg = (n, f) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : f; };
const dir = join(root, arg("--dir", "dist/bank"));
const project = arg("--project", "billerecho-demo-bank");
const network = arg("--network", "billerecho");

const MIME = {
  html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8", json: "application/json",
  css: "text/css; charset=utf-8", md: "text/markdown; charset=utf-8",
  hocon: "text/plain; charset=utf-8", txt: "text/plain; charset=utf-8",
  svg: "image/svg+xml", png: "image/png", ico: "image/x-icon",
};
const EXCLUDE = new Set(["vercel.json", "runtime/generated/agent-runner.bundle.js"]);

async function walk(d) {
  const out = [];
  for (const e of await readdir(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) out.push(...await walk(p));
    else out.push(p);
  }
  return out;
}

function runExecute(code) {
  return new Promise((resolve, reject) => {
    execFile("/opt/hatch/bin/cloudflare",
      ["execute", "--arguments-json", JSON.stringify({ code })],
      { maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(`cloudflare execute failed: ${stderr || stdout || err.message}`));
        try {
          const parsed = JSON.parse(stdout);
          const text = parsed.content?.[0]?.text;
          resolve(text ? JSON.parse(text) : parsed);
        } catch { resolve(stdout); }
      });
  });
}

const files = [];
for (const path of await walk(dir)) {
  const rel = relative(dir, path).split("\\").join("/");
  if (EXCLUDE.has(rel)) continue;
  const bytes = await readFile(path);
  const ext = extname(rel).slice(1).toLowerCase();
  const b64 = bytes.toString("base64");
  const hash = createHash("md5").update(b64 + ext).digest("hex");
  const contentType = MIME[ext] || "application/octet-stream";
  // Large text assets travel gzip+base64 (decompressed inside the execute
  // sandbox) so one CLI argument stays under the 128 KB OS limit.
  const asset = b64.length > 70000
    ? { key: hash, gz: gzipSync(bytes, { level: 9 }).toString("base64"), metadata: { contentType } }
    : { key: hash, value: b64, base64: true, metadata: { contentType } };
  files.push({ path: "/" + rel, hash, size: bytes.length, asset });
}
// Dedupe identical assets (same hash) within the site.
const byHash = new Map(files.map(f => [f.hash, f.asset]));
const assets = [...byHash.values()];
const manifest = Object.fromEntries(files.map(f => [f.path, f.hash]));
console.log(`${project}: ${files.length} files, ${assets.length} unique assets, ${files.reduce((s, f) => s + f.size, 0)} bytes`);

// Chunk uploads so each CLI argument stays well under the 128 KB OS limit.
const chunks = [];
let cur = [], curSize = 0;
for (const a of assets) {
  const s = JSON.stringify(a).length;
  if (curSize + s > 90000 && cur.length) { chunks.push(cur); cur = []; curSize = 0; }
  cur.push(a); curSize += s;
}
if (cur.length) chunks.push(cur);

for (let i = 0; i < chunks.length; i++) {
  const code = `async () => {
    const t = await cloudflare.request({method:"GET", path:\`/accounts/\${accountId}/pages/projects/${project}/upload-token\`});
    const jwt = t.result.jwt;
    const items = ${JSON.stringify(chunks[i])};
    const body = [];
    for (const it of items) {
      if (!it.gz) { body.push(it); continue; }
      const gz = Uint8Array.from(atob(it.gz), c => c.charCodeAt(0));
      const buf = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
      const u8 = new Uint8Array(buf); let bin = "";
      for (let j = 0; j < u8.length; j += 32768) bin += String.fromCharCode(...u8.subarray(j, j + 32768));
      body.push({key: it.key, value: btoa(bin), base64: true, metadata: it.metadata});
    }
    const r = await cloudflare.request({method:"POST", path:"/pages/assets/upload", headers:{Authorization:\`Bearer \${jwt}\`}, body});
    return r;
  }`;
  const r = await runExecute(code);
  console.log(`upload chunk ${i + 1}/${chunks.length}:`, JSON.stringify(r).slice(0, 200));
  if (r && r.success === false) throw new Error("asset upload failed");
}

const headersText = [
  "/agent-manifest.json", "  Access-Control-Allow-Origin: *", "",
  `/${network}.network.json`, "  Access-Control-Allow-Origin: *", "",
  "/links.json", "  Access-Control-Allow-Origin: *", "",
  "/agent-mcp.json", "  Access-Control-Allow-Origin: *", "",
  "/.well-known/nsdeploy.json", "  Access-Control-Allow-Origin: *", "",
  "/.well-known/nsdeploy-agent.json", "  Access-Control-Allow-Origin: *", "",
  "/runtime/sandbox-worker.js",
  "  Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'", "",
].join("\n");

const deployCode = `async () => {
  const t = await cloudflare.request({method:"GET", path:\`/accounts/\${accountId}/pages/projects/${project}/upload-token\`});
  const jwt = t.result.jwt;
  await cloudflare.request({method:"POST", path:"/pages/assets/upsert-hashes", headers:{Authorization:\`Bearer \${jwt}\`}, body:{hashes:${JSON.stringify(assets.map(a => a.key))}}});
  const form = new FormData();
  form.append("manifest", ${JSON.stringify(JSON.stringify(manifest))});
  form.append("_headers", new Blob([${JSON.stringify(headersText)}], {type:"text/plain"}), "_headers");
  form.append("branch", "main");
  const r = await cloudflare.request({method:"POST", path:\`/accounts/\${accountId}/pages/projects/${project}/deployments\`, body:form});
  const d = r.result;
  return {id:d.id, url:d.url, environment:d.environment, stages:d.stages?.map(s=>s.name+":"+s.status)};
}`;
const dep = await runExecute(deployCode);
console.log("deployment:", JSON.stringify(dep));
