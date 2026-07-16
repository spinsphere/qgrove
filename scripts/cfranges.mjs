// cfranges.mjs — check whether an IP falls inside Cloudflare's PUBLISHED ranges.
//
// Used to establish out-of-band ground truth for the Worker's ambiguous `cf_blocked` status
// (which conflates Cloudflare IPs with non-resolving domains — see NOTES.md §0). The IP comes
// free from the local probe's socket.remoteAddress, so no separate DNS lookups are needed
// (bulk DNS at concurrency saturated the local resolver — see NOTES.md §7).
//
// Source of truth: https://www.cloudflare.com/ips-v4 and /ips-v6, cached under targets/raw/.

import net from "node:net";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

let V4 = [];  // [{net: BigInt, mask: BigInt}]
let V6 = [];

function v4ToBig(ip) {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((x) => Number.isNaN(x))) return null;
  return (BigInt(p[0]) << 24n) | (BigInt(p[1]) << 16n) | (BigInt(p[2]) << 8n) | BigInt(p[3]);
}

function v6ToBig(ip) {
  // Expand "::" and any IPv4-mapped tail.
  let s = ip.split("%")[0];
  if (s.includes(".")) {
    const i = s.lastIndexOf(":");
    const v4 = v4ToBig(s.slice(i + 1));
    if (v4 === null) return null;
    s = s.slice(0, i + 1) + ((v4 >> 16n) & 0xffffn).toString(16) + ":" + (v4 & 0xffffn).toString(16);
  }
  const dbl = s.split("::");
  if (dbl.length > 2) return null;
  const head = dbl[0] ? dbl[0].split(":") : [];
  const tail = dbl.length === 2 && dbl[1] ? dbl[1].split(":") : [];
  const fill = 8 - head.length - tail.length;
  if (dbl.length === 1 && head.length !== 8) return null;
  const parts = dbl.length === 2 ? [...head, ...Array(fill).fill("0"), ...tail] : head;
  if (parts.length !== 8) return null;
  let out = 0n;
  for (const p of parts) {
    const v = parseInt(p || "0", 16);
    if (Number.isNaN(v)) return null;
    out = (out << 16n) | BigInt(v);
  }
  return out;
}

function parseCidr(cidr, bits, toBig) {
  const [ip, lenStr] = cidr.split("/");
  const n = toBig(ip);
  if (n === null) return null;
  const len = parseInt(lenStr, 10);
  const mask = len === 0 ? 0n : (~0n << BigInt(bits - len)) & ((1n << BigInt(bits)) - 1n);
  return { net: n & mask, mask };
}

/**
 * Load Cloudflare's published ranges from the CACHED, dated files in targets/raw/
 * (fetched by `make-cf-ranges`; see targets/raw/cloudflare-ips.fetched for the timestamp).
 * Reading from disk rather than fetching at runtime makes the classification reproducible,
 * citable in the paper, and independent of network/bot-protection flakiness.
 */
export async function cfRangesLoad() {
  const here = dirname(fileURLToPath(import.meta.url));
  const raw = (f) => readFileSync(join(here, "..", "targets", "raw", f), "utf8");
  let t4, t6;
  try {
    t4 = raw("cloudflare-ips-v4.txt");
    t6 = raw("cloudflare-ips-v6.txt");
  } catch (e) {
    throw new Error(
      "Cloudflare IP ranges not cached. Run:\n" +
      "  curl -sS -A 'Mozilla/5.0 qgrove-research' https://www.cloudflare.com/ips-v4/ -o targets/raw/cloudflare-ips-v4.txt\n" +
      "  curl -sS -A 'Mozilla/5.0 qgrove-research' https://www.cloudflare.com/ips-v6/ -o targets/raw/cloudflare-ips-v6.txt",
    );
  }
  V4 = t4.split(/\s+/).filter((x) => x.includes("/")).map((c) => parseCidr(c, 32, v4ToBig)).filter(Boolean);
  V6 = t6.split(/\s+/).filter((x) => x.includes("/")).map((c) => parseCidr(c, 128, v6ToBig)).filter(Boolean);
  if (!V4.length) throw new Error("no Cloudflare v4 ranges parsed from cache");
  return { v4: V4.length, v6: V6.length };
}

/** @returns {"cf"|"non-cf"|"unknown"} whether `ip` is inside a published Cloudflare range. */
export function classifyIp(ip) {
  if (!ip) return "unknown";
  if (net.isIPv4(ip)) {
    const n = v4ToBig(ip);
    if (n === null) return "unknown";
    return V4.some((r) => (n & r.mask) === r.net) ? "cf" : "non-cf";
  }
  if (net.isIPv6(ip)) {
    const n = v6ToBig(ip);
    if (n === null) return "unknown";
    return V6.some((r) => (n & r.mask) === r.net) ? "cf" : "non-cf";
  }
  return "unknown";
}
