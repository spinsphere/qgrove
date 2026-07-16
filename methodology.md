# qgrove — Methodology

`qgrove` is a distributed TLS post-quantum-cryptography (PQC) posture scanner built on
Cloudflare Workers. It measures, per domain and per geographic vantage, which key-exchange
group a TLS server actually selects — the single metric that determines whether a session is
exposed to "harvest now, decrypt later" (HNDL). This document is written to be
replication-grade.

Companion to the Rust CLI scanner in the parent repository (`nzism-pqc-audit`), which measures
the same thing from a single host using a full TLS stack (rustls). `qgrove` adds (a) scale and
(b) **multi-vantage** measurement from Cloudflare's global edge.

---

## 1. What is measured

Per `(domain × vantage)` we emit one row. Fields:

**Tier 1 — from the plaintext TLS 1.3 ServerHello (always):**
- `tls_version` — negotiated version, taken from the `supported_versions` extension in the
  ServerHello (the `legacy_version` field always reads 0x0303; the real version is in the
  extension).
- `cipher_suite` — selected cipher suite codepoint + name.
- `key_exchange_group` — the server's selected group from the `key_share` extension in the
  ServerHello. **This is the primary metric.**
- `key_exchange_category` — classical / pqc_hybrid / pqc_pure / pqc_hybrid_legacy / unknown.
- `hrr` — whether the server sent a HelloRetryRequest (i.e. it preferred a group for which we
  did not pre-send a key_share).
- `colo`, `colo_country` — the Cloudflare edge colo that actually ran the probe.
- `status`, `run_id`, `pass` (breadth|depth), `ts`.

**Tier 2 — from a second, TLS-1.2 probe (cert probe; on the depth subsample + a seeded random
breadth sample):**
In TLS 1.2 the Certificate message is plaintext, so a second handshake with a TLS-1.2-max
ClientHello yields the leaf certificate without any key derivation:
- `cert_signature_algorithm`, `cert_public_key_algorithm`, `cert_key_size`
- `cert_not_before`, `cert_not_after` (validity window — the retrospective-forgery exposure
  window)
- `cert_issuer_cn`
- `tls12_cipher_suite`, `tls12_kex` (ecdhe|rsa), `tls12_rsa_key_transport` (RSA key transport
  ⇒ no forward secrecy ⇒ full HNDL exposure).

We do **not** complete any handshake, derive any keys, or decrypt anything. Everything above is
read from plaintext handshake records.

**Explicitly out of scope:** no authentication, no credential submission, no exploitation, no
fuzzing; at most one TLS 1.3 probe and one TLS 1.2 probe per `(domain × vantage × run)`.

---

## 2. Why raw sockets, not `fetch()`

Cloudflare Workers' outbound `fetch()` does not expose the negotiated TLS parameters of its own
connection (`request.cf.tlsVersion`/`request.cf.tlsCipher` describe *inbound* requests to the
Worker only). We therefore open a raw TCP socket via the `cloudflare:sockets` `connect()` API
with `secureTransport: "off"`, write our own TLS ClientHello, and parse the ServerHello
ourselves. In TLS 1.3 the ServerHello is plaintext and contains both the selected cipher suite
and the selected `key_share` group, so this is sufficient.

---

## 3. ClientHello design

A maximally-permissive ClientHello, so the server reveals its true preference.

- **`supported_versions`**: TLS 1.3 (0x0304) then TLS 1.2 (0x0303).
- **`supported_groups`** (PQC hybrids first so the server can select them):
  `X25519MLKEM768 (0x11EC/4588)`, `SecP256r1MLKEM768 (0x11EB/4587)`,
  `SecP384r1MLKEM1024 (0x11ED/4589)`, `x25519 (0x001D)`, `secp256r1 (0x0017)`,
  `secp384r1 (0x0018)`, `secp521r1 (0x0019)`, `x448 (0x001E)`.
- **`key_share`**: we pre-send **two** shares — an **X25519MLKEM768** hybrid share (1216 bytes:
  ML-KEM-768 encapsulation key 1184 B ‖ X25519 32 B, ordering per
  draft-ietf-tls-ecdhe-mlkem-05 §4.1) and a plain **X25519** share — exactly as a modern
  Chrome/Firefox does. This is the single most important design choice (see §5).
- **`signature_algorithms`**: a broad list including provisional ML-DSA codepoints (0x0904–06),
  so a PQC certificate would be offered if one existed.
- **SNI** set per domain; **ALPN** `h2, http/1.1`; plus `ec_point_formats`,
  `renegotiation_info`, `extended_master_secret` for TLS 1.2 compatibility.

The TLS-1.2 cert probe omits `supported_versions` and `key_share` (so the server negotiates at
most TLS 1.2 and sends a plaintext Certificate) and offers both ECDHE and RSA-key-transport
cipher suites (so we can detect a no-forward-secrecy fallback).

Sample TLS 1.3 ClientHello: **1504 bytes**. TLS 1.2 cert-probe ClientHello: **227 bytes**.

### Codepoint provenance

Every codepoint was verified against the **IANA TLS Parameters registry**
(`tls-parameters-8.csv`, "TLS Supported Groups", fetched 2026-07-16) — not from memory. The
ML-KEM hybrid groups were cross-checked against **draft-ietf-tls-ecdhe-mlkem-05**. Note that
`X25519MLKEM768 = 4588 (0x11EC)` is IANA "Recommended=Y". The pre-standard draft hybrids
`X25519Kyber768Draft00 = 25497 (0x6399)` etc. are recognised and flagged OBSOLETE. Codepoints
seen in the wild but **not** IANA-registered (e.g. the OQS `X25519Kyber512Draft00 = 0xFE30`)
are labelled `(OQS)`/`(BoringSSL)` and flagged non-standard.

---

## 4. Precomputed key material (why fixed keys are correct)

We never decapsulate, so we need only a *well-formed* public key to place in the key_share; the
server encapsulates against it and returns the selected group in a plaintext ServerHello, which
is all we read. We therefore generate **one** X25519 keypair and **one** ML-KEM-768 keypair at
build time (`scripts/gen-keys.mjs`, using `@noble/curves` and `@noble/post-quantum`), hardcode
the public halves, and reuse them across every probe. This lets us send a real hybrid key_share
with **zero per-request crypto CPU**. Garbage bytes would *not* work: a FIPS-203-validating
server rejects a malformed encapsulation key with an alert before the ServerHello, so the key
must be genuinely well-formed. Reusing one ephemeral public key across connections is
cryptographically improper for a real client but irrelevant to a measurement that never
computes a shared secret.

---

## 5. Detection correctness: real key_share vs HelloRetryRequest

A server selects its most-preferred mutually-supported group; if the client did not send a
key_share for that group, the server *may* send a HelloRetryRequest (HRR), **or** — to avoid the
round-trip — may just complete with a group the client *did* offer a share for. This is
implementation-dependent. Had we offered only an X25519 key_share and relied on the HRR to
reveal a PQC preference, servers that optimise away the HRR (empirically including
Cloudflare/BoringSSL) would have **under-counted PQC**. By pre-sending the real X25519MLKEM768
key_share we get the hybrid selected in one round-trip exactly as a browser does. We still
record `hrr=true` when it occurs (a server preferring a classical NIST curve we did not
pre-share), and read the selected group from the HRR's `key_share`.

Validated: across cloudflare.com, google.com, amazon.com, apple.com, wikipedia.org etc., every
PQC-capable server selected X25519MLKEM768 in one round-trip with **no HRR**.

---

## 6. Vantage mechanism and what it actually achieved

**Breadth pass** (population baseline, full list): probes originate from whatever colo Cloudflare
routes the driver's HTTP call to. Driven from New Zealand, this is consistently **AKL
(Auckland)**. Single vantage.

**Depth pass** (multi-vantage, the novel contribution): each probe batch is dispatched to a
**Durable Object** created with a `locationHint`, so the probe socket egresses from the DO's
colo. SQLite-backed Durable Objects are available on the Workers **free** plan. We record the
**real** colo each DO ran in (from a `cdn-cgi/trace` fetch — `fetch()` is not subject to the
raw-socket Cloudflare-IP block), not the hint, because hints are best-effort.

Achieved spread (11 region hints → distinct real colos, observed):

| hint | example colo | | hint | example colo |
|---|---|---|---|---|
| wnam | DFW / LAX | | apac | SIN |
| enam | ATL | | apac-ne | KIX (Osaka) |
| weur | CDG / MAD | | apac-se | SIN |
| eeur | FRA | | oc | AKL |
| me | FRA | | afr | MAD |
| sam | ATL | | | |

**~8 distinct colos** across North America (×2), Western Europe (×2–3), Asia (×2 incl. Japan)
and Oceania. Some hints collapse to the nearest available free-tier DO location (e.g. `sam`→ATL,
`afr`→MAD, `me`→FRA); this is recorded honestly via the real colo. DO instances are **sharded**
(`v3-<region>-<0..7>`) so concurrent batches to one region run on distinct instances (a single
DO is single-threaded) while sharing a colo.

**Validity caveat (important):** an observed cross-vantage difference is not necessarily a
*geographic policy* difference. Large sites load-balance across heterogeneous origin/edge pools,
and we observed the same domain (`www.amazon.com`) return different groups from the *same* colo
on repeated probes. Cross-vantage variance therefore conflates geographic policy with
server-side load-balancer heterogeneity. We report it as "vantage-dependent variance" and, where
noted, include an intra-vantage repeat control to bound the load-balancer component.

---

## 7. Scanning parameters

- **Timeout:** 10 s per probe. **Retries:** the driver retries a failed *batch* up to 6× with
  capped exponential backoff (transient edge 503/429). A probe that never responds is recorded
  `status=timeout`.
- **Concurrency:** ≤6 concurrent sockets per Worker invocation (the platform cap); the driver
  runs ≤8 concurrent invocations with a startup ramp to avoid a cold burst tripping edge
  throttling.
- **Batch size:** ≤50 domains per invocation for TLS 1.3 only; ≤25 when the TLS 1.2 cert probe
  is also run (each domain then opens two sockets, against the 50-external-subrequest cap).
- **One probe per `(domain × vantage × run)`.** No domain is hit more than once per vantage per
  run.
- **Status taxonomy:** `ok`, `ok_hrr`, `cf_blocked` (Cloudflare-fronted; see §8), `timeout`,
  `refused`, `connect_error`, `alert` (+ description), `closed_no_data`, `no_serverhello_before_appdata`,
  `too_large`. These are never collapsed into "no PQC".

---

## 8. The Cloudflare-fronted blind spot (a disclosed limitation)

Cloudflare Workers **block outbound TCP sockets to Cloudflare IP ranges**. Any domain that
resolves to a Cloudflare IP (i.e. sits behind Cloudflare) therefore cannot be raw-socket-probed
from a Worker; the `connect()` throws
`"proxy request failed, cannot connect to the specified address…"`, which we record as
`status=cf_blocked` — **never** as "no PQC". This was confirmed empirically: across 22 targets,
21/22 agreed with an independent local classification against Cloudflare's published IP ranges;
the one exception (`1.1.1.1`) was still `cf_blocked` despite not being in the published *CDN*
ranges, i.e. Cloudflare blocks a superset of its published ranges.

Consequence: qgrove is systematically blind to Cloudflare-fronted domains from the edge, and
Cloudflare is one of the largest edge-PQC deployers. We handle this by **measuring the
Worker-reachable Internet and quantifying the blind spot explicitly** (the `cf_blocked` fraction
per stratum is reported in `summary.md`). `fetch()` is not blocked but cannot reveal TLS
parameters, so it does not help. This gap does not affect the multi-vantage variance question,
which is analysed on the reachable set.

---

## 9. Domain list

Emitted as `domains.csv` (`domain,sector,sub_sector,jurisdiction,source,in_depth_subsample`).

- **Backbone:** Tranco list **`XN2NN`** (https://tranco-list.eu/list/XN2NN), a daily list dated
  2026-07-15 combining CrUX, Farsight, Majestic, Radar and Umbrella via the Dowdall method;
  top 100,000.
- **US government:** the CISA `dotgov-data` authoritative registry (`current-full.csv`), 16,280
  domains.
- **International government:** curated canonical national portals / ministries / central banks
  across ~40 jurisdictions (`source=curated-kb`; a research agent's crt.sh enumeration was cut
  short by a session limit, so this stratum is a curated core rather than an exhaustive
  enumeration — flagged for the paper).
- **Finance:** the 29 FSB G-SIBs + major banks by region + exchanges + card networks/processors
  + central banks.
- **Defence & aerospace, international organisations, telecom, energy/critical-infra,
  healthcare/genomics, certificate authorities, cloud/CDN control planes:** curated from
  authoritative/official sources (ENTSO-E membership, CA/Browser Forum membership, NHS provider
  directory, company primary domains). Per-stratum provenance tags are in the `source` column.
- **NZ critical infrastructure:** the 107-entity list from the parent repo.

Deduplicated to registrable/host granularity, **116,589 unique domains**; curated sector tags
take precedence over the Tranco backbone tag.

### Depth subsample

**4,000 domains**, fixed seed **42**: all small sector strata (the sectors of interest for
variance) + a 300-domain US-gov sample + a seeded random Tranco sample to fill. Composition by
sector is reported in `summary.md`. Selection is reproducible from `scripts/build_domains.py`.

---

## 10. Responsible scanning

- One TLS 1.3 probe (+ at most one TLS 1.2 probe) per `(domain × vantage × run)`; no repeated
  hammering; standard port 443 only.
- No authentication, no exploitation, no data retrieval beyond the handshake.
- The HTTP-layer driver identifies itself with a research User-Agent carrying an abuse contact:
  `qgrove-research/0.1 (+https://spinsphere.xyz/qgrove; abuse: simon@spinsphere.xyz)`.
- Methodology and aggregate dataset are published; an exclusion/opt-out list is honoured.
- Consistent with ZMap/Censys academic-scanning norms (single probe, standard port, published
  methodology and contact, aggregate publication).

---

## 11. Reproducing

```
cd qgrove
npm install
npm run gen-keys                       # regenerates fixed key material
npx wrangler deploy                    # deploy the Worker (needs CLOUDFLARE_API_TOKEN/ACCOUNT_ID)
python3 scripts/build_domains.py       # rebuild domains.csv
python3 scripts/run_scan.py --mode breadth --domains domains.csv --out data/breadth.jsonl --run-id <id>
python3 scripts/run_scan.py --mode depth   --domains domains.csv --out data/depth.jsonl   --run-id <id> --regions wnam,enam,weur,eeur,apac,apac-ne,oc,afr
python3 scripts/aggregate.py --domains domains.csv --results 'data/*.jsonl' --out-dir results/qgrove-<date>
```

All codepoints, limits and vantage behaviour in this document were verified against primary
sources or measured on deployed infrastructure; see `freetier.md` for the free-tier accounting.
