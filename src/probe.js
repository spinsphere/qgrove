// probe.js — the socket I/O layer (Worker-only; imports cloudflare:sockets).
// Opens a raw TCP socket, sends our ClientHello, reads and parses the plaintext
// ServerHello / Certificate. Never throws: always returns a result row with a status.

import { connect } from "cloudflare:sockets";
import { buildClientHello } from "./clienthello.js";
import { extractRecords, reassembleHandshakes, parseServerHello, extractLeafCertTls12 } from "./parse.js";
import { HS } from "./codepoints.js";
import { groupName, classifyGroup, cipherName, versionName, isRsaKeyTransport } from "./codepoints.js";
import { parseCertificate } from "./x509.js";

const MAX_READ_BYTES = 65536; // safety cap on how much we buffer per probe
// How long to wait for socket.close() before abandoning it. Healthy peers close in ~ms; dead
// peers can take ~19.5s (OS connect timeout), which we must not pay. See the finally block.
const CLOSE_GRACE_MS = 400;

function classifyConnectError(msg) {
  const m = (msg || "").toLowerCase();
  if (m.includes("proxy request failed") || m.includes("cannot connect to the specified address")) {
    // Cloudflare blocks sockets to its own IP ranges, localhost and private IPs.
    return "cf_blocked";
  }
  if (m.includes("port 25")) return "port_blocked";
  if (m.includes("refused")) return "refused";
  return "connect_error";
}

function raceTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("__timeout__")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * One probe against host:port. `mode` selects the ClientHello flavour and how much of the
 * response we wait for ("tls13": ServerHello only; "tls12": ServerHello + Certificate).
 * @returns {Promise<object>} result row (never rejects)
 */
export async function probe(hostname, { port = 443, mode = "tls13", timeoutMs = 10000 } = {}) {
  const started = Date.now();
  // ONE deadline for the whole probe (connect + read). Applying timeoutMs separately to each
  // phase let a single probe run for ~2x the documented timeout, which both blew the batch
  // wall-clock and made the reported timeout wrong. The stated timeout must be the real bound.
  const deadline = started + timeoutMs;
  const remaining = () => deadline - Date.now();
  let socket;
  try {
    socket = connect({ hostname, port }, { secureTransport: "off", allowHalfOpen: false });
    // Surface connect errors early (the CF-IP block rejects socket.opened).
    try {
      await raceTimeout(socket.opened, Math.max(1, remaining()));
    } catch (e) {
      if (e.message === "__timeout__") return row(hostname, port, mode, { status: "timeout" }, started);
      return row(hostname, port, mode, { status: classifyConnectError(e.message), error: e.message }, started);
    }

    const writer = socket.writable.getWriter();
    await writer.write(buildClientHello(hostname, mode));
    writer.releaseLock();

    const reader = socket.readable.getReader();
    let buf = new Uint8Array(0);
    let result = { status: "no_response" };

    while (true) {
      if (remaining() <= 0) {
        result = { status: "timeout" };
        break;
      }
      let chunk;
      try {
        chunk = await raceTimeout(reader.read(), remaining());
      } catch (e) {
        result = e.message === "__timeout__" ? { status: "timeout" } : { status: "read_error", error: e.message };
        break;
      }
      if (chunk.done) {
        result = interpret(buf, mode) || { status: buf.length ? "incomplete" : "closed_no_data" };
        break;
      }
      if (chunk.value && chunk.value.length) {
        const merged = new Uint8Array(buf.length + chunk.value.length);
        merged.set(buf, 0);
        merged.set(chunk.value, buf.length);
        buf = merged;
      }
      const done = interpret(buf, mode);
      if (done) {
        result = done;
        break;
      }
      if (buf.length > MAX_READ_BYTES) {
        result = { status: "too_large" };
        break;
      }
    }
    try { reader.releaseLock(); } catch {}
    return row(hostname, port, mode, result, started);
  } catch (e) {
    return row(hostname, port, mode, { status: "error", error: e && e.message }, started);
  } finally {
    // Closing needs a BOUNDED wait, and both extremes are wrong:
    //  * `await socket.close()` blocks until the OS connect gives up (~19.5s) on a socket whose
    //    TCP connect never completed — the probe timed out at 2s but took 19.5s to return, which
    //    made the documented timeout a lie and cost ~3x throughput.
    //  * fire-and-forget leaves up to `batch` sockets pending per invocation, and the runtime
    //    kills the whole invocation with `503 error code: 1102` (exceeded resource limits).
    // So: wait a little (healthy sockets close in ~ms), then abandon. Only the handful of dead
    // sockets per batch are left for the runtime to reclaim, which it tolerates.
    if (socket) {
      try {
        await raceTimeout(socket.close(), CLOSE_GRACE_MS);
      } catch {
        /* close is slow (dead peer) — abandon it; the runtime reclaims it */
      }
    }
  }
}

/**
 * Given accumulated bytes, return a finished result object if we have enough, else null.
 */
function interpret(buf, mode) {
  if (buf.length < 5) return null;
  const { records } = extractRecords(buf);
  const { messages, alert, sawAppData } = reassembleHandshakes(records);
  const sh = messages.find((m) => m.type === HS.server_hello);

  if (mode === "tls12") {
    const cert = messages.find((m) => m.type === HS.certificate);
    const done = messages.find((m) => m.type === HS.server_hello_done);
    if (sh && (cert || done || alert)) {
      const out = parseSH(sh);
      out.status = "ok";
      if (cert) {
        try {
          const der = extractLeafCertTls12(cert.body);
          if (der) Object.assign(out, parseCertificate(der));
        } catch (e) {
          out.cert_parse_error = e.message;
        }
      }
      out.tls12_rsa_key_transport = isRsaKeyTransport(out._cipherCode);
      return out;
    }
    if (alert && !sh) return { status: "alert", alert: alert.descriptionName, alert_level: alert.level };
    return null;
  }

  // tls13
  if (sh) {
    const out = parseSH(sh);
    out.status = out.hrr ? "ok_hrr" : "ok";
    return out;
  }
  if (alert) return { status: "alert", alert: alert.descriptionName, alert_level: alert.level };
  if (sawAppData) return { status: "no_serverhello_before_appdata" };
  return null;
}

function parseSH(shMsg) {
  const p = parseServerHello(shMsg.body);
  return {
    hrr: p.isHRR,
    tls_version: versionName(p.negotiatedVersion),
    tls_version_code: p.negotiatedVersion,
    cipher_suite: cipherName(p.cipher),
    _cipherCode: p.cipher,
    key_exchange_group: p.selectedGroup == null ? null : groupName(p.selectedGroup),
    key_exchange_group_code: p.selectedGroup,
    key_exchange_category: p.selectedGroup == null ? null : classifyGroup(p.selectedGroup),
    alpn: p.alpn,
  };
}

function row(hostname, port, mode, result, started) {
  const r = { host: hostname, port, mode, elapsed_ms: Date.now() - started, ...result };
  delete r._cipherCode;
  return r;
}
