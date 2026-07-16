// parse.js — parse TLS records, ServerHello/HelloRetryRequest, alerts, and the TLS 1.2
// plaintext Certificate message. Pure functions over byte buffers (Node- and Worker-safe).

import { ByteReader, equalBytes } from "./bytes.js";
import { HRR_RANDOM, RECORD, HS, EXT, ALERT_DESC } from "./codepoints.js";

/**
 * Extract complete TLS records from an accumulated buffer.
 * @returns {{records: Array<{type:number,version:number,payload:Uint8Array}>, rest: Uint8Array}}
 *          `rest` is the trailing incomplete bytes (feed more and call again).
 */
export function extractRecords(buf) {
  const records = [];
  let off = 0;
  while (buf.length - off >= 5) {
    const type = buf[off];
    const version = (buf[off + 1] << 8) | buf[off + 2];
    const len = (buf[off + 3] << 8) | buf[off + 4];
    if (buf.length - off - 5 < len) break; // incomplete record body
    records.push({ type, version, payload: buf.subarray(off + 5, off + 5 + len) });
    off += 5 + len;
  }
  return { records, rest: buf.subarray(off) };
}

/**
 * Reassemble handshake messages from a list of records. Handles messages that span
 * multiple records and multiple messages per record. Stops feeding once encrypted
 * application_data begins (TLS 1.3 -> we can read no further plaintext).
 * @returns {{messages: Array<{type:number, body:Uint8Array}>, alert: object|null, sawAppData: boolean}}
 */
export function reassembleHandshakes(records) {
  const hsChunks = [];
  let hsLen = 0;
  let alert = null;
  let sawAppData = false;
  for (const rec of records) {
    if (rec.type === RECORD.handshake) {
      hsChunks.push(rec.payload);
      hsLen += rec.payload.length;
    } else if (rec.type === RECORD.alert) {
      if (rec.payload.length >= 2 && !alert) {
        alert = {
          level: rec.payload[0],
          description: rec.payload[1],
          descriptionName: ALERT_DESC[rec.payload[1]] || `alert_${rec.payload[1]}`,
        };
      }
    } else if (rec.type === RECORD.application_data) {
      sawAppData = true; // TLS 1.3 encrypted flight; no more plaintext handshake
    }
    // change_cipher_spec (20) ignored
  }
  // concat handshake bytes
  const hs = new Uint8Array(hsLen);
  {
    let o = 0;
    for (const c of hsChunks) {
      hs.set(c, o);
      o += c.length;
    }
  }
  // parse handshake messages: u8 type + u24 length + body
  const messages = [];
  let off = 0;
  while (hs.length - off >= 4) {
    const type = hs[off];
    const len = (hs[off + 1] << 16) | (hs[off + 2] << 8) | hs[off + 3];
    if (hs.length - off - 4 < len) break; // incomplete message
    messages.push({ type, body: hs.subarray(off + 4, off + 4 + len) });
    off += 4 + len;
  }
  return { messages, alert, sawAppData };
}

/**
 * Parse a ServerHello (or HelloRetryRequest) handshake message body.
 * @returns {{isHRR:boolean, legacyVersion:number, negotiatedVersion:number,
 *            cipher:number, selectedGroup:number|null, hasKeyShareKey:boolean, alpn:string|null}}
 */
export function parseServerHello(body) {
  const r = new ByteReader(body);
  const legacyVersion = r.u16();
  const random = r.take(32);
  const isHRR = equalBytes(random, HRR_RANDOM);
  const sidLen = r.u8();
  r.skip(sidLen);
  const cipher = r.u16();
  r.u8(); // legacy_compression_method
  let negotiatedVersion = legacyVersion;
  let selectedGroup = null;
  let hasKeyShareKey = false;
  let alpn = null;
  if (r.remaining >= 2) {
    const extTotal = r.u16();
    const extEnd = r.off + extTotal;
    while (r.off + 4 <= extEnd) {
      const extType = r.u16();
      const extLen = r.u16();
      const extBody = r.take(extLen);
      if (extType === EXT.supported_versions && extBody.length >= 2) {
        negotiatedVersion = (extBody[0] << 8) | extBody[1];
      } else if (extType === EXT.key_share && extBody.length >= 2) {
        // ServerHello: KeyShareEntry(group u16 + key vec16); HRR: just selected_group u16.
        selectedGroup = (extBody[0] << 8) | extBody[1];
        hasKeyShareKey = extBody.length > 2;
      } else if (extType === EXT.alpn && extBody.length >= 2) {
        try {
          const er = new ByteReader(extBody);
          er.u16(); // list length
          const l = er.u8();
          alpn = new TextDecoder().decode(er.take(l));
        } catch {
          /* ignore malformed ALPN */
        }
      }
    }
  }
  return { isHRR, legacyVersion, negotiatedVersion, cipher, selectedGroup, hasKeyShareKey, alpn };
}

/**
 * Extract the leaf certificate DER from a TLS 1.2 Certificate handshake message.
 * TLS 1.2 format: u24 certificate_list_length, then repeated (u24 cert_length + cert DER).
 * @returns {Uint8Array|null} leaf cert DER, or null if none.
 */
export function extractLeafCertTls12(certMsgBody) {
  const r = new ByteReader(certMsgBody);
  const listLen = r.u24();
  if (listLen < 3) return null;
  const certLen = r.u24();
  if (certLen === 0) return null;
  return r.take(certLen);
}

export const alertName = (d) => ALERT_DESC[d] || `alert_${d}`;
export { HS };
