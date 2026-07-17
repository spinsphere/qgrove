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
import { seedRun, readBatch, putResults, putJSON, getJSON, foldCounters } from "./storage.js";
export { Vantage } from "./vantage.js";

const nowIso = () => new Date(Date.now()).toISOString();

// Colo recording, WITHOUT a per-batch trace fetch.
//
// Originally every batch fetched cdn-cgi/trace to learn its colo. That made 51 external
// subrequests per invocation (50 probes + 1 trace) against the free plan's 50 cap, and burned
// CPU/wall — invocations died with `503 error code: 1102` (Worker exceeded resource limits).
// Caching it per isolate did NOT fix it: the batch that would populate the cache is the one that
// dies, so the isolate is killed before the cache ever survives — a vicious cycle where every
// cold isolate fails on its first batch.
//
// `/run-once` is a fetch request, so request.cf.colo gives the colo for free (no subrequest, no
// CPU). We seed the module-level cache from it; the cron path (which has no request) then reuses
// whatever a fetch-driven invocation on the same isolate already learned, and only falls back to
// a trace fetch if it has never been seeded.
let _coloCache = null;
function seedColo(cf) {
  if (!_coloCache && cf && cf.colo) _coloCache = { colo: cf.colo, country: cf.country || null };
}
async function coloOf() {
  if (_coloCache) return _coloCache;
  try {
    const t = await fetch("https://cloudflare.com/cdn-cgi/trace", { headers: { "cache-control": "no-cache" } });
    const txt = await t.text();
    _coloCache = { colo: (txt.match(/colo=([A-Z0-9]+)/) || [])[1] || null, country: (txt.match(/loc=([A-Z]+)/) || [])[1] || null };
    return _coloCache;
  } catch { return { colo: null, country: null }; }
}

const REGION_HINTS = ["wnam", "enam", "sam", "weur", "eeur", "apac", "apac-ne", "apac-se", "oc", "afr", "me"];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cf = request.cf || {};
    seedColo(cf); // free colo — avoids a per-batch trace fetch (see coloOf above)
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
        case "/seed":
          return await handleSeed(request, env);
        case "/status":
          return await handleStatus(url, env);
        case "/run-once":
          return json(await runOneBatch(env)); // debug: manually drive one cron step
        case "/export":
          return await handleExport(url, env);
        case "/control":
          return await handleControl(url, env);
        case "/timertest":
          return await handleTimerTest(url);
        default:
          return await handleDebug(url, cf);
      }
    } catch (e) {
      return json({ error: e && e.message, stack: e && e.stack }, 500);
    }
  },

  // Cron trigger: process ONE batch per fire. Requests originate from Cloudflare's scheduler,
  // not an external IP, so this sidesteps the workers.dev inbound rate limiter entirely.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runOneBatch(env));
  },
};

// ---- unattended cron scanner (R2-coordinated) ----

async function runOneBatch(env) {
  const runs = (await getJSON(env, "runs.json")) || [];
  for (const run_id of runs) {
    const state = await getJSON(env, `${run_id}/state.json`);
    if (!state || state.done) continue;
    return state.pass === "depth" ? await stepDepth(env, run_id, state) : await stepBreadth(env, run_id, state);
  }
  return { idle: true, runs };
}

async function stepBreadth(env, run_id, state) {
  const cursor = state.cursor || 0;
  if (cursor >= state.total) { state.done = true; await putJSON(env, `${run_id}/state.json`, state); return { run_id, done: true }; }
  const batch = await readBatch(env, run_id, cursor, state.batch);
  if (!batch.length) { state.done = true; await putJSON(env, `${run_id}/state.json`, state); return { run_id, done: true }; }
  const rows = await mapPool(batch, 6, (d) => scanDomain(d, { cert: state.cert, timeoutMs: 7000 }));
  const where = await coloOf();
  const ts = nowIso();
  for (const r of rows) { r.run_id = run_id; r.pass = "breadth"; r.colo = where.colo; r.colo_country = where.country; r.ts = ts; }
  await putResults(env, run_id, `b-${String(cursor).padStart(7, "0")}`, rows);
  foldCounters(state.counters, rows);
  state.cursor = cursor + state.batch;
  if (state.cursor >= state.total) state.done = true;
  await putJSON(env, `${run_id}/state.json`, state);
  return { run_id, pass: "breadth", cursor, processed: rows.length, colo: where.colo, done: state.done };
}

async function stepDepth(env, run_id, state) {
  // pick the region that has made the least progress and isn't finished
  let pick = null, min = Infinity;
  for (const region of state.regions) {
    const c = state.region_cursors[region] || 0;
    if (c < state.total && c < min) { min = c; pick = region; }
  }
  if (pick === null) { state.done = true; await putJSON(env, `${run_id}/state.json`, state); return { run_id, done: true }; }
  const cursor = state.region_cursors[pick] || 0;
  const batch = await readBatch(env, run_id, cursor, state.batch);
  const id = env.VANTAGE.idFromName(`v3-${pick}-0`);
  const stub = env.VANTAGE.get(id, { locationHint: pick });
  const resp = await stub.fetch("https://do/scan", { method: "POST", body: JSON.stringify({ domains: batch, cert: state.cert, timeoutMs: 7000 }) });
  const data = await resp.json();
  const rows = data.rows || [];
  const ts = nowIso();
  for (const r of rows) { r.run_id = run_id; r.pass = "depth"; r.region_hint = pick; r.ts = ts; } // colo stamped by DO
  await putResults(env, run_id, `d-${pick}-${String(cursor).padStart(7, "0")}`, rows);
  foldCounters(state.counters, rows);
  state.region_cursors[pick] = cursor + state.batch;
  if (state.regions.every((r) => (state.region_cursors[r] || 0) >= state.total)) state.done = true;
  await putJSON(env, `${run_id}/state.json`, state);
  return { run_id, pass: "depth", region: pick, colo: data.colo, cursor, processed: rows.length, done: state.done };
}

// Diagnostic: does setTimeout actually fire while a socket connect is pending? Probes against
// blackholed hosts were taking ~19.5s despite a 2s racing timeout, so the timer racing may not
// bound socket I/O in this runtime. Reports which side of the race wins and when.
async function handleTimerTest(url) {
  const { connect } = await import("cloudflare:sockets");
  const host = url.searchParams.get("host") || "lummi-nsn.gov";
  const ms = parseInt(url.searchParams.get("ms") || "2000", 10);
  const t0 = Date.now();

  // (a) bare timer, nothing else pending
  const bare = await new Promise((res) => setTimeout(() => res(Date.now() - t0), 500));

  // (b) timer raced against a pending socket connect
  const t1 = Date.now();
  const sock = connect({ hostname: host, port: 443 }, { secureTransport: "off" });
  const winner = await Promise.race([
    sock.opened.then(() => ({ who: "socket.opened", ms: Date.now() - t1 })).catch((e) => ({ who: "socket.error", ms: Date.now() - t1, err: String(e.message).slice(0, 60) })),
    new Promise((res) => setTimeout(() => res({ who: "timer", ms: Date.now() - t1 }), ms)),
  ]);
  try { await sock.close(); } catch {}
  return json({ host, timer_ms_requested: ms, bare_timer_fired_after_ms: bare, race_winner: winner });
}

// Reorder / inspect the active-run priority list (runs.json). e.g. ?order=depth-cron,breadth-cron
async function handleControl(url, env) {
  const order = url.searchParams.get("order");
  if (order) {
    const runs = order.split(",").map((s) => s.trim()).filter(Boolean);
    await putJSON(env, "runs.json", runs);
    return json({ runs });
  }
  // Tune a run's batch size live. The free plan's 10ms CPU cap makes an over-large batch fail
  // with `error code: 1102` and lose the whole batch, so the effective throughput optimum is
  // the largest batch that reliably completes — found empirically, not assumed.
  const batch = url.searchParams.get("batch");
  const runId = url.searchParams.get("run_id");
  if (batch && runId) {
    const state = await getJSON(env, `${runId}/state.json`);
    if (!state) return json({ error: "no such run" }, 404);
    const n = Math.max(1, Math.min(50, parseInt(batch, 10) || 25));
    // Keep the cursor aligned to the chunk grid so a batch never straddles two chunk objects.
    state.batch = n;
    await putJSON(env, `${runId}/state.json`, state);
    return json({ run_id: runId, batch: state.batch, cursor: state.cursor });
  }
  // Skip a poison batch: advance the breadth cursor by `skip` domains WITHOUT probing, recording
  // the skipped domains as status=skipped_resource_limit so completeness accounting stays honest.
  // Needed because a batch of all-dead domains reliably 1102s (too many pending sockets), and the
  // cursor only advances on success — so without skipping, one poison batch stalls the run forever.
  const skip = url.searchParams.get("skip");
  if (skip && runId) {
    const state = await getJSON(env, `${runId}/state.json`);
    if (!state || state.pass === "depth") return json({ error: "skip is breadth-only" }, 400);
    const n = Math.max(1, Math.min(50, parseInt(skip, 10) || state.batch));
    const cursor = state.cursor || 0;
    const doms = await readBatch(env, runId, cursor, n);
    const ts = nowIso();
    const rows = doms.map((d) => ({ domain: d, status: "skipped_resource_limit", run_id: runId, pass: "breadth", ts }));
    if (rows.length) {
      await putResults(env, runId, `skip-${String(cursor).padStart(7, "0")}`, rows);
      foldCounters(state.counters, rows);
    }
    state.cursor = cursor + n;
    if (state.cursor >= state.total) state.done = true;
    await putJSON(env, `${runId}/state.json`, state);
    return json({ run_id: runId, skipped: rows.length, from: cursor, cursor: state.cursor });
  }
  return json({
    runs: (await getJSON(env, "runs.json")) || [],
    hint: "?order=run1,run2 to reorder | ?run_id=X&batch=N to tune batch size",
  });
}

async function handleSeed(request, env) {
  const body = await request.json();
  const domains = (body.domains || []).map((s) => String(s).trim()).filter(Boolean);
  if (!domains.length) return json({ error: "no domains" }, 400);
  const state = await seedRun(env, body.run_id, domains, {
    pass: body.pass || "breadth", batch: body.batch || (body.cert ? 25 : 50), cert: !!body.cert,
    regions: body.regions || [],
  });
  return json({ seeded: body.run_id, pass: state.pass, total: state.total, batch: state.batch, cert: state.cert, regions: state.regions });
}

async function handleStatus(url, env) {
  const run_id = url.searchParams.get("run_id");
  if (run_id) {
    const state = await getJSON(env, `${run_id}/state.json`);
    if (!state) return json({ error: "no such run" }, 404);
    const scanned = state.pass === "depth"
      ? Object.values(state.region_cursors).reduce((a, b) => a + Math.min(b, state.total), 0)
      : Math.min(state.cursor, state.total);
    const denom = state.pass === "depth" ? state.total * state.regions.length : state.total;
    return json({ run_id, pass: state.pass, total: state.total, done: state.done,
      progress: `${scanned}/${denom} (${(100 * scanned / denom).toFixed(1)}%)`,
      cursor: state.cursor, region_cursors: state.region_cursors, counters: state.counters });
  }
  const runs = (await getJSON(env, "runs.json")) || [];
  return json({ runs });
}

// Paginated raw-results export: returns up to `limit` result objects concatenated as JSONL.
async function handleExport(url, env) {
  const run_id = url.searchParams.get("run_id");
  const cursor = url.searchParams.get("cursor") || undefined;
  // Keep this SMALL: each listed object is a separate R2 get; a large page blows the
  // invocation's time/resource budget and returns 503. 25/page is empirically reliable.
  const limit = Math.min(parseInt(url.searchParams.get("limit") || "25", 10) || 25, 50);
  const listed = await env.BUCKET.list({ prefix: `${run_id}/results/`, cursor, limit });
  const parts = [];
  for (const obj of listed.objects) {
    const o = await env.BUCKET.get(obj.key);
    if (o) parts.push(await o.text());
  }
  return new Response(parts.join("\n") + (parts.length ? "\n" : ""), {
    headers: {
      "content-type": "application/x-ndjson",
      "x-qgrove-truncated": String(listed.truncated),
      "x-qgrove-cursor": listed.truncated ? listed.cursor : "",
      "x-qgrove-count": String(listed.objects.length),
    },
  });
}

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
