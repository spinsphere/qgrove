// test-tls12.mjs — validate the TLS 1.2 cert probe + X.509 DER parser against real servers
// (Node raw sockets, independent of Cloudflare).
import net from "node:net";
import { buildClientHello } from "../src/clienthello.js";
import { extractRecords, reassembleHandshakes, parseServerHello, extractLeafCertTls12 } from "../src/parse.js";
import { parseCertificate } from "../src/x509.js";
import { HS, cipherName, versionName, isRsaKeyTransport } from "../src/codepoints.js";

function probe12(host, port = 443, timeoutMs = 9000) {
  return new Promise((resolve) => {
    let buf = new Uint8Array(0);
    let done = false;
    const sock = net.connect({ host, port });
    const finish = (o) => { if (done) return; done = true; try { sock.destroy(); } catch {} resolve({ host, ...o }); };
    const timer = setTimeout(() => finish({ status: "timeout" }), timeoutMs);
    sock.on("connect", () => sock.write(Buffer.from(buildClientHello(host, "tls12"))));
    sock.on("data", (chunk) => {
      const m = new Uint8Array(buf.length + chunk.length);
      m.set(buf, 0); m.set(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.length), buf.length); buf = m;
      const { records } = extractRecords(buf);
      const { messages, alert } = reassembleHandshakes(records);
      const sh = messages.find((x) => x.type === HS.server_hello);
      const cert = messages.find((x) => x.type === HS.certificate);
      const hdone = messages.find((x) => x.type === HS.server_hello_done);
      if (sh && (cert || hdone || alert)) {
        clearTimeout(timer);
        const p = parseServerHello(sh.body);
        let out = { status: "ok", tls_version: versionName(p.negotiatedVersion), cipher: cipherName(p.cipher),
          rsa_kex: isRsaKeyTransport(p.cipher) };
        if (cert) {
          try { const der = extractLeafCertTls12(cert.body); if (der) out = { ...out, ...parseCertificate(der) }; }
          catch (e) { out.cert_parse_error = e.message; }
        }
        finish(out);
      } else if (alert && !sh) { clearTimeout(timer); finish({ status: "alert", alert: alert.descriptionName }); }
    });
    sock.on("error", (e) => { clearTimeout(timer); finish({ status: "error", error: e.code || e.message }); });
    sock.on("close", () => { clearTimeout(timer); finish({ status: buf.length ? "incomplete" : "closed" }); });
  });
}

const hosts = process.argv.slice(2).length ? process.argv.slice(2)
  : ["github.com", "www.microsoft.com", "dnb.no", "www.bankofamerica.com", "www.google.com", "amazon.com"];
console.log("\n=== TLS 1.2 cert probe validation ===\n");
for (const h of hosts) {
  const r = await probe12(h);
  if (r.status !== "ok") { console.log(`${h.padEnd(24)} ${r.status} ${r.alert || r.error || ""}`); continue; }
  console.log(`${h.padEnd(24)} ${r.tls_version} ${r.rsa_kex ? "RSA-KEX(no-PFS!) " : ""}${r.cipher}`);
  console.log(`  cert: sig=${r.cert_signature_algorithm} pk=${r.cert_public_key_algorithm} bits=${r.cert_key_size}`);
  console.log(`        valid ${r.cert_not_before} .. ${r.cert_not_after}  issuer="${r.cert_issuer_cn}"`);
}
console.log("");
