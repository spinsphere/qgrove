# qgrove — PQC posture measurement summary

_Generated 2026-07-17. 47294 result rows (13784 breadth, 33510 depth)._

## Scan completeness (breadth)

| value | count | share |
|---|---:|---:|
| ok | 8017 | 58.2% |
| cf_blocked | 4569 | 33.1% |
| ok_hrr | 623 | 4.5% |
| timeout | 348 | 2.5% |
| closed_no_data | 162 | 1.2% |
| alert | 62 | 0.4% |
| incomplete | 3 | 0.0% |


**Reachable (ok/ok_hrr): 8640/13784 (62.7%). Cloudflare-fronted & unmeasurable (cf_blocked): 4569 (33.1%).**

## Key-exchange group distribution (overall, breadth, reachable)

| value | count | share |
|---|---:|---:|
| x25519 | 3064 | 51.3% |
| X25519MLKEM768 | 2281 | 38.2% |
| secp384r1 | 297 | 5.0% |
| secp256r1 | 172 | 2.9% |
| secp521r1 | 154 | 2.6% |

**Headline (of TLS-1.3-capable reachable endpoints): hybrid PQC 2281/5968 (38.2%) vs classical 3687/5968 (61.8%).**

Denominator note: 8640 reachable; 5968 negotiated TLS 1.3 (have a key_share group), 2672 negotiated TLS 1.2 only (30.9% of reachable, cannot do PQC). Hybrid PQC as a share of ALL reachable = 26.4%.

## Hybrid-PQC adoption by sector (breadth, reachable)

| sector | reachable | hybrid | share |
|---|---:|---:|---:|
| government | 3764 | 1477 | 39.2% |
| general | 1459 | 578 | 39.6% |
| telecom | 157 | 45 | 28.7% |
| healthcare | 140 | 38 | 27.1% |
| energy | 139 | 42 | 30.2% |
| defence | 83 | 24 | 28.9% |
| finance | 81 | 23 | 28.4% |
| intl-org | 72 | 26 | 36.1% |
| cloud-cdn | 41 | 16 | 39.0% |
| ca | 32 | 12 | 37.5% |

## Hybrid-PQC adoption by jurisdiction (breadth, reachable; top 20 by n)

| jurisdiction | reachable | hybrid | share |
|---|---:|---:|---:|
| US | 3904 | 1533 | 39.3% |
| unknown | 1459 | 578 | 39.6% |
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
| SG | 9 | 3 | 33.3% |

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
| TLS 1.3 | 5968 | 69.1% |
| TLS 1.2 | 2671 | 30.9% |
| TLS 1.0 | 1 | 0.0% |

## Certificate signature algorithm (cert probe sample)

| value | count | share |
|---|---:|---:|
| sha256WithRSAEncryption | 265 | 85.2% |
| ecdsa-with-SHA384 | 43 | 13.8% |
| sha512WithRSAEncryption | 2 | 0.6% |
| ecdsa-with-SHA256 | 1 | 0.3% |

**PQC certificate signatures: 0/311 (0.0%).**

## Certificate public-key algorithm (cert probe sample)

| value | count | share |
|---|---:|---:|
| rsaEncryption | 262 | 84.2% |
| ecPublicKey(P-256) | 41 | 13.2% |
| ecPublicKey(P-384) | 8 | 2.6% |

## Certificate validity period (cert probe sample)

- n = 311; median = **89 days**; p90 = **396 days**; max = 3650 days
- currently-valid certs expiring **>= 2030: 1** (0.3%); **>= 2035: 0** (0.0%)

## TLS 1.2 forward secrecy (cert probe sample)

- TLS 1.2 negotiated on 311 probes; **RSA key transport (NO forward secrecy): 6 (1.9%)** — full HNDL exposure.

