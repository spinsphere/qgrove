// probe-node.mjs — validate the pure ClientHello/ServerHello code against REAL servers,
// using Node's raw TCP sockets (from this machine, independent of Cloudflare's edge).
// This checks correctness of the TLS logic only; Cloudflare-specific behaviour (IP block,
// CPU budget) is tested separately on a deployed Worker.

import net from "node:net";
import { buildClientHello } from "../src/clienthello.js";
import { extractRecords, reassembleHandshakes, parseServerHello } from "../src/parse.js";
import { HS } from "../src/codepoints.js";
import { groupName, classifyGroup, cipherName, versionName } from "../src/codepoints.js";

const TARGETS = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      "cloudflare.com", // Cloudflare edge — expect X25519MLKEM768
      "www.google.com", // Google — expect X25519MLKEM768
      "github.com",
      "example.com",
      "www.microsoft.com",
      "www.amazon.com",
      "dnb.no", // Norwegian bank (non-CF origin candidate)
    ];

function probeTls13(host, port = 443, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const t0 = process.hrtime.bigint();
    let buf = new Uint8Array(0);
    let done = false;
    const sock = net.connect({ host, port });
    const finish = (result) => {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch {}
      const parseUs = Number(process.hrtime.bigint() - result._t1) / 1000;
      resolve({ host, ...result, wall_ms: Number(process.hrtime.bigint() - t0) / 1e6, parse_us: parseUs });
    };
    const timer = setTimeout(() => finish({ status: "timeout", _t1: process.hrtime.bigint() }), timeoutMs);
    sock.on("connect", () => {
      sock.write(Buffer.from(buildClientHello(host, "tls13")));
    });
    sock.on("data", (chunk) => {
      const merged = new Uint8Array(buf.length + chunk.length);
      merged.set(buf, 0);
      merged.set(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.length), buf.length);
      buf = merged;
      const t1 = process.hrtime.bigint();
      const { records } = extractRecords(buf);
      const { messages, alert, sawAppData } = reassembleHandshakes(records);
      const sh = messages.find((m) => m.type === HS.server_hello);
      if (sh) {
        const p = parseServerHello(sh.body);
        clearTimeout(timer);
        finish({
          status: p.isHRR ? "ok_hrr" : "ok",
          hrr: p.isHRR,
          tls_version: versionName(p.negotiatedVersion),
          cipher: cipherName(p.cipher),
          group_code: p.selectedGroup,
          group: p.selectedGroup == null ? null : groupName(p.selectedGroup),
          category: p.selectedGroup == null ? null : classifyGroup(p.selectedGroup),
          alpn: p.alpn,
          _t1: t1,
        });
      } else if (alert) {
        clearTimeout(timer);
        finish({ status: "alert", alert: alert.descriptionName, _t1: t1 });
      } else if (sawAppData) {
        clearTimeout(timer);
        finish({ status: "no_serverhello_before_appdata", _t1: t1 });
      }
      // else: need more bytes
    });
    sock.on("error", (e) => {
      clearTimeout(timer);
      finish({ status: "error", error: e.code || e.message, _t1: process.hrtime.bigint() });
    });
    sock.on("close", () => {
      clearTimeout(timer);
      finish({ status: "closed_no_data", _t1: process.hrtime.bigint() });
    });
  });
}

const results = [];
for (const t of TARGETS) {
  results.push(await probeTls13(t));
}
console.log("\n=== TLS 1.3 probe results (Node raw socket) ===\n");
for (const r of results) {
  const grp = r.group ? `${r.group} [${r.category}]` : "-";
  console.log(
    `${r.host.padEnd(22)} ${String(r.status).padEnd(10)} ${String(r.tls_version || "").padEnd(8)} ` +
      `grp=${String(grp).padEnd(34)} ${r.hrr ? "HRR " : ""}${r.cipher || r.error || r.alert || ""}` +
      `  (wall ${r.wall_ms?.toFixed(0)}ms, parse ${r.parse_us?.toFixed(0)}us)`,
  );
}
console.log("");
