// x509.js — deliberately narrow DER/X.509 parser. Extracts ONLY the fields the paper needs:
//   signature algorithm, public-key algorithm + key size, validity window, issuer CN.
// No chain validation, no extension parsing. Node- and Worker-safe (no deps).

import { ByteReader } from "./bytes.js";

// ---- minimal DER TLV reader ----
function readTLV(r) {
  const tag = r.u8();
  let len = r.u8();
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4) throw new Error(`bad DER length (${n} bytes)`);
    len = 0;
    for (let i = 0; i < n; i++) len = (len << 8) | r.u8();
  }
  return { tag, value: r.take(len) };
}

function seq(value) {
  return new ByteReader(value);
}

// Decode an OID's DER content bytes to dotted-decimal string.
function oidToString(bytes) {
  if (bytes.length === 0) return "";
  const parts = [];
  const first = bytes[0];
  parts.push(Math.floor(first / 40));
  parts.push(first % 40);
  let val = 0;
  for (let i = 1; i < bytes.length; i++) {
    val = (val << 7) | (bytes[i] & 0x7f);
    if (!(bytes[i] & 0x80)) {
      parts.push(val);
      val = 0;
    }
  }
  return parts.join(".");
}

const SIG_ALG_OIDS = {
  "1.2.840.113549.1.1.5": "sha1WithRSAEncryption",
  "1.2.840.113549.1.1.11": "sha256WithRSAEncryption",
  "1.2.840.113549.1.1.12": "sha384WithRSAEncryption",
  "1.2.840.113549.1.1.13": "sha512WithRSAEncryption",
  "1.2.840.113549.1.1.10": "rsassaPss",
  "1.2.840.10045.4.3.2": "ecdsa-with-SHA256",
  "1.2.840.10045.4.3.3": "ecdsa-with-SHA384",
  "1.2.840.10045.4.3.4": "ecdsa-with-SHA512",
  "1.3.101.112": "Ed25519",
  "1.3.101.113": "Ed448",
  // ML-DSA (FIPS 204) — expected count is zero, but proving zero is a finding.
  "2.16.840.1.101.3.4.3.17": "ML-DSA-44",
  "2.16.840.1.101.3.4.3.18": "ML-DSA-65",
  "2.16.840.1.101.3.4.3.19": "ML-DSA-87",
};

const PUBKEY_ALG_OIDS = {
  "1.2.840.113549.1.1.1": "rsaEncryption",
  "1.2.840.10045.2.1": "ecPublicKey",
  "1.3.101.112": "Ed25519",
  "1.3.101.113": "Ed448",
  "2.16.840.1.101.3.4.3.17": "ML-DSA-44",
  "2.16.840.1.101.3.4.3.18": "ML-DSA-65",
  "2.16.840.1.101.3.4.3.19": "ML-DSA-87",
};

const CURVE_OIDS = {
  "1.2.840.10045.3.1.7": { name: "P-256", bits: 256 },
  "1.3.132.0.34": { name: "P-384", bits: 384 },
  "1.3.132.0.35": { name: "P-521", bits: 521 },
};

const OID_CN = "2.5.4.3";

function algName(map, oid) {
  return map[oid] || `oid(${oid})`;
}

// Parse a Name (RDNSequence), return the first CN found.
function firstCN(nameValue) {
  const rdns = seq(nameValue);
  while (rdns.remaining > 0) {
    const set = readTLV(rdns); // SET
    if (set.tag !== 0x31) continue;
    const setR = seq(set.value);
    while (setR.remaining > 0) {
      const atv = readTLV(setR); // SEQUENCE { OID, value }
      if (atv.tag !== 0x30) continue;
      const atvR = seq(atv.value);
      const oidTlv = readTLV(atvR);
      const oid = oidToString(oidTlv.value);
      const valTlv = readTLV(atvR);
      if (oid === OID_CN) {
        try {
          return new TextDecoder().decode(valTlv.value);
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function parseTime(tlv) {
  // UTCTime (0x17): YYMMDDHHMMSSZ ; GeneralizedTime (0x18): YYYYMMDDHHMMSSZ
  const s = new TextDecoder().decode(tlv.value);
  let y, rest;
  if (tlv.tag === 0x17) {
    const yy = parseInt(s.slice(0, 2), 10);
    y = yy >= 50 ? 1900 + yy : 2000 + yy;
    rest = s.slice(2);
  } else {
    y = parseInt(s.slice(0, 4), 10);
    rest = s.slice(4);
  }
  const mo = rest.slice(0, 2), d = rest.slice(2, 4), h = rest.slice(4, 6), mi = rest.slice(6, 8),
    se = rest.slice(8, 10);
  return `${y}-${mo}-${d}T${h}:${mi}:${se}Z`;
}

/**
 * @param {Uint8Array} der  leaf certificate DER
 * @returns {{cert_signature_algorithm, cert_public_key_algorithm, cert_key_size,
 *            cert_not_before, cert_not_after, cert_issuer_cn}}
 */
export function parseCertificate(der) {
  const cert = seq(der);
  const certSeq = readTLV(cert); // Certificate SEQUENCE
  const c = seq(certSeq.value);
  const tbs = readTLV(c); // TBSCertificate SEQUENCE
  const sigAlgTop = readTLV(c); // signatureAlgorithm (outer)
  const sigOid = oidToString(readTLV(seq(sigAlgTop.value)).value);

  const t = seq(tbs.value);
  let first = readTLV(t);
  if (first.tag === 0xa0) {
    // [0] version present -> skip, read serialNumber next
    first = readTLV(t); // serialNumber
  }
  // (first now = serialNumber INTEGER)
  const innerSigAlg = readTLV(t); // signature AlgorithmIdentifier (== sigAlgTop)
  const issuer = readTLV(t); // issuer Name
  const validity = readTLV(t); // validity SEQUENCE
  readTLV(t); // subject Name (skip)
  const spki = readTLV(t); // subjectPublicKeyInfo SEQUENCE

  // validity
  const vr = seq(validity.value);
  const notBefore = parseTime(readTLV(vr));
  const notAfter = parseTime(readTLV(vr));

  // issuer CN
  const issuerCN = firstCN(issuer.value);

  // SPKI: SEQUENCE { AlgorithmIdentifier, subjectPublicKey BIT STRING }
  const sr = seq(spki.value);
  const algId = readTLV(sr); // AlgorithmIdentifier SEQUENCE
  const algR = seq(algId.value);
  const pkOid = oidToString(readTLV(algR).value);
  let curveInfo = null;
  if (algR.remaining > 0) {
    const paramTlv = readTLV(algR);
    if (paramTlv.tag === 0x06) curveInfo = CURVE_OIDS[oidToString(paramTlv.value)] || null;
  }
  const subjectPublicKey = readTLV(sr); // BIT STRING

  let keySize = null;
  const pkAlgName = algName(PUBKEY_ALG_OIDS, pkOid);
  if (pkOid === "1.2.840.113549.1.1.1") {
    // RSA: BIT STRING value = unused(1 byte) + DER SEQUENCE { modulus INTEGER, exponent }
    const bitStr = subjectPublicKey.value;
    const inner = seq(bitStr.subarray(1)); // skip unused-bits byte
    const rsaSeq = readTLV(inner);
    const rsaR = seq(rsaSeq.value);
    const modulus = readTLV(rsaR); // INTEGER
    let m = modulus.value;
    // strip leading 0x00 sign byte
    let start = 0;
    while (start < m.length && m[start] === 0x00) start++;
    keySize = (m.length - start) * 8;
  } else if (pkOid === "1.2.840.10045.2.1") {
    keySize = curveInfo ? curveInfo.bits : (subjectPublicKey.value.length - 1) * 4; // point ~= 2*fieldsize+1
  } else if (pkOid === "1.3.101.112") {
    keySize = 256; // Ed25519
  } else if (pkOid === "1.3.101.113") {
    keySize = 456; // Ed448
  }

  return {
    cert_signature_algorithm: algName(SIG_ALG_OIDS, sigOid),
    cert_signature_algorithm_oid: sigOid,
    cert_public_key_algorithm: pkAlgName + (curveInfo ? `(${curveInfo.name})` : ""),
    cert_key_size: keySize,
    cert_not_before: notBefore,
    cert_not_after: notAfter,
    cert_issuer_cn: issuerCN,
  };
}
