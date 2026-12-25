import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("..", import.meta.url));
const skillDir = process.env.OFFICIAL_SKILL_DIR
  || join(root, "work/official/skills/agentify-website");
for (const [dir, port, openAs] of [["dist/bank", 4173, "127.0.0.1"], ["dist/utility", 4174, "localhost"]]) {
  const child = spawn(process.execPath, [
    join(skillDir, "scripts/serve_site.mjs"), join(root, dir),
    "--port", String(port), "--open-as", openAs,
  ], { stdio: "inherit" });
  child.on("exit", (code) => process.exit(code ?? 0));
}
console.log("Demo Bank http://127.0.0.1:4173/  Demo Utility Co. http://localhost:4174/");
