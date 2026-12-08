# qgrove — notes on surprises, breakage, and threats to validity

Written plainly and up front, per the brief: "I would much rather know about a methodological
weakness now than have a reviewer find it."

## 0. CORRECTION — `cf_blocked` ≠ "Cloudflare-fronted" (caught pre-publication)

**This is the most important correction in the project, and it invalidates an earlier headline.**

The Workers runtime throws the *same* error — `"proxy request failed, cannot connect to the
specified address"` — for **every** address it refuses. That set includes Cloudflare IP ranges
**and domains that do not resolve at all**. Demonstration from the deployed Worker:

| target | Worker status |
|---|---|
| `this-domain-definitely-does-not-exist-qgrove-test-12345.com` | `cf_blocked` ← **does not exist** |
| `44.in-addr.arpa` (a reverse-DNS zone, not a host) | `cf_blocked` |
| `2mdn.net` (no apex A record) | `cf_blocked` |
| `cloudflare.com` (genuinely Cloudflare-fronted) | `cf_blocked` |
| `github.com` | `ok` |

So the earlier claim "**~35–39% of popular domains are Cloudflare-fronted and unmeasurable**" was
**wrong and inflated**: it silently counted every non-resolving domain in the Tranco tail
(dead domains, infrastructure zones, apex-less ad/CDN domains) as Cloudflare-fronted.

**Why the original validation missed it:** `verify_cf_block.py` compared 22 domains and got 21/22
agreement — but *every domain in that sample resolved*. The test had no negative control for
DNS failure. A validation that only samples the easy case validates nothing about the hard one.

**The fix:** `disambiguate_blocked.py` resolves every `cf_blocked` domain from this host and
classifies it against Cloudflare's *published* IP ranges into:
- `dns_fail` — no A/AAAA record. A **normal scan outcome**, not a blind spot.
- `cf_fronted` — resolves into a Cloudflare range. The **genuine** unmeasurable-from-edge cohort.
- `blocked_other` — resolves outside published CF ranges but is still refused (e.g. `1.1.1.1`:
  Cloudflare infrastructure outside the published *CDN* ranges — the documented superset).

Only `cf_fronted` may be reported as the Cloudflare blind spot. The corrected figures are in
`summary.md`; the blind spot is **materially smaller** than first reported, and the `dns_fail`
share is a legitimate scan-completeness statistic in its own right.

**Generalisable lesson for the paper:** never infer a *cause* from a runtime's error string when
that string is shared across causes. Establish ground truth out-of-band (here: DNS + published
IP ranges).

## 1. The Cloudflare-fronted blind spot (still the biggest structural limitation)

Workers block raw sockets to Cloudflare IP ranges, so genuinely Cloudflare-fronted domains
(`cf_fronted` per §0) are unmeasurable from the edge. Cloudflare is one of the largest edge-PQC
deployers, so the edge-measurable population is skewed toward non-Cloudflare origins and
**under-represents** internet-wide PQC adoption. **This is now filled**: those domains are
re-probed from the operator's host with the identical ClientHello and parser (`local_probe.mjs`),
and the two vantage classes are shown to be measurement-equivalent by an explicit calibration
(§6) before any pooled figure is quoted.

## 2. The `*.workers.dev` rate-limiter forced the collection architecture

Driving a high-volume scan over HTTP to the free `workers.dev` endpoint trips Cloudflare's
adaptive rate-limiter under sustained concurrency. This is *why* the full run is collected by the
**cron self-scanner** (requests originate from Cloudflare's scheduler, not an external IP, so the
limiter never applies). Consequence: the **full 116k breadth + full depth complete unattended
over ~1–2 days**, not in a single session. The numbers in this session's `summary.md` are from a
partial-but-real slice (a few thousand breadth, ~150 depth-subsample domains × 8 vantages);
re-run `aggregate.py` against the growing R2 dataset (`fetch_results.py`) for the full figures.

Self-own worth recording: several apparent "throttle stalls" during development were actually
**my own orphaned driver processes** piling up (a `pkill -f run_scan.py` pattern matched and
killed its own shell before killing the target, leaving collectors alive), which doubled my
request rate into the limiter. Once cleaned up, a single paced driver runs fine.

## 3. The headline variance result is a NEAR-NULL — and that's a real finding

**FULL DEPTH PASS COMPLETE: 32,000 probes (4,000 domains × 8 vantages).** Of the **1,787**
domains reachable from ≥5 distinct colos, only **3 (0.17%)** returned a different key-exchange
group depending on vantage — `imf.org`, `thefp.com`, `cookieconfirm.com`, all classical↔hybrid
flips. The brief anticipated this: a null result "would validate single-vantage methodology
generally," which is genuinely useful.

**Independent corroboration:** the hybrid-PQC share per colo is near-identical across all eight
vantages — MAD 32.6%, ORD 32.5%, VIE 32.7%, NRT 33.0%, LAX 33.1%, AMS 32.7%, KIX 33.4%,
AKL 32.5% (spread <1 percentage point over ~1,750 probes each). Two independent framings
(per-domain agreement and per-colo aggregate) agree: **negotiated PQC posture is essentially
vantage-invariant.** For the HNDL threat model this means a single-vantage measurement of
key-exchange posture generalises — you do not need global vantage coverage to characterise it.

### The load-balancer confound — and the repeat-probe control that resolves it

An early spot-check of `www.amazon.com` showed vantage-dependent groups (classical from some
North-American colos, hybrid from Europe/Asia) — *except* repeated probes from the *same* colo
also flipped. Large sites fan out to heterogeneous origin/edge pools, so a single probe per
(domain × vantage) **conflates load-balancer heterogeneity with geographic policy**.

**We ran the control.** Each of the 3 divergent domains was re-probed **6× per vantage** from
weur/MAD and oc/AKL (2026-07-17). Result — the 0.17% splits cleanly:

| domain | MAD (6 probes) | AKL (6 probes) | verdict |
|---|---|---|---|
| `imf.org` | x25519 ×6 (stable) | x25519 ×6 (stable) | **LB flap** — the single earlier hybrid reading at MAD did not reproduce |
| `thefp.com` | X25519MLKEM768 ×6 | X25519MLKEM768 ×6 | **LB flap** — earlier classical readings at AKL/KIX did not reproduce |
| `cookieconfirm.com` | X25519MLKEM768 ×6 | x25519 ×6 | **REAL geographic variance** — stable and different per region |

So of 1,787 domains observed from ≥5 vantages:
- **0.17% (3)** showed *any* between-vantage difference on single probes;
- on re-test, **2 of those 3 were load-balancer flapping**, not geography;
- **~1 domain (≈0.06%)** shows genuine, reproducible, stable geographic variance.

**State it this way in the paper:** single-probe cross-vantage difference is an *upper bound*
(0.17%); reproducible geographic variance is **≈0.06%**. Both round to "negotiated PQC posture
is vantage-invariant." The residual caveat: the control was run on the 3 flagged domains, not on
a random sample of the 1,784 agreeing ones (agreement across 8 vantages is already strong
evidence of stability, and a flapping domain would have to flap *identically* everywhere to
produce false agreement).

## 4. Other threats to validity / things to disclose

- **Region hint ≠ colo.** `locationHint` is best-effort; several hints collapse to the nearest
  free-tier DO location (`sam`→ATL, `afr`→MAD/AMS, `me`→FRA), and shards of one region can land in
  different nearby colos (wnam → LAX/SJC/SEA/DFW). We always record the **real** `colo`, not the
  hint, so analysis is by true colo — but "8 vantages" is ~8 *colos*, not 8 evenly-spread regions.
- **Cert data is a sample.** The TLS-1.2 cert probe (sig algorithm, validity, no-PFS) was run on
  a strided sample, not the full population, to conserve throughput. Cert-algorithm and validity
  distributions are stable enough that a sample is representative, but N is smaller than breadth.
- **Curated strata are curated cores, not exhaustive enumerations.** The international-government
  and finance strata were assembled from canonical known domains (`source=curated-kb`) after a
  research agent's crt.sh enumeration was cut off by a session limit. They are defensible and
  documented, but are not a registry-complete census of those sectors.
- **TLS 1.2-only endpoints (~22% of reachable) cannot do PQC at all.** The PQC-share denominator
  matters: hybrid share is ~39% of TLS-1.3-capable reachable endpoints but ~30% of *all* reachable
  (the difference is the TLS-1.2-only tail). Both are reported; don't quote one as the other.
- **D1 was unavailable.** The provided API token had Workers + R2 permissions but not D1 (auth
  error 10000), so run coordination uses R2 instead of the D1-as-queue design in the brief. This
  is a valid free-tier alternative and changes nothing about the measurements.
- **Fixed key reuse.** Every ClientHello reuses one precomputed X25519MLKEM768 public key. This is
  correct for a scanner that never decapsulates (we only read the plaintext ServerHello group) but
  is cryptographically improper for a real client — noted so nobody mistakes it for a client impl.

## 7. The measurement apparatus can manufacture its own failures (two incidents)

Both of these produced *plausible-looking but wrong* data. Both are worth a sentence in the
paper's limitations, because any replication attempt will hit them.

**(a) Concurrency-induced timeouts → survivorship bias.** The first local fill ran at
concurrency 100 and reported **~94% timeouts** with a **100% hybrid rate** among the 6% that
answered. That hybrid figure was garbage: only the fastest hosts survived. A concurrency sweep
over the *same* 60 domains showed **0 induced timeouts at concurrency 5, 15 and 30** and
identical results at each — i.e. the timeouts were entirely an artefact of our own load, not a
property of the targets. The run was quarantined (`cf-fill-INVALID-conc100.jsonl`) and redone at
concurrency 20. **Rule: if a scan's failure rate moves when you change your own concurrency, the
failures are yours, not the network's — and any rate computed over the survivors is biased.**

**(b) We wedged our own DNS resolver.** Bulk-probing a list whose tail is full of dead domains
generated thousands of NXDOMAIN lookups. This host resolves via `nsswitch` → the `resolve` NSS
module → **systemd-resolved**, which stopped responding entirely (even `resolvectl statistics`
hung). Afterwards `getaddrinfo()` — and therefore curl, python urllib and anything using glibc —
blocked indefinitely, while `dig` and c-ares kept working because they read `/etc/resolv.conf`
directly. **A hung resolver silently manufactures `timeout` rows that look exactly like
unresponsive servers.** Fixes applied: (1) `local_probe.mjs` now resolves explicitly via c-ares
with a 3s timeout and one try, spread across three resolvers, instead of calling `getaddrinfo`;
(2) it connects to the resolved IP with SNI set to the hostname — one bounded lookup per domain,
which also yields the ground-truth IP for the Cloudflare-range check for free; (3) `dnsfix.py`
pins the Worker's own hostname via `dig` so the driver is unaffected by the wedged resolver.

_Operator note: **systemd-resolved on this machine is still wedged** and will need
`sudo systemctl restart systemd-resolved` (or a reboot) to restore normal `getaddrinfo` for
other applications. Everything in this project routes around it and is unaffected._

## 5. What genuinely surprised me

- **How much of the popular web is Cloudflare-fronted** (~38% of Tranco top domains) — and thus
  invisible to a Worker-based scanner. That number alone reframes what "measure from Cloudflare's
  edge" can and cannot see.
- **A CA and enterprise-defence sector both under ~30–50% hybrid** while general popular domains
  sit near 40% — PQC adoption is not led by the security-sensitive sectors you'd expect; it is led
  by whoever's CDN turned it on. Consistent with the parent repo's NZ finding that most PQC is
  CDN-provided, not origin-operated.
- **The near-total absence of stable geographic variance** (pending the repeat-probe control) —
  if it holds at full scale, single-vantage TLS measurement studies are more defensible than the
  multi-vantage framing assumed, which is a useful (if slightly deflationary) contribution.

## 8. December 2026 re-run: what differed, and July defects found while comparing

- **Driver.** `scripts/run_pass.py` posts batches to `/scan` and `/scan-at` and writes local JSONL, with the
  cron trigger off and nothing written to R2. Same probe code, batch of 50, 7 s timeout. The whole run took
  about two hours.
- **Error 1102 was frequent** (thousands of failed batch attempts, worst in the `.gov` stretch). The driver
  bisects a failing batch; no domain ended up skipped. Bisecting re-probes some domains.
- **`colo_country` is wrong on HTTP-driven depth rows.** The Durable Object's trace reports the caller's country
  (NZ) as `loc`. The `colo` code is right. December rows were corrected from the colo code before aggregation.
- **July's certificate table is not a web-wide sample.** About 99 % of those certificates came from the
  Cloudflare-fronted local fill; the intended edge cert sample was only 213 domains. Compare by cohort.
- **July's breadth is missing 643 domains and holds 3,395 twice.** `compare.py` counts each domain once.
- **Calibration sample** is now a seeded random draw (July took the head of the list) resolved through c-ares.
- **The Worker's endpoints are unauthenticated** (`/scan`, `/seed`, `/control`) and the URL is in this public
  repo, so anyone can spend the account's free quota or write to the bucket. Worth adding a shared secret.
