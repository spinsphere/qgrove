// provider_flows.mjs — which networks did the upgrades happen on?
//
// For domains the Worker measured with TLS 1.3 in both runs, resolve the current address and map
// it to its origin AS using Team Cymru's DNS interface. c-ares only (NOTES.md §7).
//
// Usage: node scripts/provider_flows.mjs <old results.jsonl> <new results.jsonl> <out.json> [concurrency] [sample]
import fs from "node:fs";
import readline from "node:readline";
import { Resolver } from "node:dns/promises";

const [oldPath, newPath, outPath, cArg, sArg] = process.argv.slice(2);
const CONC = parseInt(cArg || "16", 10);
const SAMPLE = parseInt(sArg || "0", 10);

async function edgeHybrid(path) {
  const m = new Map();
  const rl = readline.createInterface({ input: fs.createReadStream(path), crlfDelay: Infinity });
  for await (const line of rl) {
    const r = JSON.parse(line);
    if (r.pass !== "breadth" || !["ok", "ok_hrr"].includes(r.status) || !r.key_exchange_group) continue;
    if (!m.has(r.domain) || r.run_id === "breadth-cron") m.set(r.domain, /MLKEM|Kyber/.test(r.key_exchange_group));
  }
  return m;
}

const resolvers = ["1.1.1.1", "8.8.8.8", "9.9.9.9"].map((s) => {
  const r = new Resolver({ timeout: 3000, tries: 2 });
  r.setServers([s]);
  return r;
});
let n = 0;
const pick = () => resolvers[n++ % resolvers.length];
const originCache = new Map();
function origin(ip) {
  const key = ip.split(".").slice(0, 3).join(".");
  if (!originCache.has(key)) {
    const q = `${ip.split(".").reverse().join(".")}.origin.asn.cymru.com`;
    originCache.set(key, pick().resolveTxt(q).then((t) => t[0].join("").split("|")[0].trim().split(" ")[0], () => null));
  }
  return originCache.get(key);
}

const [a, b] = [await edgeHybrid(oldPath), await edgeHybrid(newPath)];
// optional 5th argument: seeded random sample of the panel (all of it if omitted)
let panel = [...a.keys()].filter((d) => b.has(d)).sort();
let seed = 42;
for (let i = panel.length - 1; i > 0; i--) {
  seed = (seed * 48271) % 2147483647;
  const j = seed % (i + 1);
  [panel[i], panel[j]] = [panel[j], panel[i]];
}
if (SAMPLE) panel = panel.slice(0, SAMPLE);
const tally = new Map(); // asn -> {n, jul, dec, ch, hc}
let idx = 0, unresolved = 0;
async function worker() {
  while (idx < panel.length) {
    const d = panel[idx++];
    if (idx % 500 === 0) console.error(`${idx}/${panel.length} ${Math.round(process.uptime())}s`);
    let asn = null;
    try { asn = await origin((await pick().resolve4(d))[0]); } catch { /* unresolved */ }
    if (!asn) { unresolved++; continue; }
    const t = tally.get(asn) || { n: 0, jul: 0, dec: 0, ch: 0, hc: 0 };
    t.n++; t.jul += +a.get(d); t.dec += +b.get(d);
    t.ch += +(!a.get(d) && b.get(d)); t.hc += +(a.get(d) && !b.get(d));
    tally.set(asn, t);
  }
}
await Promise.all(Array.from({ length: CONC }, worker));

const top = [...tally.entries()].sort((x, y) => y[1].ch - x[1].ch).slice(0, 15);
const networks = [];
for (const [asn, t] of top) {
  let name = `AS${asn}`;
  try { name = (await pick().resolveTxt(`AS${asn}.asn.cymru.com`))[0].join("").split("|").pop().trim(); } catch { /* keep */ }
  networks.push({ asn, name, ...t });
}
const total = [...tally.values()].reduce((s, t) => {
  for (const k of Object.keys(t)) s[k] = (s[k] || 0) + t[k];
  return s;
}, {});
fs.writeFileSync(outPath, JSON.stringify({ panel: panel.length, unresolved, asns: tally.size, total, networks }, null, 1));
console.log(JSON.stringify({ panel: panel.length, unresolved, total }));
for (const x of networks) console.log(`${x.asn}\t${x.name}\tn=${x.n} jul=${x.jul} dec=${x.dec} ch=${x.ch} hc=${x.hc}`);
