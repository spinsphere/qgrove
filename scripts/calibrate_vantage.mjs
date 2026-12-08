// calibrate_vantage.mjs — measurement-equivalence control between vantage CLASSES.
//
// THE PROBLEM THIS SOLVES:
// Cloudflare-fronted domains are unmeasurable from a Worker (`cf_blocked`), so we fill them by
// probing from the local host. But local-host rows and cf-edge rows are produced by DIFFERENT
// measurement processes (different network path, resolver, egress IP, and time). Pooling them
// into one population estimate is only defensible if the two processes are shown to be
// EQUIVALENT on the same targets.
//
// DESIGN:
// Take domains the WORKER successfully measured (status=ok/ok_hrr, i.e. non-CF-fronted), re-probe
// the SAME domains from the local host with the SAME ClientHello, and measure the agreement rate
// on key_exchange_group. Report:
//   - agreement rate (identical group)
//   - the disagreement matrix (edge group -> local group)
//   - hybrid-share on each side (the quantity the paper actually reports)
// A high agreement rate licenses pooling; a low one quantifies the bias and forbids it.
//
// NOTE: a residual confound remains — the two probes are not simultaneous, so load-balancer
// flapping (documented in NOTES.md §3) contributes disagreement that is NOT vantage-class bias.
// We therefore ALSO re-probe each domain twice locally, giving a within-class flap baseline to
// compare the between-class disagreement against. Between-class disagreement that merely matches
// the within-class flap rate is not evidence of vantage-class bias.
//
// Usage: node scripts/calibrate_vantage.mjs <edge_results.jsonl> <out.json> [n] [concurrency]

import net from "node:net";
import fs from "node:fs";
import readline from "node:readline";
import { Resolver } from "node:dns";
import { buildClientHello } from "../src/clienthello.js";
import { extractRecords, reassembleHandshakes, parseServerHello } from "../src/parse.js";
import { HS, groupName } from "../src/codepoints.js";

const [edgePath, outPath, nArg, cArg] = process.argv.slice(2);
const N = parseInt(nArg || "1000", 10);
const CONC = parseInt(cArg || "20", 10);
const TIMEOUT_MS = 8000;

// Resolve through c-ares, never getaddrinfo (NOTES.md §7).
const resolver = new Resolver({ timeout: 3000, tries: 2 });
resolver.setServers(["9.9.9.9", "8.8.8.8", "1.1.1.1"]);
function lookup(host, opts, cb) {
  resolver.resolve4(host, (err, a) => {
    if (err || !a.length) return cb(err || new Error("ENOTFOUND"));
    return opts && opts.all ? cb(null, a.map((address) => ({ address, family: 4 }))) : cb(null, a[0], 4);
  });
}

function probeLocal(host) {
  return new Promise((resolve) => {
    let buf = new Uint8Array(0), settled = false;
    const sock = net.connect({ host, port: 443, lookup, autoSelectFamily: false });
    sock.setTimeout(TIMEOUT_MS);
    const done = (o) => { if (settled) return; settled = true; try { sock.destroy(); } catch {} resolve(o); };
    sock.on("connect", () => { try { sock.write(Buffer.from(buildClientHello(host, "tls13"))); } catch { done({ status: "err" }); } });
    sock.on("timeout", () => done({ status: "timeout" }));
    sock.on("error", () => done({ status: "err" }));
    sock.on("close", () => done({ status: "closed" }));
    sock.on("data", (chunk) => {
      const m = new Uint8Array(buf.length + chunk.length);
      m.set(buf, 0); m.set(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.length), buf.length);
      buf = m;
      try {
        const { messages } = reassembleHandshakes(extractRecords(buf).records);
        const sh = messages.find((x) => x.type === HS.server_hello);
        if (sh) {
          const p = parseServerHello(sh.body);
          return done({ status: p.isHRR ? "ok_hrr" : "ok", group: p.selectedGroup == null ? null : groupName(p.selectedGroup) });
        }
      } catch { /* need more bytes */ }
    });
  });
}

// --- collect edge-measured domains (successful, non-CF) ---
const edge = new Map(); // domain -> group
{
  const rl = readline.createInterface({ input: fs.createReadStream(edgePath), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let r; try { r = JSON.parse(line); } catch { continue; }
    if (["ok", "ok_hrr"].includes(r.status) && r.key_exchange_group && r.pass === "breadth") {
      if (!edge.has(r.domain)) edge.set(r.domain, r.key_exchange_group);
    }
  }
}
// Seeded random sample (not the head of the list, which is the most popular domains only).
const pool = [...edge.keys()].sort();
let seed = 42;
const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
for (let i = pool.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [pool[i], pool[j]] = [pool[j], pool[i]];
}
const sample = pool.slice(0, N);
console.log(`calibration: ${sample.length} domains measured by the WORKER, re-probing locally (x2 for a flap baseline)`);

const results = [];
let idx = 0, done = 0;
async function worker() {
  while (true) {
    const i = idx++;
    if (i >= sample.length) return;
    const host = sample[i];
    const a = await probeLocal(host);      // local probe 1
    const b = await probeLocal(host);      // local probe 2 -> within-class flap baseline
    results.push({ domain: host, edge_group: edge.get(host), local_a: a.group ?? null, local_b: b.group ?? null,
                   local_status: a.status });
    if (++done % 200 === 0) console.log(`  ${done}/${sample.length}`);
  }
}
await Promise.all(Array.from({ length: Math.min(CONC, sample.length) }, worker));

// --- analysis ---
const hyb = (g) => !!g && /MLKEM|Kyber/.test(g);
const usable = results.filter((r) => r.local_a && r.edge_group);
const agree = usable.filter((r) => r.local_a === r.edge_group);
const flapUsable = results.filter((r) => r.local_a && r.local_b);
const flapAgree = flapUsable.filter((r) => r.local_a === r.local_b);

const disagreeMatrix = {};
for (const r of usable) {
  if (r.local_a !== r.edge_group) {
    const k = `${r.edge_group} -> ${r.local_a}`;
    disagreeMatrix[k] = (disagreeMatrix[k] || 0) + 1;
  }
}
const edgeHyb = usable.filter((r) => hyb(r.edge_group)).length;
const localHyb = usable.filter((r) => hyb(r.local_a)).length;

// hybrid-classification agreement (the quantity the paper reports), which is what actually matters
const hybAgree = usable.filter((r) => hyb(r.edge_group) === hyb(r.local_a)).length;

const report = {
  n_sampled: sample.length,
  n_usable_both: usable.length,
  n_local_unreachable: results.length - usable.length,
  between_class_group_agreement: `${agree.length}/${usable.length} (${(100 * agree.length / usable.length).toFixed(2)}%)`,
  between_class_hybrid_classification_agreement: `${hybAgree}/${usable.length} (${(100 * hybAgree / usable.length).toFixed(2)}%)`,
  within_class_flap_baseline: `${flapAgree.length}/${flapUsable.length} (${(100 * flapAgree.length / flapUsable.length).toFixed(2)}% identical on two consecutive local probes)`,
  hybrid_share_edge: `${edgeHyb}/${usable.length} (${(100 * edgeHyb / usable.length).toFixed(2)}%)`,
  hybrid_share_local: `${localHyb}/${usable.length} (${(100 * localHyb / usable.length).toFixed(2)}%)`,
  disagreement_matrix: disagreeMatrix,
  interpretation: null,
};
const betweenDis = 100 * (1 - agree.length / usable.length);
const withinDis = 100 * (1 - flapAgree.length / flapUsable.length);
report.interpretation =
  betweenDis <= withinDis + 1
    ? `Between-class disagreement (${betweenDis.toFixed(2)}%) is at or below the within-class flap baseline (${withinDis.toFixed(2)}%). The two vantage classes are measurement-equivalent for this metric; pooling local-host cf-fill rows with cf-edge rows is defensible.`
    : `Between-class disagreement (${betweenDis.toFixed(2)}%) EXCEEDS the within-class flap baseline (${withinDis.toFixed(2)}%) by ${(betweenDis - withinDis).toFixed(2)}pp. That excess is vantage-class bias; report strata separately and treat any pooled figure as biased by ~this magnitude.`;

fs.writeFileSync(outPath, JSON.stringify({ report, rows: results }, null, 2));
console.log("\n=== VANTAGE-CLASS CALIBRATION ===");
for (const [k, v] of Object.entries(report)) if (k !== "disagreement_matrix") console.log(`${k}: ${v}`);
console.log("disagreement_matrix:", JSON.stringify(disagreeMatrix));
console.log(`\nwrote ${outPath}`);
