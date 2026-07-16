// clienthello.js — build a maximally-permissive TLS ClientHello record (pure, testable).
//
// Two modes:
//   "tls13": offers TLS 1.3+1.2, PQC-hybrid groups first, and pre-sends BOTH an
//            X25519MLKEM768 and an X25519 key_share (exactly like a modern Chrome/Firefox),
//            so a PQC-capable server selects the hybrid in one round-trip (no HRR needed).
//   "tls12": no supported_versions and no key_share, so the server negotiates at most
//            TLS 1.2 and sends a PLAINTEXT Certificate message we can parse.
//
// All codepoints verified against IANA (see codepoints.js).

import { ByteWriter, utf8 } from "./bytes.js";
import { GROUPS, EXT } from "./codepoints.js";
import { X25519MLKEM768_KEYSHARE_HEX, X25519_PUB_HEX, hexToBytes } from "./keyshares.js";

const HYBRID_KEYSHARE = hexToBytes(X25519MLKEM768_KEYSHARE_HEX); // 1216 bytes
const X25519_PUB = hexToBytes(X25519_PUB_HEX); // 32 bytes

// supported_groups: PQC hybrids FIRST (so servers reveal PQC preference), then classical.
const SUPPORTED_GROUPS = [
  GROUPS.X25519MLKEM768, // 4588 (primary)
  GROUPS.SecP256r1MLKEM768, // 4587
  GROUPS.SecP384r1MLKEM1024, // 4589
  GROUPS.x25519, // 29
  GROUPS.secp256r1, // 23
  GROUPS.secp384r1, // 24
  GROUPS.secp521r1, // 25
  GROUPS.x448, // 30
];

// signature_algorithms: broad, incl. provisional ML-DSA codepoints so a PQC cert (if any)
// would be offered. Detection of PQC certs comes from parsing the cert OID, not from here.
const SIG_ALGS = [
  0x0403, 0x0503, 0x0603, // ecdsa_secp{256,384,521}
  0x0804, 0x0805, 0x0806, // rsa_pss_rsae_{256,384,512}
  0x0401, 0x0501, 0x0601, // rsa_pkcs1_{256,384,512}
  0x0807, 0x0808, // ed25519, ed448
  0x0809, 0x080a, 0x080b, // rsa_pss_pss_{256,384,512}
  0x0904, 0x0905, 0x0906, // ml-dsa-44/65/87 (provisional draft codepoints)
];

// TLS 1.3 cipher suites.
const TLS13_CIPHERS = [0x1301, 0x1302, 0x1303];
// TLS 1.2 cipher suites: ECDHE (PFS) then RSA key transport (no PFS) — so we can detect
// whether the server will fall back to a non-forward-secret suite.
const TLS12_CIPHERS = [
  0xc02b, 0xc02f, 0xc02c, 0xc030, 0xcca9, 0xcca8, // ECDHE-{ECDSA,RSA}-{GCM,ChaCha}
  0xc013, 0xc014, 0xc023, 0xc027, // ECDHE CBC
  0x009c, 0x009d, // RSA-GCM (no PFS)
  0x002f, 0x0035, 0x003c, // RSA-CBC (no PFS)
];

function extServerName(hostname) {
  // server_name: only host_name (type 0) entries.
  const name = utf8(hostname);
  const list = new ByteWriter().u8(0).vec16(name).build(); // name_type=host_name + <hostname>
  const body = new ByteWriter().vec16(list).build();
  return extension(EXT.server_name, body);
}

function extSupportedGroups() {
  const w = new ByteWriter();
  for (const g of SUPPORTED_GROUPS) w.u16(g);
  const body = new ByteWriter().vec16(w.build()).build();
  return extension(EXT.supported_groups, body);
}

function extEcPointFormats() {
  const body = new ByteWriter().vec8(new Uint8Array([0x00])).build(); // uncompressed
  return extension(EXT.ec_point_formats, body);
}

function extSigAlgs() {
  const w = new ByteWriter();
  for (const s of SIG_ALGS) w.u16(s);
  const body = new ByteWriter().vec16(w.build()).build();
  return extension(EXT.signature_algorithms, body);
}

function extSupportedVersions() {
  // ClientHello form: 1-byte list length, then versions. TLS 1.3 then TLS 1.2.
  const list = new ByteWriter().u16(0x0304).u16(0x0303).build();
  const body = new ByteWriter().vec8(list).build();
  return extension(EXT.supported_versions, body);
}

function extKeyShareTls13() {
  // Two KeyShareEntry: X25519MLKEM768 (hybrid) then X25519.
  const entries = new ByteWriter();
  entries.u16(GROUPS.X25519MLKEM768).vec16(HYBRID_KEYSHARE);
  entries.u16(GROUPS.x25519).vec16(X25519_PUB);
  const body = new ByteWriter().vec16(entries.build()).build();
  return extension(EXT.key_share, body);
}

function extAlpn() {
  const protos = new ByteWriter().vec8(utf8("h2")).vec8(utf8("http/1.1")).build();
  const body = new ByteWriter().vec16(protos).build();
  return extension(EXT.alpn, body);
}

function extRenegotiationInfo() {
  return extension(EXT.renegotiation_info, new Uint8Array([0x00])); // empty
}

function extExtendedMasterSecret() {
  return extension(EXT.extended_master_secret, new Uint8Array([]));
}

function extension(type, body) {
  return new ByteWriter().u16(type).vec16(body).build();
}

/**
 * Build a full TLS plaintext record (content_type=handshake) wrapping a ClientHello.
 * @param {string} hostname  SNI value
 * @param {"tls13"|"tls12"} mode
 * @returns {Uint8Array} bytes ready to write to the socket
 */
export function buildClientHello(hostname, mode = "tls13") {
  const random = new Uint8Array(32);
  crypto.getRandomValues(random);
  const sessionId = new Uint8Array(32); // non-empty 32B session id (middlebox compat)
  crypto.getRandomValues(sessionId);

  const ciphers = mode === "tls12" ? TLS12_CIPHERS : [...TLS13_CIPHERS, ...TLS12_CIPHERS];

  // Extensions
  const exts = [
    extServerName(hostname),
    extEcPointFormats(),
    extSupportedGroups(),
    extSigAlgs(),
    extAlpn(),
    extRenegotiationInfo(),
    extExtendedMasterSecret(),
  ];
  if (mode !== "tls12") {
    exts.push(extSupportedVersions());
    exts.push(extKeyShareTls13());
  }
  const extBlob = new ByteWriter();
  for (const e of exts) extBlob.bytes(e);

  // ClientHello body
  const chBody = new ByteWriter();
  chBody.u16(0x0303); // legacy_version = TLS 1.2
  chBody.bytes(random);
  chBody.vec8(sessionId); // legacy_session_id
  const cipherBytes = new ByteWriter();
  for (const c of ciphers) cipherBytes.u16(c);
  chBody.vec16(cipherBytes.build()); // cipher_suites
  chBody.vec8(new Uint8Array([0x00])); // legacy_compression_methods = [null]
  chBody.vec16(extBlob.build()); // extensions

  // Handshake header: type=client_hello(1) + u24 length
  const hs = new ByteWriter().u8(1).vec24(chBody.build()).build();

  // Record header: type=handshake(22), version=0x0301 (max compat), u16 length
  const record = new ByteWriter().u8(22).u16(0x0301).vec16(hs).build();
  return record;
}
