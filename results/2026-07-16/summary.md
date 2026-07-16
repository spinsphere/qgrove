# qgrove — PQC posture measurement summary

_Generated 2026-07-16. 8486 result rows (5834 breadth, 2652 depth)._

## Scan completeness (breadth)

| value | count | share |
|---|---:|---:|
| ok | 3373 | 57.8% |
| cf_blocked | 2012 | 34.5% |
| ok_hrr | 193 | 3.3% |
| timeout | 193 | 3.3% |
| closed_no_data | 39 | 0.7% |
| alert | 21 | 0.4% |
| incomplete | 3 | 0.1% |


**Reachable (ok/ok_hrr): 3566/5834 (61.1%). Cloudflare-fronted & unmeasurable (cf_blocked): 2012 (34.5%).**

## Key-exchange group distribution (overall, breadth, reachable)

| value | count | share |
|---|---:|---:|
| x25519 | 1496 | 55.9% |
| X25519MLKEM768 | 988 | 36.9% |
| secp256r1 | 92 | 3.4% |
| secp521r1 | 53 | 2.0% |
| secp384r1 | 48 | 1.8% |

**Headline (of TLS-1.3-capable reachable endpoints): hybrid PQC 988/2677 (36.9%) vs classical 1689/2677 (63.1%).**

Denominator note: 3566 reachable; 2677 negotiated TLS 1.3 (have a key_share group), 889 negotiated TLS 1.2 only (24.9% of reachable, cannot do PQC). Hybrid PQC as a share of ALL reachable = 27.7%.

## Hybrid-PQC adoption by sector (breadth, reachable)

| sector | reachable | hybrid | share |
|---|---:|---:|---:|
| general | 1459 | 578 | 39.6% |
| government | 473 | 184 | 38.9% |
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
| unknown | 1459 | 578 | 39.6% |
| US | 613 | 240 | 39.2% |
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
| ATL | US | 186 | 69 | 37.1% |
| MXP | IT | 185 | 68 | 36.8% |
| CDG | FR | 177 | 65 | 36.7% |
| LAX | US | 176 | 67 | 38.1% |
| SIN | SG | 154 | 54 | 35.1% |
| AKL | NZ | 127 | 39 | 30.7% |
| AMS | NL | 127 | 39 | 30.7% |
| NRT | JP | 122 | 39 | 32.0% |

## Cross-vantage variance (depth) — the headline result

- Depth-subsample domains reachable from **>=5 distinct colos**: **154**
- ...that returned a **different key_exchange group** depending on vantage: **0** (0.0%)
- ...that **flipped between classical and hybrid PQC** across vantages (HNDL-relevant): **0** (0.0%)

## Negotiated TLS version (breadth, reachable)

| value | count | share |
|---|---:|---:|
| TLS 1.3 | 2677 | 75.1% |
| TLS 1.2 | 888 | 24.9% |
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

