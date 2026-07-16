// worker.js — qgrove-probe PoC handler.
//
// This is the proof-of-concept endpoint, NOT the production queue-driven scanner.
// It exists to answer three questions on real Cloudflare infrastructure:
//   1. Can a Worker raw-socket-probe arbitrary hosts? What happens for Cloudflare-fronted hosts?
//   2. Does the ServerHello parse correctly at the edge (same result as the Node validation)?
//   3. How many domains fit inside the 10 ms CPU + 50-subrequest budget per invocation?
//
// Usage:
//   GET /            -> probe the default mixed target set (TLS 1.3)
//   GET /?mode=tls12 -> TLS 1.2 cert probe of the default set
//   GET /?targets=a.com,b.com&mode=tls13&conc=6
//   GET /?bench=40   -> probe the same host 40x to measure CPU headroom per invocation

import { probe } from "./probe.js";
import { mapPool } from "./pool.js";

const DEFAULT_TARGETS = [
  "cloudflare.com", // Cloudflare edge (known PQC) — tests the CF-IP socket block
  "www.google.com", // Google (known PQC, not CF)
  "www.amazon.com", // AWS CloudFront (known PQC, not CF)
  "github.com", // classical, not CF
  "www.microsoft.com", // classical
  "dnb.no", // Norwegian bank origin (classical)
  "www.cloudflarestatus.com", // hosted off Cloudflare's own range (statuspage) — control
  "one.nz", // NZ telco (from the existing target list)
];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return json({ ok: true });

    const mode = url.searchParams.get("mode") === "tls12" ? "tls12" : "tls13";
    const conc = clampInt(url.searchParams.get("conc"), 6, 1, 6);
    const timeoutMs = clampInt(url.searchParams.get("timeout"), 10000, 1000, 20000);

    let targets;
    const bench = url.searchParams.get("bench");
    if (bench) {
      const n = clampInt(bench, 10, 1, 60);
      const host = url.searchParams.get("host") || "www.google.com";
      targets = Array.from({ length: n }, () => host);
    } else if (url.searchParams.get("targets")) {
      targets = url.searchParams.get("targets").split(",").map((s) => s.trim()).filter(Boolean);
    } else {
      targets = DEFAULT_TARGETS;
    }

    const cf = request.cf || {};
    const t0 = Date.now();
    const results = await mapPool(targets, conc, (host) => probe(host, { mode, timeoutMs }));
    const wall_ms = Date.now() - t0;

    // Summary counts by status / category for a quick read.
    const byStatus = {};
    const byCategory = {};
    for (const r of results) {
      byStatus[r.status] = (byStatus[r.status] || 0) + 1;
      if (r.key_exchange_category) byCategory[r.key_exchange_category] = (byCategory[r.key_exchange_category] || 0) + 1;
    }

    return json({
      scanner: "qgrove-probe (PoC)",
      edge: { colo: cf.colo, country: cf.country, city: cf.city, region: cf.region, tlsCipher_inbound: cf.tlsCipher },
      probe: { mode, concurrency: conc, timeoutMs, targets: targets.length },
      wall_ms,
      note: bench ? "bench mode: same host repeated to gauge CPU/subrequest ceiling" : undefined,
      summary: { byStatus, byCategory },
      results,
    });
  },
};

function json(obj) {
  return new Response(JSON.stringify(obj, null, 2), {
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function clampInt(v, dflt, lo, hi) {
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) return dflt;
  return Math.max(lo, Math.min(hi, n));
}
