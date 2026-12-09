# qgrove

**A distributed TLS post-quantum-cryptography (PQC) posture scanner on Cloudflare Workers.**

`qgrove` measures, for each domain and from multiple geographic vantages, which TLS
key-exchange group a server actually selects — the metric that decides whether a session is
exposed to "harvest now, decrypt later" (HNDL). It is a Workers-based companion to the Rust CLI
scanner [`nzism-pqc-audit`](https://github.com/spinsphere/nzism-pqc-audit): same question, but
at greater scale and, crucially, from **multiple Cloudflare edge colos** so geographic variance
in negotiated crypto becomes measurable.

Everything runs inside the **Cloudflare free tier**. No billing is enabled.

## How it works

- Workers `fetch()` cannot expose the TLS parameters of its own connection, so qgrove opens a
  **raw TCP socket** (`cloudflare:sockets`), writes its **own TLS ClientHello**, and parses the
  **plaintext TLS 1.3 ServerHello** for the selected `key_share` group. No handshake is
  completed and nothing is decrypted.
- It sends a **real X25519MLKEM768 key_share** (built from fixed, precomputed public key
  material — see `scripts/gen-keys.mjs`), so PQC-capable servers select the hybrid in one
  round-trip exactly as a modern browser does. This avoids under-counting PQC. See
  `methodology.md` §5.
- A second **TLS 1.2 probe** retrieves the plaintext leaf certificate (signature algorithm, key
  size, validity window, issuer) and detects RSA-key-transport (no-forward-secrecy) fallback.
- **Multi-vantage:** the depth pass dispatches probes to **Durable Objects** created with a
  `locationHint`, so the probe socket egresses from that region's colo (~8 distinct colos
  achieved). The real colo is recorded per probe.

## The one big limitation

**Workers block raw sockets to Cloudflare IP ranges**, so qgrove cannot probe Cloudflare-fronted
domains from the edge (they return `status=cf_blocked`). This is disclosed and quantified rather
than hidden — see `methodology.md` §8. `fetch()` reaches them but can't reveal TLS parameters.

## Layout

```
src/
  worker.js       endpoints (/scan, /scan-at, /vantage, /seed, /status, /export) + cron handler
  probe.js        socket I/O: connect, send ClientHello, read+parse ServerHello (never throws)
  clienthello.js  builds the ClientHello (TLS 1.3 and TLS 1.2 variants)
  parse.js        TLS record/ServerHello/HRR/alert + TLS 1.2 Certificate parsing
  x509.js         narrow DER/X.509 parser (sig alg, pubkey, key size, validity, issuer CN)
  codepoints.js   IANA-verified group/cipher/version/extension codepoints
  scan.js         merges TLS1.3 + TLS1.2 probes into one stable-schema row
  vantage.js      Durable Object: batch-scan from a region's colo
  storage.js      R2-backed cursor + results for the unattended cron scanner
  keyshares.js    AUTO-GENERATED fixed public key material
scripts/
  gen-keys.mjs        precompute the fixed X25519 + ML-KEM-768 public key material
  build_domains.py    assemble tagged domains.csv (Tranco + strata + dotgov + NZ)
  run_scan.py         HTTP orchestration driver (breadth/depth, resumable, paced; July run)
  run_pass.py         single-session driver for one pass (breadth/depth/cert); used for the December run
  compare.py          domain-by-domain comparison of two runs -> metrics.json
  make_charts.py      July-vs-December charts (SVG + PNG) from metrics.json (needs matplotlib)
  aggregate.py        results.jsonl + domain tags -> results.csv + summary.md
  verify_cf_block.py  cross-check the Cloudflare-fronted blind spot
domains.csv        116,589 tagged domains (4,000-domain depth subsample)
methodology.md     replication-grade method
freetier.md        free-tier limits found + consumed (nothing billed)
summary.md         the aggregate findings (generated)
```

## Running

The Worker's endpoints have no authentication, so between runs its public `workers.dev` URL is **off**
(`"workers_dev": false` and `"preview_urls": false` in `wrangler.jsonc`) and the cron trigger is empty. To run a
scan, set both URL flags to `true` and `npx wrangler deploy`; afterwards set them back to `false` and redeploy.

**Re-run against the same list (December 2026 method).** One driver per pass, resumable, writing local JSONL:
```
python3 scripts/run_pass.py breadth --run-id breadth-<yyyy-mm> --out data/<run>/breadth.jsonl
python3 scripts/run_pass.py depth   --run-id depth-<yyyy-mm>   --out data/<run>/depth.jsonl
python3 scripts/run_pass.py cert    --run-id cert-<yyyy-mm>    --out data/<run>/cert.jsonl
python3 scripts/compare.py results/2026-07-16/results.jsonl.zip results/<date>/results.jsonl.zip results/<date>/metrics.json
python3 scripts/make_charts.py results/<date>/metrics.json results/<date>/charts
```
See `NOTES.md` §8 for what differed from July.

The original July run used one of two orchestration modes, both free:

**1. HTTP-driven (fast, operator-driven).** Each batch is one Worker invocation.
```
npm install && npm run gen-keys && npx wrangler deploy
python3 scripts/build_domains.py
python3 scripts/run_scan.py --mode breadth --domains domains.csv --out data/breadth.jsonl --run-id b1 --pace 2
python3 scripts/run_scan.py --mode depth   --domains domains.csv --out data/depth.jsonl   --run-id d1 --pace 2 \
    --regions wnam,enam,weur,eeur,apac,apac-ne,oc,afr
python3 scripts/aggregate.py --domains domains.csv --results 'data/*.jsonl' --out-dir results/qgrove-<date>
```
Note: the `*.workers.dev` endpoint rate-limits sustained concurrency; drive sequentially with
`--pace` (concurrency 1). See `freetier.md`.

**2. Unattended cron (robust, hands-off).** The Worker self-scans from an R2 cursor on a
per-minute cron trigger (set `"crons": ["* * * * *"]` in `wrangler.jsonc`, redeploy, and empty it
again afterwards) — requests originate from Cloudflare's scheduler, so the inbound
rate-limiter never applies.
```
# seed a run (POST the domain list to /seed), then the cron drains it at 50 domains/min:
#   POST /seed  {run_id, pass:"breadth"|"depth", cert, regions, domains:[...]}
#   GET  /status?run_id=...     -> progress + live counters
#   GET  /export?run_id=...&cursor=...  -> paginated raw JSONL results from R2
```

Requires `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in a git-ignored `.env` at the repo
root (copy `.env.example`). If your local `getaddrinfo`/systemd-resolved is flaky, deploy with
`NODE_OPTIONS="--require $PWD/scripts/dnspatch.cjs" npx wrangler deploy` to route Node DNS
through c-ares (see `NOTES.md` §7).

## Results

**December 2026 re-run:** `results/2026-12-08/` (same domain list). Start with
[`comparison.md`](results/2026-12-08/comparison.md), with charts in `charts/`. Counting each domain once, hybrid
PQC rose from 35.4 % to **55.7 %** of TLS 1.3 endpoints at the edge, and the pooled estimate from 61.6 % to
**73.6 %** (July's published row-weighted figures were 35.5 % and 61.1 %). On the 74,819 domains measured in both
runs, 9,832 switched to hybrid and 530 went back. No post-quantum certificate was seen in either run. The root
`summary.md` is a copy of the latest run's summary.

`results/2026-07-16/` holds the committed dataset: `results.csv` (one row per domain × vantage,
202,258 rows), `summary.md` (all aggregate findings), and `results.jsonl.zip` (the same 202,258
rows in JSON-lines form, gzip-of-record — ~5 MB zipped / ~180 MB unzipped; `unzip` it in place).
The uncompressed `results.jsonl` itself is git-ignored (it exceeds GitHub's 100 MB file limit);
regenerate it any time with
`python3 scripts/aggregate.py --domains domains.csv --blocked-truth data/blocked-truth.json --results 'data/*.jsonl' --out-dir results/<date>`.

July headline: of TLS-1.3-capable endpoints, **35.5 % negotiate hybrid PQC** at the Cloudflare edge;
pooling in the locally-filled Cloudflare-fronted cohort (measurement-equivalence verified at
99.89 %) raises the population estimate to **61.1 %**. Cross-vantage variance is ~0 (single-vantage
measurement generalises). See `results/2026-07-16/summary.md`, `methodology.md`, and `NOTES.md` for the full story
and the caveats a reviewer will want.

## Write-ups

The scans are discussed on the [Kaysec blog](https://kaysec.spinsphere.xyz). Archived copies, with figures, are in
the companion repository's [`articles/`](https://github.com/spinsphere/nzism-pqc-audit/tree/main/articles):

- [Quantum Springtime: harvest now, decrypt later](https://github.com/spinsphere/nzism-pqc-audit/blob/main/articles/2026-08-06-quantum-springtime-harvest-now-decrypt-later/README.md) (6 August 2026), built on the July run.
- [Nothing is broken yet. Move anyway.](https://github.com/spinsphere/nzism-pqc-audit/blob/main/articles/2026-12-08-nothing-is-broken-yet-move-anyway/README.md) (8 December 2026), which uses the December run.

## Responsible scanning

One probe per (domain × vantage × run), port 443 only, no authentication or exploitation, HTTP
driver carries an abuse contact in its User-Agent, methodology and aggregate data published.
Consistent with ZMap/Censys academic-scanning norms. See `methodology.md` §10.
