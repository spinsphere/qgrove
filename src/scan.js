// scan.js — compose the TLS 1.3 probe (+ optional TLS 1.2 cert probe) into ONE stable-schema
// row per domain. The caller stamps run context (colo, run_id, pass, ts).

import { probe } from "./probe.js";

// One row per (domain x vantage). Null-filled so every row has the same keys (stable CSV/JSONL).
const BASE_ROW = {
  domain: null,
  status: null, // overall: the TLS 1.3 probe status (ok, ok_hrr, cf_blocked, timeout, refused, alert, ...)
  error: null,
  // TLS 1.3 (Tier 1)
  tls_version: null,
  cipher_suite: null,
  key_exchange_group: null,
  key_exchange_group_code: null,
  key_exchange_category: null,
  hrr: null,
  // TLS 1.2 cert probe (Tier 2) — only populated when cert=true
  tls12_status: null,
  tls12_version: null,
  tls12_cipher_suite: null,
  tls12_kex: null, // "ecdhe" | "rsa" | null
  tls12_rsa_key_transport: null, // true => no forward secrecy (full HNDL exposure)
  cert_signature_algorithm: null,
  cert_public_key_algorithm: null,
  cert_key_size: null,
  cert_not_before: null,
  cert_not_after: null,
  cert_issuer_cn: null,
  cert_parse_error: null,
  elapsed_ms: null,
};

export async function scanDomain(host, { cert = false, timeoutMs = 10000 } = {}) {
  const t0 = Date.now();
  const row = { ...BASE_ROW, domain: host };

  const r13 = await probe(host, { mode: "tls13", timeoutMs });
  row.status = r13.status;
  row.error = r13.error ?? null;
  row.tls_version = r13.tls_version ?? null;
  row.cipher_suite = r13.cipher_suite ?? null;
  row.key_exchange_group = r13.key_exchange_group ?? null;
  row.key_exchange_group_code = r13.key_exchange_group_code ?? null;
  row.key_exchange_category = r13.key_exchange_category ?? null;
  row.hrr = r13.hrr ?? null;

  // Only attempt the cert probe if the host was reachable (skip cf_blocked/dns/refused — a
  // second socket would just burn subrequest budget on a target we already know is unreachable).
  const reachable = !["cf_blocked", "timeout", "refused", "connect_error", "port_blocked"].includes(r13.status);
  if (cert && reachable) {
    const r12 = await probe(host, { mode: "tls12", timeoutMs });
    row.tls12_status = r12.status;
    row.tls12_version = r12.tls_version ?? null;
    row.tls12_cipher_suite = r12.cipher_suite ?? null;
    row.tls12_rsa_key_transport = r12.tls12_rsa_key_transport ?? null;
    if (r12.tls12_rsa_key_transport === true) row.tls12_kex = "rsa";
    else if (r12.cipher_suite) row.tls12_kex = "ecdhe";
    row.cert_signature_algorithm = r12.cert_signature_algorithm ?? null;
    row.cert_public_key_algorithm = r12.cert_public_key_algorithm ?? null;
    row.cert_key_size = r12.cert_key_size ?? null;
    row.cert_not_before = r12.cert_not_before ?? null;
    row.cert_not_after = r12.cert_not_after ?? null;
    row.cert_issuer_cn = r12.cert_issuer_cn ?? null;
    row.cert_parse_error = r12.cert_parse_error ?? null;
  }

  row.elapsed_ms = Date.now() - t0;
  return row;
}

export const ROW_KEYS = Object.keys(BASE_ROW);
