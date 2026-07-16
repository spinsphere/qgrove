# qgrove — Free-tier accounting

**Hard constraint: everything runs on the Cloudflare *free* plan. No billing was enabled and
no charges were incurred.** This document records the limits found (verified against primary
Cloudflare docs, July 2026), how the design fits them, and what was consumed.

## Limits found (verified against developers.cloudflare.com)

| Resource | Free-plan limit | Source |
|---|---|---|
| Workers requests/day | **100,000** | workers/platform/limits |
| Worker CPU time / invocation | **10 ms** (I/O wait does **not** count) | workers/platform/limits |
| Worker wall-clock (fetch) | no limit while client connected | workers/platform/limits |
| **External subrequests / invocation** | **50** (was 1000 before 2026-02-11) | changelog 2026-02-11 |
| Subrequests to CF services (D1/R2/KV) / invocation | 1,000 | workers/platform/limits |
| Simultaneous open connections / invocation | **6** (7th queues) | workers/platform/limits |
| `connect()` TCP sockets | free; port 25 blocked; **Cloudflare IP ranges blocked** | runtime-apis/tcp-sockets |
| Cron triggers | 5 / account, min interval 1 min, UTC | workers/configuration/cron-triggers |
| Durable Objects | free **only for SQLite-backed** classes | durable-objects/pricing |
| DO `locationHint` | best-effort; regions wnam/enam/sam/weur/eeur/apac/apac-ne/apac-se/oc/afr/me | durable-objects/reference/data-location |
| D1 | 5 GB; **5M row-reads/day; 100k row-writes/day**; 50 queries/invocation (free) | d1/platform/limits |
| R2 | 10 GB; 1M Class-A + 10M Class-B ops/month; **egress free** | r2/pricing |
| KV | 100k reads/day; **1,000 writes/day**; 1 GB | kv/platform/limits |

Daily counters reset at 00:00 UTC. Exceeding a daily limit is a hard error (not a throttle):
1027 for the daily request cap, 1102 for CPU overrun.

## Empirical measurements on deployed infrastructure

- **CPU per domain:** build ClientHello **18.4 µs** + parse ServerHello **1.1 µs** ≈ **19.5 µs**
  (tight Node microbench, same V8 as workerd). ⇒ ~500 domains would fit the 10 ms CPU budget.
  **CPU is not the constraint.**
- **The binding constraint is the 50-external-subrequest cap.** Confirmed live: a batch of 52
  probes returns 50 `ok` + 2 `error` ("Too many subrequests by single Worker invocation"). So
  **50 domains/invocation** (TLS 1.3 only), **25** when the TLS 1.2 cert probe is also run.
- **6 concurrent sockets/invocation** confirmed as the in-flight cap; a 50-domain batch
  completes in ~1.3 s wall-clock at concurrency 6.
- **Cloudflare-IP socket block** confirmed (see methodology §8).
- **DO `locationHint`** yields ~8 distinct real colos (see methodology §6). Durable Objects are
  **available on free** because we use the SQLite storage backend.

## Design decisions forced by the limits

- **Results are NOT written per-domain to D1** (the 100k row-writes/day cap would be consumed by
  a single breadth pass, before counting queue writes). Results are collected client-side as
  JSONL by the orchestration driver, and (in the reproducible unattended mode) archived to **R2**
  (generous op limits, free egress). **D1 is used only for run coordination** (a cursor + run
  metadata), which is a handful of writes per cron fire.
- **No Cloudflare Queues** (paid). Fan-out is done by the client driver over HTTP (each call = 1
  invocation with its own 50-subrequest budget) and, for unattended operation, by a Cron trigger
  advancing a D1 cursor.
- **Batch sizing** pinned to the 50/25 subrequest ceiling.

## Consumption for this study

Orchestration was HTTP-driven from the operator's machine (each batch = 1 inbound Worker
invocation). Approximate budget use:

| Pass | domain-probes | inbound invocations | of 100k/day |
|---|---|---|---|
| Breadth (116,589 domains, TLS 1.3 + ~13% cert sample) | ~132k | ~2,640 batches | ~2.6% |
| Depth (4,000 subsample × 8 vantages, TLS 1.3) | ~32k | ~640 batches | ~0.6% |
| PoC / validation / spikes | ~a few thousand | a few hundred | <0.5% |

_(Exact consumed figures are filled in from the run logs in `summary.md` §completeness.)_

Every number sits far inside the free daily/per-invocation ceilings. Durable Object usage
(depth) is well under the free 100k requests/day and 13,000 GB-s/day. R2 storage for JSONL
archives is a few tens of MB against the 10 GB free allowance.

## Where we came close / notes

- The **50-external-subrequest cap** is the one limit we sit *against* by design (every batch
  runs at exactly 50 or 25). This is intentional headroom management, not overrun.
- Transient **edge 503/429** under concurrent bursts is the only friction observed; handled by
  the driver's capped-backoff retries + startup ramp, not by any paid feature.
- **Nothing incurred a charge.** R2 and D1 were created on the free plan without a payment
  method; the account remained on the free plan throughout.
