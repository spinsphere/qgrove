// storage.js — R2-backed run coordination + results for the unattended cron scanner.
//
// The provided API token has Workers + R2 permissions but NOT D1 (auth error code 10000), so
// we use R2 alone for BOTH the work cursor and the results (a valid free-tier alternative to
// the D1-as-queue design; KV is unusable here — its 1,000 writes/day cap is below the ~1,440
// cursor updates/day a per-minute cron makes).
//
// Layout in the bucket:
//   runs.json                         -> ["<run_id>", ...] active runs, in priority order
//   <run_id>/state.json               -> {pass, total, batch, cert, regions, cursor, region_cursors, counters, done}
//   <run_id>/domains/<chunk>.txt      -> up to CHUNK domains (newline). batch never straddles a chunk.
//   <run_id>/results/<key>.jsonl      -> one object per completed batch (raw rows)
//
// CHUNK is a multiple of every batch size (50 and 25) so a batch never spans two chunk objects.

export const CHUNK = 1000;

export async function getJSON(env, key) {
  const o = await env.BUCKET.get(key);
  return o ? JSON.parse(await o.text()) : null;
}
export async function putJSON(env, key, obj) {
  await env.BUCKET.put(key, JSON.stringify(obj));
}

/** Seed a run: write chunked domain objects + initial state. domains: string[]. */
export async function seedRun(env, run_id, domains, { pass = "breadth", batch = 50, cert = false, regions = [] } = {}) {
  const total = domains.length;
  for (let i = 0; i < total; i += CHUNK) {
    await env.BUCKET.put(`${run_id}/domains/${i / CHUNK}.txt`, domains.slice(i, i + CHUNK).join("\n"));
  }
  const state = {
    pass, total, batch, cert,
    regions: pass === "depth" ? regions : [],
    cursor: 0,                       // breadth cursor
    region_cursors: {},              // depth: { region: cursor }
    counters: { done: 0, byStatus: {}, byKexCat: {}, byTlsVersion: {} },
    done: false,
    created_at_epoch_ignored: true,  // (Date.now() unavailable at build; stamped by driver)
  };
  if (pass === "depth") for (const r of regions) state.region_cursors[r] = 0;
  await putJSON(env, `${run_id}/state.json`, state);
  // register as active
  const runs = (await getJSON(env, "runs.json")) || [];
  if (!runs.includes(run_id)) { runs.push(run_id); await putJSON(env, "runs.json", runs); }
  return state;
}

/** Read the `batch` domains starting at absolute offset `cursor` (aligned within one chunk). */
export async function readBatch(env, run_id, cursor, batch) {
  const chunkIdx = Math.floor(cursor / CHUNK);
  const o = await env.BUCKET.get(`${run_id}/domains/${chunkIdx}.txt`);
  if (!o) return [];
  const lines = (await o.text()).split("\n");
  const within = cursor % CHUNK;
  return lines.slice(within, within + batch).filter(Boolean);
}

export async function putResults(env, run_id, key, rows) {
  const body = rows.map((r) => JSON.stringify(r)).join("\n");
  await env.BUCKET.put(`${run_id}/results/${key}.jsonl`, body);
}

/** Fold a completed batch's rows into the live counters (coarse; full breakdowns computed
 *  offline from raw results joined to domains.csv). */
export function foldCounters(counters, rows) {
  for (const r of rows) {
    counters.done++;
    counters.byStatus[r.status] = (counters.byStatus[r.status] || 0) + 1;
    if (r.key_exchange_category) counters.byKexCat[r.key_exchange_category] = (counters.byKexCat[r.key_exchange_category] || 0) + 1;
    if (r.tls_version) counters.byTlsVersion[r.tls_version] = (counters.byTlsVersion[r.tls_version] || 0) + 1;
  }
}
