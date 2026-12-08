// local_probe.mjs — probe domains from THIS HOST's IP using Node raw TCP sockets.
//
// WHY: Cloudflare Workers block outbound sockets to Cloudflare IP ranges, so ~35% of popular
// domains (`status=cf_blocked`) are unmeasurable from the edge. This host has no such block.
//
// METHODOLOGICALLY IMPORTANT: this reuses the EXACT same modules as the Worker
// (clienthello.js / parse.js / x509.js / codepoints.js) — identical ClientHello bytes, identical
// ServerHello parsing. Only the transport differs (node:net instead of cloudflare:sockets).
// Rows are therefore directly comparable to Worker rows; they are tagged
// vantage_class="local-host" (vs "cf-edge") so the distinction is never lost in analysis.
//
// Usage:
//   node scripts/local_probe.mjs <domains.txt> <out.jsonl> [concurrency] [--cert] [--limit N]

import net from "node:net";
import fs from "node:fs";
import readline from "node:readline";
import { Resolver } from "node:dns/promises";
import { cfRangesLoad, classifyIp } from "./cfranges.mjs";

// DNS DISCIPLINE (learned the hard way — see NOTES.md §7):
// getaddrinfo() has no timeout control and issues A+AAAA+retries per call. Bulk-probing a list
// whose tail is full of dead domains produced thousands of NXDOMAIN queries and got this host
// RATE-LIMITED by the configured resolver (1.1.1.1), after which getaddrinfo() simply hung —
// which in turn manufactured spurious `timeout` rows (survivorship bias). We therefore resolve
// EXPLICITLY via c-ares with a hard timeout, cap DNS concurrency, and then connect to the
// resolved IP with SNI set to the hostname. One lookup per domain, bounded, and it yields the
// ground-truth IP for the Cloudflare-range check for free.
const DNS_SERVERS = ["1.1.1.1", "8.8.8.8", "9.9.9.9"];
// One c-ares resolver per upstream, used round-robin so no single public resolver takes the load.
const resolvers = DNS_SERVERS.map((s) => {
  const r = new Resolver({ timeout: 3000, tries: 1 });
  r.setServers([s]);
  return r;
});
let nextResolver = 0;
const RUN_ID = process.env.RUN_ID || "cf-fill-v1";

async function resolveHost(host) {
  if (net.isIP(host)) return { ip: host, err: null };
  const first = nextResolver++ % resolvers.length;
  const r1 = await resolveWith(resolvers[first], host);
  // A definitive answer (an address, NXDOMAIN or no data) stands; a resolver failure gets one
  // more try on a different upstream so it is not mistaken for a dead domain.
  if (r1.ip || r1.err === "ENOTFOUND" || r1.err === "ENODATA") return r1;
  return resolveWith(resolvers[(first + 1) % resolvers.length], host);
}

async function resolveWith(resolver, host) {
  try {
    const a = await resolver.resolve4(host);
    if (a && a.length) return { ip: a[0], err: null };
  } catch (e) {
    // fall through to AAAA only for NODATA; NOTFOUND means the name doesn't exist
    if (e.code !== "ENODATA" && e.code !== "ENOTFOUND" && e.code !== "ESERVFAIL") {
      return { ip: null, err: e.code || "dns_error" };
    }
  }
  try {
    const aaaa = await resolver.resolve6(host);
    if (aaaa && aaaa.length) return { ip: aaaa[0], err: null };
  } catch (e) {
    return { ip: null, err: e.code || "dns_error" };
  }
  return { ip: null, err: "ENOTFOUND" };
}
import { buildClientHello } from "../src/clienthello.js";
import { extractRecords, reassembleHandshakes, parseServerHello, extractLeafCertTls12 } from "../src/parse.js";
import { parseCertificate } from "../src/x509.js";
import { HS, groupName, classifyGroup, cipherName, versionName, isRsaKeyTransport } from "../src/codepoints.js";

const args = process.argv.slice(2);
const inPath = args[0];
const outPath = args[1];
const concurrency = parseInt(args[2] || "80", 10);
const wantCert = args.includes("--cert");
const limitIdx = args.indexOf("--limit");
const limit = limitIdx >= 0 ? parseInt(args[limitIdx + 1], 10) : 0;
const TIMEOUT_MS = 8000;

// Stable schema identical to the Worker's scan.js row.
const BASE_ROW = {
  domain: null, status: null, error: null,
  tls_version: null, cipher_suite: null, key_exchange_group: null,
  key_exchange_group_code: null, key_exchange_category: null, hrr: null,
  tls12_status: null, tls12_version: null, tls12_cipher_suite: null, tls12_kex: null,
  tls12_rsa_key_transport: null, cert_signature_algorithm: null, cert_public_key_algorithm: null,
  cert_key_size: null, cert_not_before: null, cert_not_after: null, cert_issuer_cn: null,
  cert_parse_error: null, elapsed_ms: null,
};

function classifyErr(e) {
  const c = e && e.code;
  if (c === "ETIMEDOUT" || e.message === "__timeout__") return "timeout";
  if (c === "ECONNREFUSED") return "refused";
  if (c === "ENOTFOUND" || c === "EAI_AGAIN") return "dns_fail";
  if (c === "ECONNRESET") return "reset";
  if (c === "EHOSTUNREACH" || c === "ENETUNREACH") return "unreachable";
  return "connect_error";
}

// Connect to a PRE-RESOLVED ip, but always send SNI = host (so the server picks the right cert
// and TLS config — connecting by IP without SNI would measure the wrong vhost).
function probeOnce(host, ip, mode) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let buf = new Uint8Array(0);
    let settled = false;
    const sock = net.connect({ host: ip, port: 443 });
    sock.setTimeout(TIMEOUT_MS);
    const remoteIp = ip;
    const done = (o) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      resolve({ ...o, remote_ip: remoteIp, elapsed_ms: Date.now() - t0 });
    };
    sock.on("connect", () => {
      try { sock.write(Buffer.from(buildClientHello(host, mode))); }
      catch (e) { done({ status: "write_error", error: e.message }); }
    });
    sock.on("timeout", () => done({ status: "timeout" }));
    sock.on("error", (e) => done({ status: classifyErr(e), error: e.code || e.message }));
    sock.on("close", () => done({ status: buf.length ? "incomplete" : "closed_no_data" }));
    sock.on("data", (chunk) => {
      const m = new Uint8Array(buf.length + chunk.length);
      m.set(buf, 0); m.set(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.length), buf.length);
      buf = m;
      if (buf.length > 65536) return done({ status: "too_large" });
      let recs;
      try { recs = extractRecords(buf); } catch { return; }
      let asm;
      try { asm = reassembleHandshakes(recs.records); } catch { return; }
      const { messages, alert, sawAppData } = asm;
      const sh = messages.find((x) => x.type === HS.server_hello);
      if (mode === "tls12") {
        const cert = messages.find((x) => x.type === HS.certificate);
        const hdone = messages.find((x) => x.type === HS.server_hello_done);
        if (sh && (cert || hdone || alert)) {
          let p;
          try { p = parseServerHello(sh.body); } catch (e) { return done({ status: "parse_error", error: e.message }); }
          const out = { status: "ok", _sh: p };
          if (cert) {
            try {
              const der = extractLeafCertTls12(cert.body);
              if (der) out._cert = parseCertificate(der);
            } catch (e) { out._certErr = e.message; }
          }
          return done(out);
        }
        if (alert && !sh) return done({ status: "alert", error: alert.descriptionName });
        return;
      }
      if (sh) {
        let p;
        try { p = parseServerHello(sh.body); } catch (e) { return done({ status: "parse_error", error: e.message }); }
        return done({ status: p.isHRR ? "ok_hrr" : "ok", _sh: p });
      }
      if (alert) return done({ status: "alert", error: alert.descriptionName });
      if (sawAppData) return done({ status: "no_serverhello_before_appdata" });
    });
  });
}

async function scanDomain(host) {
  const t0 = Date.now();
  const row = { ...BASE_ROW, domain: host };

  // Resolve once, explicitly, with a bounded timeout (see DNS DISCIPLINE above).
  const { ip, err } = await resolveHost(host);
  if (!ip) {
    row.status = err === "ENOTFOUND" || err === "ENODATA" ? "dns_fail" : "dns_error";
    row.error = err;
    row.blocked_truth = "dns_fail";
    row.elapsed_ms = Date.now() - t0;
    row.pass = "breadth-cf-fill"; row.vantage_class = "local-host";
    row.colo = "LOCAL-NZ"; row.colo_country = "NZ"; row.run_id = RUN_ID;
    row.ts = new Date().toISOString();
    return row;
  }

  const r13 = await probeOnce(host, ip, "tls13");
  row.status = r13.status;
  row.error = r13.error ?? null;
  if (r13._sh) {
    const p = r13._sh;
    row.tls_version = versionName(p.negotiatedVersion);
    row.cipher_suite = cipherName(p.cipher);
    row.hrr = p.isHRR;
    if (p.selectedGroup != null) {
      row.key_exchange_group = groupName(p.selectedGroup);
      row.key_exchange_group_code = p.selectedGroup;
      row.key_exchange_category = classifyGroup(p.selectedGroup);
    }
  }
  const reachable = ["ok", "ok_hrr"].includes(r13.status);
  if (wantCert && reachable) {
    const r12 = await probeOnce(host, ip, "tls12");
    row.tls12_status = r12.status;
    if (r12._sh) {
      row.tls12_version = versionName(r12._sh.negotiatedVersion);
      row.tls12_cipher_suite = cipherName(r12._sh.cipher);
      row.tls12_rsa_key_transport = isRsaKeyTransport(r12._sh.cipher);
      row.tls12_kex = isRsaKeyTransport(r12._sh.cipher) ? "rsa" : "ecdhe";
    }
    if (r12._cert) Object.assign(row, r12._cert);
    if (r12._certErr) row.cert_parse_error = r12._certErr;
  }
  // Ground truth for the Worker's ambiguous cf_blocked status (NOTES.md §0), from the IP we
  // resolved and actually connected to. Independent of whether the TLS probe itself succeeded.
  row.remote_ip = ip;
  const ipClass = classifyIp(ip);
  row.blocked_truth = ipClass === "cf" ? "cf_fronted"          // genuine, unmeasurable-from-edge
    : ipClass === "non-cf" ? "blocked_other"                    // refused by the Worker for another reason
    : "unknown";

  row.elapsed_ms = Date.now() - t0;
  row.pass = "breadth-cf-fill";
  row.vantage_class = "local-host";   // vs "cf-edge" for Worker rows
  row.colo = "LOCAL-NZ";              // this host's egress (Auckland, NZ)
  row.colo_country = "NZ";
  row.run_id = RUN_ID;
  row.ts = new Date().toISOString();
  return row;
}

// ---- resumable driver ----
const done = new Set();
const statePath = outPath + ".state";
if (fs.existsSync(statePath)) {
  for (const l of fs.readFileSync(statePath, "utf8").split("\n")) if (l.trim()) done.add(l.trim());
}
let domains = [];
{
  const rl = readline.createInterface({ input: fs.createReadStream(inPath), crlfDelay: Infinity });
  for await (const line of rl) {
    const d = line.trim();
    if (d && !done.has(d)) domains.push(d);
  }
}
if (limit) domains = domains.slice(0, limit);
const cfr = await cfRangesLoad();   // one fetch; enables per-row Cloudflare ground truth
console.log(`local_probe: ${domains.length} domains to probe (${done.size} already done), concurrency=${concurrency}, cert=${wantCert}`);
console.log(`  loaded Cloudflare published ranges: ${cfr.v4} v4 + ${cfr.v6} v6`);
if (concurrency > 30) console.warn(`  WARNING: concurrency ${concurrency} > 30 induced ~94% spurious timeouts + local DNS saturation in testing (see NOTES.md). Results may be survivorship-biased.`);

const out = fs.createWriteStream(outPath, { flags: "a" });
const state = fs.createWriteStream(statePath, { flags: "a" });
let idx = 0, completed = 0, okCount = 0, hybrid = 0;
const t0 = Date.now();

async function worker() {
  while (true) {
    const i = idx++;
    if (i >= domains.length) return;
    const host = domains[i];
    let row;
    try { row = await scanDomain(host); }
    catch (e) { row = { ...BASE_ROW, domain: host, status: "error", error: String(e && e.message), pass: "breadth-cf-fill", vantage_class: "local-host", colo: "LOCAL-NZ", colo_country: "NZ", run_id: RUN_ID, ts: new Date().toISOString() }; }
    out.write(JSON.stringify(row) + "\n");
    state.write(host + "\n");
    completed++;
    if (["ok", "ok_hrr"].includes(row.status)) {
      okCount++;
      if (row.key_exchange_group && /MLKEM|Kyber/.test(row.key_exchange_group)) hybrid++;
    }
    if (completed % 250 === 0) {
      const rate = completed / ((Date.now() - t0) / 1000);
      console.log(`  ${completed}/${domains.length} done, ${okCount} ok, ${hybrid} hybrid (${(100 * hybrid / Math.max(okCount, 1)).toFixed(1)}%), ${rate.toFixed(0)}/s`);
    }
  }
}

await Promise.all(Array.from({ length: Math.min(concurrency, domains.length) }, worker));
out.end(); state.end();
console.log(`DONE: ${completed} probed, ${okCount} ok, ${hybrid} hybrid (${(100 * hybrid / Math.max(okCount, 1)).toFixed(1)}% of ok) in ${((Date.now() - t0) / 1000).toFixed(0)}s -> ${outPath}`);
