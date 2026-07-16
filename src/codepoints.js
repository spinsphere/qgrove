// codepoints.js — IANA TLS codepoints and human-readable names.
//
// PRIMARY SOURCE: IANA TLS parameters registry
//   https://www.iana.org/assignments/tls-parameters/tls-parameters.xhtml
//   (Supported Groups CSV: tls-parameters-8.csv, fetched 2026-07-16)
// Hybrid ML-KEM groups cross-checked against RFC-ietf-tls-ecdhe-mlkem-05.
// Every value below was verified against the registry — not from memory.

// ---- TLS Supported Groups (a.k.a. "named groups" / key_exchange groups) ----
export const GROUPS = {
  // classical ECDHE
  secp256r1: 0x0017, // 23
  secp384r1: 0x0018, // 24
  secp521r1: 0x0019, // 25
  x25519: 0x001d, // 29
  x448: 0x001e, // 30
  // pure ML-KEM (rarely used standalone in TLS)
  MLKEM512: 0x0200, // 512
  MLKEM768: 0x0201, // 513
  MLKEM1024: 0x0202, // 514
  // hybrid ML-KEM (the ones that matter for HNDL)
  SecP256r1MLKEM512: 0x11e9, // 4585
  MLKEM512X25519: 0x11ea, // 4586
  SecP256r1MLKEM768: 0x11eb, // 4587
  X25519MLKEM768: 0x11ec, // 4588  <-- PRIMARY METRIC (IANA Recommended=Y)
  SecP384r1MLKEM1024: 0x11ed, // 4589
  curveSM2MLKEM768: 0x11ee, // 4590
  // obsolete pre-standard hybrids (still seen in the wild on older CDN configs)
  X25519Kyber768Draft00: 0x6399, // 25497 (OBSOLETE per IANA)
  SecP256r1Kyber768Draft00: 0x639a, // 25498 (OBSOLETE per IANA)
};

// Reverse map: codepoint -> canonical name
export const GROUP_NAMES = Object.fromEntries(
  Object.entries(GROUPS).map(([k, v]) => [v, k]),
);

// Non-IANA experimental codepoints occasionally observed (Open Quantum Safe / early BoringSSL).
// Flagged as non-standard; kept only so we can name them rather than report "unknown".
export const EXPERIMENTAL_GROUP_NAMES = {
  0xfe30: "X25519Kyber512Draft00(OQS)",
  0xfe31: "X25519Kyber768Draft00(OQS)",
  0x2f39: "X25519Kyber512Draft00(BoringSSL)",
};

/**
 * Classify a group codepoint into a coarse category for the paper's aggregates.
 * @returns {"classical"|"pqc_hybrid"|"pqc_pure"|"pqc_hybrid_legacy"|"unknown"}
 */
export function classifyGroup(code) {
  switch (code) {
    case GROUPS.secp256r1:
    case GROUPS.secp384r1:
    case GROUPS.secp521r1:
    case GROUPS.x25519:
    case GROUPS.x448:
      return "classical";
    case GROUPS.MLKEM512:
    case GROUPS.MLKEM768:
    case GROUPS.MLKEM1024:
      return "pqc_pure";
    case GROUPS.SecP256r1MLKEM512:
    case GROUPS.MLKEM512X25519:
    case GROUPS.SecP256r1MLKEM768:
    case GROUPS.X25519MLKEM768:
    case GROUPS.SecP384r1MLKEM1024:
    case GROUPS.curveSM2MLKEM768:
      return "pqc_hybrid";
    case GROUPS.X25519Kyber768Draft00:
    case GROUPS.SecP256r1Kyber768Draft00:
    case 0xfe30:
    case 0xfe31:
    case 0x2f39:
      return "pqc_hybrid_legacy";
    default:
      // ffdhe2048..ffdhe8192 (256..259) are classical finite-field DHE
      if (code >= 0x0100 && code <= 0x0103) return "classical";
      return "unknown";
  }
}

export function groupName(code) {
  return GROUP_NAMES[code] || EXPERIMENTAL_GROUP_NAMES[code] || `unknown(0x${code.toString(16)})`;
}

// ---- Cipher suites ----
export const CIPHER_NAMES = {
  // TLS 1.3
  0x1301: "TLS_AES_128_GCM_SHA256",
  0x1302: "TLS_AES_256_GCM_SHA384",
  0x1303: "TLS_CHACHA20_POLY1305_SHA256",
  0x1304: "TLS_AES_128_CCM_SHA256",
  0x1305: "TLS_AES_128_CCM_8_SHA256",
  // TLS 1.2 ECDHE (forward secret)
  0xc02b: "ECDHE-ECDSA-AES128-GCM-SHA256",
  0xc02c: "ECDHE-ECDSA-AES256-GCM-SHA384",
  0xc02f: "ECDHE-RSA-AES128-GCM-SHA256",
  0xc030: "ECDHE-RSA-AES256-GCM-SHA384",
  0xcca8: "ECDHE-RSA-CHACHA20-POLY1305",
  0xcca9: "ECDHE-ECDSA-CHACHA20-POLY1305",
  0xc013: "ECDHE-RSA-AES128-CBC-SHA",
  0xc014: "ECDHE-RSA-AES256-CBC-SHA",
  0xc023: "ECDHE-ECDSA-AES128-CBC-SHA256",
  0xc027: "ECDHE-RSA-AES128-CBC-SHA256",
  // TLS 1.2 RSA key transport (NO forward secrecy -> full HNDL exposure)
  0x009c: "TLS_RSA_WITH_AES_128_GCM_SHA256",
  0x009d: "TLS_RSA_WITH_AES_256_GCM_SHA384",
  0x002f: "TLS_RSA_WITH_AES_128_CBC_SHA",
  0x0035: "TLS_RSA_WITH_AES_256_CBC_SHA",
  0x003c: "TLS_RSA_WITH_AES_128_CBC_SHA256",
  0x000a: "TLS_RSA_WITH_3DES_EDE_CBC_SHA",
};

export function cipherName(code) {
  return CIPHER_NAMES[code] || `unknown(0x${code.toString(16).padStart(4, "0")})`;
}

// Cipher suites that use RSA key transport (no PFS). Negotiating one of these in the
// TLS 1.2 probe means the session has no forward secrecy -> maximal HNDL exposure.
const RSA_KEX_CIPHERS = new Set([0x009c, 0x009d, 0x002f, 0x0035, 0x003c, 0x000a]);
export function isRsaKeyTransport(code) {
  return RSA_KEX_CIPHERS.has(code);
}

// ---- TLS versions ----
export const VERSION_NAMES = {
  0x0304: "TLS 1.3",
  0x0303: "TLS 1.2",
  0x0302: "TLS 1.1",
  0x0301: "TLS 1.0",
  0x0300: "SSL 3.0",
};
export function versionName(code) {
  return VERSION_NAMES[code] || `unknown(0x${code.toString(16).padStart(4, "0")})`;
}

// ---- Extension types ----
export const EXT = {
  server_name: 0x0000,
  supported_groups: 0x000a,
  ec_point_formats: 0x000b,
  signature_algorithms: 0x000d,
  alpn: 0x0010,
  extended_master_secret: 0x0017,
  supported_versions: 0x002b,
  psk_key_exchange_modes: 0x002d,
  key_share: 0x0033,
  renegotiation_info: 0xff01,
};

// ---- Handshake message types ----
export const HS = {
  client_hello: 1,
  server_hello: 2,
  new_session_ticket: 4,
  encrypted_extensions: 8,
  certificate: 11,
  server_key_exchange: 12,
  server_hello_done: 14,
};

// ---- Record content types ----
export const RECORD = {
  change_cipher_spec: 20,
  alert: 21,
  handshake: 22,
  application_data: 23,
};

// HelloRetryRequest is a ServerHello whose random is this fixed SHA-256 value (RFC 8446 §4.1.3).
export const HRR_RANDOM = new Uint8Array([
  0xcf, 0x21, 0xad, 0x74, 0xe5, 0x9a, 0x61, 0x11, 0xbe, 0x1d, 0x8c, 0x02, 0x1e, 0x65, 0xb8, 0x91,
  0xc2, 0xa2, 0x11, 0x16, 0x7a, 0xbb, 0x8c, 0x5e, 0x07, 0x9e, 0x09, 0xe2, 0xc8, 0xa8, 0x33, 0x9c,
]);

// TLS 1.2 alert descriptions (subset we care about for status classification).
export const ALERT_DESC = {
  0: "close_notify",
  10: "unexpected_message",
  20: "bad_record_mac",
  40: "handshake_failure",
  42: "bad_certificate",
  44: "certificate_expired",
  46: "certificate_unknown",
  47: "illegal_parameter",
  48: "unknown_ca",
  50: "decode_error",
  51: "decrypt_error",
  70: "protocol_version",
  71: "insufficient_security",
  80: "internal_error",
  86: "inappropriate_fallback",
  90: "user_canceled",
  109: "missing_extension",
  110: "unsupported_extension",
  112: "unrecognized_name",
  120: "no_application_protocol",
};
