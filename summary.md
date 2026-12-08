# qgrove — PQC posture measurement summary

_Generated 2026-12-08. 214719 result rows (116589 breadth, 32000 depth)._

## Scan completeness (breadth)

| value | count | share |
|---|---:|---:|
| ok | 59009 | 50.6% |
| cf_fronted | 29475 | 25.3% |
| dns_fail | 16436 | 14.1% |
| blocked_other | 4818 | 4.1% |
| timeout | 4715 | 4.0% |
| ok_hrr | 1062 | 0.9% |
| closed_no_data | 560 | 0.5% |
| alert | 417 | 0.4% |
| incomplete | 97 | 0.1% |


**Reachable (ok/ok_hrr): 60071/116589 (51.5%).**

Status taxonomy note (IMPORTANT — see NOTES.md §0): the Workers runtime returns an identical
error for Cloudflare IP ranges *and* for domains that do not resolve, so the raw `cf_blocked`
status conflates them. Statuses below are **corrected** against out-of-band ground truth
(local DNS + Cloudflare's published IP ranges):

- `cf_fronted` — **genuinely Cloudflare-fronted**, unmeasurable from the edge: **29475 (25.3%)** ← the true blind spot; filled from the local host
- `dns_fail` — no A/AAAA record (dead/apex-less domains in the list, a normal scan outcome, **not** a blind spot): **16436 (14.1%)**
- `blocked_other` — refused but resolves outside published CF ranges (e.g. Cloudflare infra such as 1.1.1.1): **4818 (4.1%)**

## Key-exchange group distribution (overall, breadth, reachable)

| value | count | share |
|---|---:|---:|
| X25519MLKEM768 | 26421 | 55.7% |
| x25519 | 19980 | 42.1% |
| secp384r1 | 535 | 1.1% |
| secp256r1 | 443 | 0.9% |
| secp521r1 | 83 | 0.2% |
| SecP384r1MLKEM1024 | 1 | 0.0% |

**Headline (of TLS-1.3-capable reachable endpoints): hybrid PQC 26422/47463 (55.7%) vs classical 21041/47463 (44.3%).**

Denominator note: 60071 reachable; 47463 negotiated TLS 1.3 (have a key_share group), 12608 negotiated TLS 1.2 only (21.0% of reachable, cannot do PQC). Hybrid PQC as a share of ALL reachable = 44.0%.

## The Cloudflare-fronted cohort (blind-spot fill, vantage_class=local-host)

Cloudflare Workers cannot open raw sockets to Cloudflare IP ranges, so these domains are
**unmeasurable from the edge** (`cf_blocked`). They were probed from the operator's host using the
**identical ClientHello and parser** (only the transport differs: `node:net` vs `cloudflare:sockets`).
This is a *different measurement process*, so the cohort is reported as its own stratum and is **not**
silently pooled with edge rows. In the vantage-class calibration (calibrate_vantage.mjs) the two
classes agreed on hybrid/classical for 1958/1965 (99.64%), which licenses the labelled pooled estimate below.

Composition of the 50762 ambiguous `cf_blocked` domains, by ground truth: **29482 cf_fronted**, **4837 blocked_other**, **16443 dns_fail (dead)**.

**Cloudflare-fronted (`cf_fronted`) — the genuine blind spot** — n=29482, reachable=29399 (99.7%), TLS-1.3-capable=28714, **hybrid PQC 28712/28714 (100.0%)**

| value | count | share |
|---|---:|---:|
| X25519MLKEM768 | 28712 | 100.0% |
| x25519 | 2 | 0.0% |

**Worker-refused but not on published CF ranges (`blocked_other`)** — n=4837, reachable=3655 (75.6%), TLS-1.3-capable=3610, **hybrid PQC 3586/3610 (99.3%)**

| value | count | share |
|---|---:|---:|
| X25519MLKEM768 | 3586 | 99.3% |
| x25519 | 22 | 0.6% |
| secp384r1 | 1 | 0.0% |
| secp256r1 | 1 | 0.0% |

### Pooled population estimate (LABELLED — two measurement processes)

| stratum | vantage class | TLS-1.3-capable | hybrid | share |
|---|---|---:|---:|---:|
| edge-measurable population | cf-edge | 47463 | 26422 | 55.7% |
| Cloudflare-fronted (`cf_fronted`) | local-host | 28714 | 28712 | 100.0% |
| Worker-refused, non-CF (`blocked_other`) | local-host | 3610 | 3586 | 99.3% |
| **pooled** | mixed | **79787** | **58720** | **73.6%** |

**The pooled figure (73.6%) is the best estimate of population PQC adoption.** It is
materially higher than the edge-only figure (55.7%) because the Cloudflare-fronted cohort —
invisible to a Worker — is almost universally PQC-enabled. Two conditions must accompany this figure:
(1) it pools two measurement processes, licensed by the 1958/1965 (99.64%) vantage-class calibration; and (2) an
edge-only scan of this population is **biased low by construction** — a Worker-based study that reports
its edge-measurable figure as an internet-wide rate systematically under-reports PQC adoption.
`dns_fail` domains are excluded from every rate above (they have no key exchange to measure).

## Hybrid-PQC adoption by sector (breadth, reachable)

| sector | reachable | hybrid | share |
|---|---:|---:|---:|
| general | 39666 | 21946 | 55.3% |
| government | 7012 | 4025 | 57.4% |
| telecom | 142 | 67 | 47.2% |
| energy | 142 | 77 | 54.2% |
| healthcare | 142 | 77 | 54.2% |
| defence | 81 | 42 | 51.9% |
| finance | 72 | 54 | 75.0% |
| intl-org | 68 | 38 | 55.9% |
| nz-critical-infra | 67 | 54 | 80.6% |
| cloud-cdn | 41 | 29 | 70.7% |
| ca | 30 | 13 | 43.3% |

## Hybrid-PQC adoption by jurisdiction (breadth, reachable; top 20 by n)

| jurisdiction | reachable | hybrid | share |
|---|---:|---:|---:|
| unknown | 39666 | 21946 | 55.3% |
| US | 7138 | 4137 | 58.0% |
| NZ | 75 | 58 | 77.3% |
| INT | 69 | 39 | 56.5% |
| GB | 46 | 28 | 60.9% |
| DE | 38 | 22 | 57.9% |
| FR | 35 | 17 | 48.6% |
| IN | 30 | 11 | 36.7% |
| CA | 26 | 14 | 53.8% |
| AU | 22 | 20 | 90.9% |
| NL | 20 | 11 | 55.0% |
| IT | 20 | 13 | 65.0% |
| ES | 17 | 8 | 47.1% |
| CH | 16 | 3 | 18.8% |
| CN | 12 | 2 | 16.7% |
| KR | 12 | 2 | 16.7% |
| JP | 11 | 4 | 36.4% |
| TR | 10 | 0 | 0.0% |
| IL | 10 | 5 | 50.0% |
| SG | 9 | 6 | 66.7% |

## Key-exchange by edge colo (depth)

| colo | country | reachable | hybrid | share |
|---|---|---:|---:|---:|
| ORD | US | 1863 | 1023 | 54.9% |
| MAD | ES | 1856 | 1022 | 55.1% |
| AMS | NL | 1852 | 1025 | 55.3% |
| VIE | AT | 1848 | 1021 | 55.2% |
| AKL | NZ | 1848 | 1018 | 55.1% |
| NRT | JP | 1841 | 1016 | 55.2% |
| KIX | JP | 1835 | 1016 | 55.4% |
| LAX | US | 1818 | 1021 | 56.2% |

## Cross-vantage variance (depth) — the headline result

- Depth-subsample domains reachable from **>=5 distinct colos**: **1848**
- ...that returned a **different key_exchange group** depending on vantage: **9** (0.5%)
- ...that **flipped between classical and hybrid PQC** across vantages (HNDL-relevant): **9** (0.5%)

Examples (domain -> {colo: group}):

- `zilwaukeemichigan.gov` -> {"ORD": "x25519", "MAD": "x25519", "LAX": "X25519MLKEM768", "VIE": "x25519", "KIX": "x25519", "NRT": "x25519", "AMS": "x25519", "AKL": "x25519"}
- `lcsomo.gov` -> {"LAX": "X25519MLKEM768", "ORD": "x25519", "MAD": "x25519", "VIE": "x25519", "KIX": "x25519", "NRT": "x25519", "AKL": "x25519", "AMS": "x25519"}
- `lpc.co.nz` -> {"LAX": "X25519MLKEM768", "ORD": "x25519", "MAD": "x25519", "VIE": "x25519", "KIX": "x25519", "NRT": "x25519", "AKL": "x25519", "AMS": "x25519"}
- `wbs.legal` -> {"LAX": "X25519MLKEM768", "ORD": "x25519", "MAD": "x25519", "VIE": "x25519", "KIX": "x25519", "NRT": "x25519", "AKL": "x25519", "AMS": "x25519"}
- `wbs-law.de` -> {"LAX": "X25519MLKEM768", "ORD": "x25519", "MAD": "x25519", "VIE": "x25519", "KIX": "x25519", "NRT": "x25519", "AKL": "x25519", "AMS": "x25519"}
- `wikinews.org` -> {"ORD": "x25519", "LAX": "x25519", "MAD": "x25519", "VIE": "X25519MLKEM768", "KIX": "x25519", "NRT": "x25519", "AKL": "x25519", "AMS": "X25519MLKEM768"}
- `emmikochteinfach.de` -> {"LAX": "X25519MLKEM768", "ORD": "x25519", "MAD": "x25519", "VIE": "x25519", "KIX": "x25519", "NRT": "x25519", "AKL": "x25519", "AMS": "x25519"}
- `einfachmalene.de` -> {"LAX": "X25519MLKEM768", "ORD": "x25519", "MAD": "x25519", "VIE": "x25519", "KIX": "x25519", "NRT": "x25519", "AKL": "x25519", "AMS": "x25519"}
- `loteriadeboyaca.gov.co` -> {"LAX": "X25519MLKEM768", "ORD": "x25519", "MAD": "x25519", "VIE": "x25519", "KIX": "x25519", "NRT": "x25519", "AKL": "x25519", "AMS": "x25519"}

## Negotiated TLS version (breadth, reachable)

| value | count | share |
|---|---:|---:|
| TLS 1.3 | 47463 | 79.0% |
| TLS 1.2 | 12575 | 20.9% |
| TLS 1.0 | 33 | 0.1% |

## Certificate signature algorithm (cert probe sample)

The sample is dominated by whichever cohorts were cert-probed, so check its composition before comparing runs: local fill (cf_fronted) 28983, edge 7383, local fill (blocked_other) 3648.

| value | count | share |
|---|---:|---:|
| ecdsa-with-SHA256 | 24916 | 62.3% |
| sha256WithRSAEncryption | 7539 | 18.8% |
| ecdsa-with-SHA384 | 7462 | 18.6% |
| sha384WithRSAEncryption | 63 | 0.2% |
| sha512WithRSAEncryption | 31 | 0.1% |
| sha1WithRSAEncryption | 2 | 0.0% |
| oid(1.2.840.113549.1.1.4) | 1 | 0.0% |

**PQC certificate signatures: 0/40014 (0.0%).**

## Certificate public-key algorithm (cert probe sample)

| value | count | share |
|---|---:|---:|
| ecPublicKey(P-256) | 32418 | 81.0% |
| rsaEncryption | 7466 | 18.7% |
| ecPublicKey(P-384) | 130 | 0.3% |

## Certificate validity period (cert probe sample)

- n = 40014; median = **90 days**; p90 = **198 days**; max = 36500 days
- currently-valid certs expiring **>= 2030: 17** (0.0%); **>= 2035: 12** (0.0%)

## TLS 1.2 forward secrecy (cert probe sample)

- TLS 1.2 negotiated on 40019 probes; **RSA key transport (NO forward secrecy): 211 (0.5%)** — full HNDL exposure.

