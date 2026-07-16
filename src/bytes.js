// bytes.js — tiny big-endian byte writer/reader for building & parsing TLS structures.
// No dependencies; Worker- and Node-safe.

export class ByteWriter {
  constructor() {
    this.chunks = [];
    this.len = 0;
  }
  u8(v) {
    this.chunks.push(new Uint8Array([v & 0xff]));
    this.len += 1;
    return this;
  }
  u16(v) {
    this.chunks.push(new Uint8Array([(v >> 8) & 0xff, v & 0xff]));
    this.len += 2;
    return this;
  }
  u24(v) {
    this.chunks.push(new Uint8Array([(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]));
    this.len += 3;
    return this;
  }
  bytes(u8) {
    const a = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8);
    this.chunks.push(a);
    this.len += a.length;
    return this;
  }
  /** Append `inner` prefixed by an 8-bit length. */
  vec8(inner) {
    return this.u8(inner.length).bytes(inner);
  }
  /** Append `inner` prefixed by a 16-bit length. */
  vec16(inner) {
    return this.u16(inner.length).bytes(inner);
  }
  /** Append `inner` prefixed by a 24-bit length. */
  vec24(inner) {
    return this.u24(inner.length).bytes(inner);
  }
  build() {
    const out = new Uint8Array(this.len);
    let off = 0;
    for (const c of this.chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  }
}

/** Sequential big-endian reader over a Uint8Array. Throws on overrun. */
export class ByteReader {
  constructor(u8) {
    this.b = u8;
    this.off = 0;
  }
  get remaining() {
    return this.b.length - this.off;
  }
  need(n) {
    if (this.off + n > this.b.length) throw new RangeError(`byte overrun: need ${n}, have ${this.remaining}`);
  }
  u8() {
    this.need(1);
    return this.b[this.off++];
  }
  u16() {
    this.need(2);
    const v = (this.b[this.off] << 8) | this.b[this.off + 1];
    this.off += 2;
    return v;
  }
  u24() {
    this.need(3);
    const v = (this.b[this.off] << 16) | (this.b[this.off + 1] << 8) | this.b[this.off + 2];
    this.off += 3;
    return v;
  }
  take(n) {
    this.need(n);
    const s = this.b.subarray(this.off, this.off + n);
    this.off += n;
    return s;
  }
  skip(n) {
    this.need(n);
    this.off += n;
  }
}

export function concatBytes(arrays) {
  let len = 0;
  for (const a of arrays) len += a.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

export function bytesToHex(u8) {
  let s = "";
  for (let i = 0; i < u8.length; i++) s += u8[i].toString(16).padStart(2, "0");
  return s;
}

export function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const encoder = new TextEncoder();
export function utf8(s) {
  return encoder.encode(s);
}
