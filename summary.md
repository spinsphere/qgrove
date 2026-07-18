# qgrove — PQC posture measurement summary

_Generated 2026-07-18. 202258 result rows (119341 breadth, 33510 depth)._

## Scan completeness (breadth)

| value | count | share |
|---|---:|---:|
| ok | 59799 | 50.1% |
| cf_fronted | 29120 | 24.4% |
| dns_fail | 16523 | 13.8% |
| timeout | 5076 | 4.3% |
| blocked_other | 5075 | 4.3% |
| ok_hrr | 2561 | 2.1% |
| closed_no_data | 683 | 0.6% |
| alert | 394 | 0.3% |
| incomplete | 105 | 0.1% |
| too_large | 4 | 0.0% |
| error | 1 | 0.0% |


**Reachable (ok/ok_hrr): 62360/119341 (52.3%).**

Status taxonomy note (IMPORTANT — see NOTES.md §0): the Workers runtime returns an identical
error for Cloudflare IP ranges *and* for domains that do not resolve, so the raw `cf_blocked`
status conflates them. Statuses below are **corrected** against out-of-band ground truth
(local DNS + Cloudflare's published IP ranges):

- `cf_fronted` — **genuinely Cloudflare-fronted**, unmeasurable from the edge: **29120 (24.4%)** ← the true blind spot; filled from the local host
- `dns_fail` — no A/AAAA record (dead/apex-less domains in the list, a normal scan outcome, **not** a blind spot): **16523 (13.8%)**
- `blocked_other` — refused but resolves outside published CF ranges (e.g. Cloudflare infra such as 1.1.1.1): **5075 (4.3%)**

## Key-exchange group distribution (overall, breadth, reachable)

| value | count | share |
|---|---:|---:|
| x25519 | 27802 | 59.0% |
| X25519MLKEM768 | 16727 | 35.5% |
| secp256r1 | 1077 | 2.3% |
| secp384r1 | 830 | 1.8% |
| secp521r1 | 654 | 1.4% |

**Headline (of TLS-1.3-capable reachable endpoints): hybrid PQC 16727/47090 (35.5%) vs classical 30363/47090 (64.5%).**

Denominator note: 62360 reachable; 47090 negotiated TLS 1.3 (have a key_share group), 15270 negotiated TLS 1.2 only (24.5% of reachable, cannot do PQC). Hybrid PQC as a share of ALL reachable = 26.8%.

## The Cloudflare-fronted cohort (blind-spot fill, vantage_class=local-host)

Cloudflare Workers cannot open raw sockets to Cloudflare IP ranges, so these domains are
**unmeasurable from the edge** (`cf_blocked`). They were probed from the operator's host using the
**identical ClientHello and parser** (only the transport differs: `node:net` vs `cloudflare:sockets`).
This is a *different measurement process*, so the cohort is reported as its own stratum and is **not**
silently pooled with edge rows. See the vantage-class calibration (methodology.md §12) — measured
agreement between the two classes is 99.89%, which licenses the labelled pooled estimate below.

Composition of the 49407 ambiguous `cf_blocked` domains, by ground truth: **28526 cf_fronted**, **4978 blocked_other**, **15903 dns_fail (dead)**.

**Cloudflare-fronted (`cf_fronted`) — the genuine blind spot** — n=28526, reachable=28429 (99.7%), TLS-1.3-capable=27695, **hybrid PQC 27689/27695 (100.0%)**

| value | count | share |
|---|---:|---:|
| X25519MLKEM768 | 27689 | 100.0% |
| x25519 | 6 | 0.0% |

**Worker-refused but not on published CF ranges (`blocked_other`)** — n=4978, reachable=3572 (71.8%), TLS-1.3-capable=3514, **hybrid PQC 3457/3514 (98.4%)**

| value | count | share |
|---|---:|---:|
| X25519MLKEM768 | 3457 | 98.4% |
| x25519 | 54 | 1.5% |
| secp256r1 | 1 | 0.0% |
| secp384r1 | 1 | 0.0% |
| secp521r1 | 1 | 0.0% |

### Pooled population estimate (LABELLED — two measurement processes)

| stratum | vantage class | TLS-1.3-capable | hybrid | share |
|---|---|---:|---:|---:|
| edge-measurable population | cf-edge | 47090 | 16727 | 35.5% |
| Cloudflare-fronted (`cf_fronted`) | local-host | 27695 | 27689 | 100.0% |
| Worker-refused, non-CF (`blocked_other`) | local-host | 3514 | 3457 | 98.4% |
| **pooled** | mixed | **78299** | **47873** | **61.1%** |

**The pooled figure (61.1%) is the best estimate of population PQC adoption.** It is
materially higher than the edge-only figure (35.5%) because the Cloudflare-fronted cohort —
invisible to a Worker — is almost universally PQC-enabled. Two conditions must accompany this figure:
(1) it pools two measurement processes, licensed by the 99.89% vantage-class calibration; and (2) an
edge-only scan of this population is **biased low by construction** — a Worker-based study that reports
its edge-measurable figure as an internet-wide rate systematically under-reports PQC adoption.
`dns_fail` domains are excluded from every rate above (they have no key exchange to measure).

## Hybrid-PQC adoption by sector (breadth, reachable)

| sector | reachable | hybrid | share |
|---|---:|---:|---:|
| general | 39466 | 13978 | 35.4% |
| government | 6809 | 2483 | 36.5% |
| telecom | 157 | 45 | 28.7% |
| healthcare | 140 | 38 | 27.1% |
| energy | 139 | 42 | 30.2% |
| defence | 83 | 24 | 28.9% |
| finance | 81 | 23 | 28.4% |
| intl-org | 72 | 26 | 36.1% |
| nz-critical-infra | 70 | 40 | 57.1% |
| cloud-cdn | 41 | 16 | 39.0% |
| ca | 32 | 12 | 37.5% |

## Hybrid-PQC adoption by jurisdiction (breadth, reachable; top 20 by n)

| jurisdiction | reachable | hybrid | share |
|---|---:|---:|---:|
| unknown | 39466 | 13978 | 35.4% |
| US | 6949 | 2539 | 36.5% |
| NZ | 78 | 44 | 56.4% |
| INT | 73 | 26 | 35.6% |
| GB | 47 | 13 | 27.7% |
| FR | 39 | 9 | 23.1% |
| DE | 38 | 14 | 36.8% |
| IN | 27 | 6 | 22.2% |
| CA | 26 | 6 | 23.1% |
| AU | 20 | 14 | 70.0% |
| NL | 19 | 2 | 10.5% |
| IT | 19 | 7 | 36.8% |
| CH | 17 | 3 | 17.6% |
| ES | 17 | 7 | 41.2% |
| JP | 14 | 3 | 21.4% |
| RU | 13 | 0 | 0.0% |
| KR | 12 | 0 | 0.0% |
| CN | 11 | 1 | 9.1% |
| IL | 10 | 5 | 50.0% |
| TR | 9 | 0 | 0.0% |

## Key-exchange by edge colo (depth)

| colo | country | reachable | hybrid | share |
|---|---|---:|---:|---:|
| MAD | ES | 1801 | 587 | 32.6% |
| ORD | US | 1793 | 583 | 32.5% |
| VIE | AT | 1783 | 583 | 32.7% |
| NRT | JP | 1767 | 583 | 33.0% |
| LAX | US | 1762 | 584 | 33.1% |
| AMS | NL | 1758 | 575 | 32.7% |
| KIX | JP | 1738 | 580 | 33.4% |
| AKL | NZ | 1723 | 560 | 32.5% |
| ATL | US | 186 | 69 | 37.1% |
| MXP | IT | 185 | 68 | 36.8% |
| CDG | FR | 177 | 65 | 36.7% |
| SIN | SG | 154 | 54 | 35.1% |

## Cross-vantage variance (depth) — the headline result

- Depth-subsample domains reachable from **>=5 distinct colos**: **1787**
- ...that returned a **different key_exchange group** depending on vantage: **3** (0.2%)
- ...that **flipped between classical and hybrid PQC** across vantages (HNDL-relevant): **3** (0.2%)

Examples (domain -> {colo: group}):

- `imf.org` -> {"AMS": "x25519", "KIX": "x25519", "NRT": "x25519", "VIE": "x25519", "ORD": "x25519", "AKL": "x25519", "MAD": "X25519MLKEM768", "LAX": "x25519"}
- `thefp.com` -> {"AMS": "X25519MLKEM768", "KIX": "x25519", "NRT": "X25519MLKEM768", "VIE": "X25519MLKEM768", "ORD": "X25519MLKEM768", "AKL": "x25519", "MAD": "X25519MLKEM768", "LAX": "X25519MLKEM768"}
- `cookieconfirm.com` -> {"AMS": "x25519", "KIX": "x25519", "NRT": "x25519", "VIE": "x25519", "ORD": "x25519", "AKL": "x25519", "MAD": "X25519MLKEM768", "LAX": "x25519"}

## Negotiated TLS version (breadth, reachable)

| value | count | share |
|---|---:|---:|
| TLS 1.3 | 47090 | 75.5% |
| TLS 1.2 | 15228 | 24.4% |
| TLS 1.0 | 42 | 0.1% |

## Certificate signature algorithm (cert probe sample)

| value | count | share |
|---|---:|---:|
| ecdsa-with-SHA256 | 24760 | 77.8% |
| ecdsa-with-SHA384 | 5303 | 16.7% |
| sha256WithRSAEncryption | 1762 | 5.5% |
| sha512WithRSAEncryption | 7 | 0.0% |
| sha384WithRSAEncryption | 5 | 0.0% |
| oid(1.2.840.113549.1.1.4) | 1 | 0.0% |
| sha1WithRSAEncryption | 1 | 0.0% |

**PQC certificate signatures: 0/31839 (0.0%).**

## Certificate public-key algorithm (cert probe sample)

| value | count | share |
|---|---:|---:|
| ecPublicKey(P-256) | 30072 | 94.5% |
| rsaEncryption | 1749 | 5.5% |
| ecPublicKey(P-384) | 18 | 0.1% |

## Certificate validity period (cert probe sample)

- n = 31839; median = **90 days**; p90 = **90 days**; max = 3650 days
- currently-valid certs expiring **>= 2030: 4** (0.0%); **>= 2035: 2** (0.0%)

## TLS 1.2 forward secrecy (cert probe sample)

- TLS 1.2 negotiated on 31839 probes; **RSA key transport (NO forward secrecy): 16 (0.1%)** — full HNDL exposure.

