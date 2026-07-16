// worker.js — qgrove-probe production scanner.
//
// Endpoints:
//   GET  /health                      -> liveness
//   POST /scan   {domains,cert,run_id,pass,conc,timeoutMs}
//        GET /scan?targets=a,b&cert=1  -> batch probe from the RUNNING colo (breadth vantage)
//   POST /scan-at?region=weur {domains,cert,...} -> batch probe via a Vantage DO in `region` (depth)
//   GET  /vantage?host=example.com    -> one host across all region hints (multi-vantage debug)
//   GET  /?targets=... or /?bench=N    -> PoC-style debug probe
//
// Free-tier ceilings baked in: <=50 external subrequests/invocation => cap batch at 50
// (25 when cert=true, since each domain then opens 2 sockets); <=6 concurrent connections.

import { scanDomain } from "./scan.js";
import { mapPool } from "./pool.js";
import { probe } from "./probe.js";
export { Vantage } from "./vantage.js";

const REGION_HINTS = ["wnam", "enam", "sam", "weur", "eeur", "apac", "apac-ne", "apac-se", "oc", "afr", "me"];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cf = request.cf || {};
    try {
      switch (url.pathname) {
        case "/health":
          return json({ ok: true, colo: cf.colo, country: cf.country });
        case "/scan":
          return await handleScan(request, url, cf);
        case "/scan-at":
          return await handleScanAt(request, url, env);
        case "/vantage":
          return await handleVantage(url, env);
        default:
          return await handleDebug(url, cf);
      }
    } catch (e) {
      return json({ error: e && e.message, stack: e && e.stack }, 500);
    }
  },
};

async function readBatchParams(request, url) {
  let body = {};
  if (request.method === "POST") {
    try { body = await request.json(); } catch { /* empty */ }
  }
  const domains = Array.isArray(body.domains)
    ? body.domains
    : (url.searchParams.get("targets") || "").split(",").map((s) => s.trim()).filter(Boolean);
  const cert = body.cert ?? (url.searchParams.get("cert") === "1");
  const cap = cert ? 25 : 50; // subrequest budget: 2 sockets/domain when cert probing
  return {
    domains: domains.slice(0, cap),
    dropped: Math.max(0, domains.length - cap),
    cert,
    conc: Math.min(body.conc || parseInt(url.searchParams.get("conc") || "6", 10) || 6, 6),
    timeoutMs: body.timeoutMs || 10000,
    run_id: body.run_id || url.searchParams.get("run_id") || "adhoc",
    pass: body.pass || url.searchParams.get("pass") || "breadth",
  };
}

function stamp(rows, ctx) {
  const ts = new Date(Date.now()).toISOString();
  for (const r of rows) {
    r.run_id = ctx.run_id;
    r.pass = ctx.pass;
    r.colo = ctx.colo ?? r.colo ?? null;
    r.colo_country = ctx.colo_country ?? r.colo_country ?? null;
    r.ts = ts;
  }
  return rows;
}

// Breadth: probe a batch from whatever colo is running this invocation.
async function handleScan(request, url, cf) {
  const p = await readBatchParams(request, url);
  const t0 = Date.now();
  const rows = await mapPool(p.domains, p.conc, (d) => scanDomain(d, { cert: p.cert, timeoutMs: p.timeoutMs }));
  stamp(rows, { run_id: p.run_id, pass: p.pass, colo: cf.colo, colo_country: cf.country });
  return json({ colo: cf.colo, country: cf.country, run_id: p.run_id, pass: p.pass, cert: p.cert,
    dropped: p.dropped, wall_ms: Date.now() - t0, count: rows.length, rows });
}

// Depth: probe a batch via a Vantage DO pinned near `region`.
async function handleScanAt(request, url, env) {
  const region = url.searchParams.get("region");
  if (!REGION_HINTS.includes(region)) return json({ error: `region must be one of ${REGION_HINTS.join(",")}` }, 400);
  const p = await readBatchParams(request, url);
  p.pass = p.pass === "breadth" ? "depth" : p.pass;
  // Shard so concurrent batches to the same region run on distinct DO instances (a single DO
  // instance is single-threaded). All shards of a region share the same locationHint => same colo.
  const shard = (parseInt(url.searchParams.get("shard") || "0", 10) || 0) % 8;
  const id = env.VANTAGE.idFromName(`v3-${region}-${shard}`);
  const stub = env.VANTAGE.get(id, { locationHint: region });
  const resp = await stub.fetch("https://do/scan", {
    method: "POST",
    body: JSON.stringify({ domains: p.domains, cert: p.cert, conc: p.conc, timeoutMs: p.timeoutMs }),
  });
  const data = await resp.json();
  stamp(data.rows || [], { run_id: p.run_id, pass: p.pass, colo: data.colo, colo_country: data.country });
  return json({ region, colo: data.colo, country: data.country, run_id: p.run_id, pass: p.pass, cert: p.cert,
    dropped: p.dropped, count: (data.rows || []).length, rows: data.rows });
}

// Multi-vantage single-host debug: fan one host across all region hints.
async function handleVantage(url, env) {
  const host = url.searchParams.get("host") || "www.amazon.com";
  const mode = url.searchParams.get("mode") === "tls12" ? "tls12" : "tls13";
  const hints = (url.searchParams.get("hints") || REGION_HINTS.join(",")).split(",").map((s) => s.trim());
  const t0 = Date.now();
  const vantages = [];
  for (const hint of hints) {
    try {
      const id = env.VANTAGE.idFromName(`v3-${hint}`);
      const stub = env.VANTAGE.get(id, { locationHint: hint });
      const resp = await stub.fetch(`https://do/probe?host=${encodeURIComponent(host)}&mode=${mode}`);
      const data = await resp.json();
      vantages.push({ hint, colo: data.colo, country: data.country, result: data.result });
    } catch (e) {
      vantages.push({ hint, error: e && e.message });
    }
  }
  const colos = [...new Set(vantages.map((v) => v.colo).filter(Boolean))];
  return json({ host, mode, wall_ms: Date.now() - t0, distinct_colos: colos.length, colos, vantages });
}

async function handleDebug(url, cf) {
  const mode = url.searchParams.get("mode") === "tls12" ? "tls12" : "tls13";
  const conc = Math.min(parseInt(url.searchParams.get("conc") || "6", 10) || 6, 6);
  let targets;
  const bench = url.searchParams.get("bench");
  if (bench) {
    const n = Math.max(1, Math.min(60, parseInt(bench, 10) || 10));
    targets = Array.from({ length: n }, () => url.searchParams.get("host") || "www.google.com");
  } else if (url.searchParams.get("targets")) {
    targets = url.searchParams.get("targets").split(",").map((s) => s.trim()).filter(Boolean);
  } else {
    targets = ["cloudflare.com", "www.google.com", "www.amazon.com", "github.com", "one.nz"];
  }
  const t0 = Date.now();
  const results = await mapPool(targets, conc, (host) => probe(host, { mode, timeoutMs: 10000 }));
  const byStatus = {};
  for (const r of results) byStatus[r.status] = (byStatus[r.status] || 0) + 1;
  return json({ edge: { colo: cf.colo, country: cf.country }, mode, wall_ms: Date.now() - t0, summary: { byStatus }, results });
}

function json(obj, statusCode = 200) {
  return new Response(JSON.stringify(obj, null, 2), {
    status: statusCode,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
