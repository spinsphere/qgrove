# qgrove — notes on surprises, breakage, and threats to validity

Written plainly and up front, per the brief: "I would much rather know about a methodological
weakness now than have a reviewer find it."

## 1. The Cloudflare-fronted blind spot is large (the biggest limitation)

Workers block raw sockets to Cloudflare IP ranges, so **~38–39% of popular (Tranco) domains are
`cf_blocked` and unmeasurable from the edge.** This is the single biggest threat to a "PQC
readiness of the internet" headline, because Cloudflare is one of the largest edge-PQC
deployers — the population we *can* measure is skewed toward non-Cloudflare origins/CDNs, which
likely **under-represents** true internet-wide PQC adoption. It is confirmed (21/22 cross-check)
and quantified per stratum in `summary.md`, but it cannot be fixed from a Worker vantage. The
Rust CLI scanner (parent repo) can reach these hosts from a normal host if you want to fill the
gap from a different vantage class.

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
