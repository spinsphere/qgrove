// vantage.js — Durable Object that originates a BATCH of probes from a chosen region.
//
// The depth pass needs probe sockets to egress from different Cloudflare colos. We place a DO
// with a locationHint near each target region; sockets opened inside the DO egress from the
// DO's colo. The DO reports the REAL colo it ran in (via a cdn-cgi/trace fetch — fetch is not
// subject to the raw-socket Cloudflare-IP block), so we record the actual vantage, not the hint.
// SQLite-backed DO => available on the Workers Free plan.

import { scanDomain } from "./scan.js";
import { mapPool } from "./pool.js";

export class Vantage {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this._colo = null;
  }

  async colo() {
    if (this._colo) return this._colo;
    try {
      const t = await fetch("https://cloudflare.com/cdn-cgi/trace", { headers: { "cache-control": "no-cache" } });
      const txt = await t.text();
      const mColo = txt.match(/colo=([A-Z0-9]+)/);
      const mLoc = txt.match(/loc=([A-Z]+)/);
      this._colo = { colo: mColo ? mColo[1] : null, country: mLoc ? mLoc[1] : null };
    } catch (e) {
      this._colo = { colo: null, country: null, coloError: e && e.message };
    }
    return this._colo;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const where = await this.colo();

    // Single-host debug: GET /probe?host=...
    if (url.pathname.endsWith("/probe")) {
      const host = url.searchParams.get("host");
      const mode = url.searchParams.get("mode") === "tls12" ? "tls12" : "tls13";
      const result = host ? await scanDomain(host, { cert: mode === "tls12" }) : null;
      return Response.json({ ...where, result });
    }

    // Batch: POST /scan  { domains:[...], cert:bool, conc:int, timeoutMs:int }
    let body = {};
    try { body = await request.json(); } catch { /* empty */ }
    const domains = Array.isArray(body.domains) ? body.domains : [];
    const cert = !!body.cert;
    const conc = Math.min(body.conc || 6, 6);
    const timeoutMs = body.timeoutMs || 10000;
    const t0 = Date.now();
    const rows = await mapPool(domains, conc, (d) => scanDomain(d, { cert, timeoutMs }));
    for (const r of rows) { r.colo = where.colo; r.colo_country = where.country; }
    return Response.json({ ...where, wall_ms: Date.now() - t0, count: rows.length, rows });
  }
}
