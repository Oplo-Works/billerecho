import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const MIME = { ".html": "text/html", ".json": "application/json", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css" };

// Synthetic biller record. Display suffixes: requested …9174 vs registered …4821.
export function defaultRecord() {
  return {
    found: true,
    biller_id: "demo_utility_co",
    bill_ref: "DU-10482",
    amount_cents: 48620,
    currency: "USD",
    bill_status: "OUTSTANDING",
    customer_binding: "MATCH",
    registered_payee_id: "payee_demo_full_4821",
    evidence_version: 1,
  };
}

async function serveStatic(res, dir, pathname) {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\//, "");
  const path = normalize(join(dir, rel));
  if (!path.startsWith(dir)) { res.writeHead(403).end("forbidden"); return; }
  try {
    const body = await readFile(path);
    res.writeHead(200, {
      "content-type": MIME[extname(path)] || "application/octet-stream",
      "access-control-allow-origin": "*",
      "cache-control": "no-store",
    }).end(body);
  } catch {
    res.writeHead(404, { "access-control-allow-origin": "*" }).end("not found");
  }
}

export function createUtilityServer() {
  const state = { record: defaultRecord(), hits: 0, failMode: false };
  const dir = join(root, "dist", "utility");
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://utility.local");
    if (url.pathname === "/verify_bill") {
      state.hits += 1;
      if (state.failMode) {
        res.writeHead(503, { "content-type": "application/json", "access-control-allow-origin": "*" })
          .end(JSON.stringify({ error: "biller unavailable (simulated)" }));
        return;
      }
      const queriedBillRef = url.searchParams.get("bill_ref");
      const evidence = {
        ...state.record,
        bill_ref: queriedBillRef,
        request_id: url.searchParams.get("request_id"),
        verification_id: url.searchParams.get("verification_id"),
      };
      if (queriedBillRef !== state.record.bill_ref) evidence.found = false;
      res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store" })
        .end(JSON.stringify(evidence));
      return;
    }
    await serveStatic(res, dir, url.pathname);
  });
  return { server, state };
}

export function createBankServer() {
  const dir = join(root, "dist", "bank");
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://bank.local");
    if (url.pathname === "/policy.mjs" || url.pathname === "/client.mjs") {
      const body = await readFile(join(root, "src", url.pathname.slice(1)));
      res.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" }).end(body);
      return;
    }
    await serveStatic(res, dir, url.pathname);
  });
  return { server };
}

export function listen(server, host = "127.0.0.1", port = 0) {
  return new Promise((resolve) => {
    server.listen(port, host, () => resolve(`http://${host}:${server.address().port}`));
  });
}
