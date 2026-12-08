# Post-quantum TLS: December 2026 against July 2026

Runs: 16 to 18 July 2026 and 8 December 2026 (NZ time). Same 116,589-domain list, same Worker
code, same ClientHello and parser. Raw data: `results/2026-07-16/` and `results/2026-12-08/`.

## Summary

- **Hybrid post-quantum key exchange rose from 61.6% to 73.6% of TLS 1.3 endpoints** (pooled estimate).
- **The change is real adoption.** On the 74,819 domains measured in both runs the share went from 61.9% to
  74.4%. 9,832 domains switched from classical to hybrid and 530 went the other way.
- **The biggest movement is outside Cloudflare.** Among domains the Worker can measure directly, the share went
  from 35.4% to 55.7%. Cloudflare-fronted domains were already at essentially 100% in July.
- **Large platforms account for much of it.** Akamai, Google Cloud, Microsoft and WordPress.com addresses moved
  sharply, which is consistent with hybrid being switched on by default at the platform.
- **Certificates have not moved.** No post-quantum certificate was seen in either run.

In one sentence: protection of traffic against "harvest now, decrypt later" collection spread quickly in five
months, mostly through platforms, while authentication is still entirely classical.

## 1. Headline numbers

![Hybrid share July vs December](charts/01-hybrid-share.png)

| measure (share of TLS 1.3 endpoints unless stated) | July | December | change (points) |
|---|---:|---:|---:|
| Pooled population | 61.6% | **73.6%** | +12.0 |
| Edge-measurable only | 35.4% | **55.7%** | +20.3 |
| Matched domains, pooled | 61.9% | **74.4%** | +12.4 |
| Matched domains, Worker both times | 36.1% | **56.1%** | +20.1 |
| Cloudflare-fronted (local fill) | 100.0% | **100.0%** | +0.0 |
| Refused by Worker, not on published Cloudflare ranges (local fill) | 98.5% | **99.4%** | +0.9 |
| Pooled, as a share of all reachable domains | 51.2% | **63.1%** | +11.9 |

July's published figures were 61.1% pooled and 35.5% edge-only. The July column here counts each domain once
(July measured 3,395 domains twice), which gives 61.6% and 35.4%.

Nearly every hybrid answer was X25519MLKEM768. One endpoint chose SecP384r1MLKEM1024.

## 2. TLS versions

![TLS version and key exchange mix](charts/02-tls-versions.png)

TLS 1.2 and older fell from 16.9% to 14.3% of reachable domains (edge-only: 24.5% to 21.0%).
Among domains reachable in both runs, 2,659 moved from TLS 1.2 to 1.3 and 507 moved from 1.3 to 1.2.
One in seven reachable domains still cannot negotiate post-quantum key exchange at all, because it needs TLS 1.3.

## 3. How much of the change is real

![Flows between classical and hybrid](charts/06-flows.png)

| matched domains | n | classical to hybrid | hybrid to classical | stayed hybrid | stayed classical |
|---|---:|---:|---:|---:|---:|
| All matched domains | 74,819 | 9,832 | 530 | 45,811 | 18,646 |
| Worker both times | 43,024 | 8,909 | 270 | 15,244 | 18,601 |
| Local fill both times | 29,703 | 5 | 0 | 29,688 | 10 |
| Worker in July, local fill in December | 1,271 | 910 | 0 | 353 | 8 |
| Local fill in July, Worker in December | 821 | 8 | 260 | 526 | 27 |

The 12.4-point rise on the matched panel breaks down as:

| source | points |
|---|---:|
| Switches on domains the Worker measured both times (server or platform change) | +11.5 |
| Domains that changed measurement path, mostly moving behind or away from Cloudflare | +0.9 |
| Domains filled locally both times | +0.0 |

Checks against artefacts:

- **Domains coming and going.** The pooled rise (+12.0) is close to the matched-panel rise (+12.4), so turnover in
  what answers did not create it. 2,000 domains reachable in July did not answer in December
  (885 no longer resolve, 854 timed out or were unreachable, 261 gave no usable answer);
  2,158 went the other way.
- **Flapping.** A random 300 of the Worker-measured upgrades were probed five more times: all 300 gave the December
  answer every time. Of all 270 Worker-measured reversals, 266 did too and 4 were mixed. Both directions are
  stable changes, not load-balancer noise.
- **A different probing host for the local fill.** Domains filled locally in both runs barely changed
  (5 up, 0 down out of 29,703). On 1,965 randomly chosen Worker-measured domains, the
  local host and the Worker agreed on hybrid or classical 99.64% of the time (two consecutive local probes
  agreed 99.80%). July's equivalent agreement was 99.89%.

## 4. Where the upgrades happened

![Networks](charts/07-networks.png)

In a random sample of 12,000 matched, Worker-measured domains, 2,455 upgraded. Both Akamai networks went from
almost none to almost all hybrid, Google Cloud from 8% to 87%, Microsoft from 5% to 50%, and WordPress.com from
43% to 100%. Self-managed hosting moved too, more slowly (Hetzner 22% to 38%, OVH 18% to 36%).

The scan sees outcomes, not provider changelogs. "Switched on by the platform" is an inference from how uniformly
whole networks moved; check provider announcements before stating dates or causes.

## 5. Sectors, including New Zealand

![Sectors and strata](charts/03-strata.png)

| stratum | n (Dec, TLS 1.3) | pooled Jul | pooled Dec | points | edge Jul | edge Dec | points | switched up / down (matched) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| All domains | 79,772 | 61.6% | 73.6% | +12.0 | 35.4% | 55.7% | +20.3 | 9,832 / 530 |
| General (Tranco) | 68,372 | 62.6% | 74.1% | +11.5 | 35.3% | 55.3% | +20.1 | 8,183 / 446 |
| Government | 10,347 | 55.8% | 71.1% | +15.3 | 36.5% | 57.4% | +20.9 | 1,444 / 79 |
| Finance | 89 | 39.1% | 79.8% | +40.7 | 26.4% | 75.0% | +48.6 | 35 / 0 |
| Defence | 114 | 48.7% | 65.8% | +17.1 | 28.4% | 51.9% | +23.5 | 21 / 3 |
| Telecom | 172 | 42.0% | 56.4% | +14.3 | 29.7% | 47.2% | +17.5 | 24 / 0 |
| Energy | 184 | 44.9% | 64.7% | +19.7 | 30.2% | 54.2% | +24.0 | 38 / 1 |
| Healthcare | 194 | 46.6% | 66.5% | +19.9 | 26.8% | 54.2% | +27.4 | 41 / 1 |
| International orgs | 115 | 63.3% | 73.9% | +10.6 | 38.5% | 55.9% | +17.4 | 13 / 0 |
| Cloud / CDN | 49 | 50.0% | 75.5% | +25.5 | 39.0% | 70.7% | +31.7 | 12 / 0 |
| Certificate authorities | 39 | 51.4% | 56.4% | +5.1 | 35.7% | 43.3% | +7.6 | 4 / 0 |
| NZ critical infrastructure | 97 | 69.1% | 86.6% | +17.5 | 57.1% | 80.6% | +23.5 | 17 / 0 |
| NZ-tagged curated | 109 | 68.8% | 84.4% | +15.6 | 56.4% | 77.3% | +20.9 | 17 / 0 |
| .nz domains | 188 | 72.1% | 84.6% | +12.4 | 58.9% | 76.6% | +17.7 | 24 / 1 |
| .govt.nz domains | 27 | 70.4% | 81.5% | +11.1 | 61.9% | 76.2% | +14.3 | 3 / 0 |
| .au domains | 486 | 59.3% | 81.3% | +22.0 | 42.2% | 72.6% | +30.4 | 103 / 1 |

- **Finance moved furthest**, roughly doubling. Every change in the matched finance set was an upgrade. The
  stratum is a curated set of about 90 large institutions, not a census.
- **New Zealand started high and went higher.** The critical-infrastructure list went from 69% to 87% pooled,
  with 17 upgrades and no reversals. Eight of the 17 are on Akamai addresses, including all five bank upgrades,
  and 16 of the 17 are on a large cloud or CDN. As globally, the platform in front did most of the work.
- **Certificate authorities lag**, at 56% pooled.
- Governments are largely US `.gov` domains (the CISA registry), so "Government" mostly describes the US.
- These NZ figures cover the apex domain on port 443 as listed in July. A scan using other host names or tools
  can legitimately differ.

## 6. Vantage points

![Hybrid share by colo](charts/04-vantage.png)

| Cloudflare location | pairs in both runs | July | December |
|---|---:|---:|---:|
| AKL | 1,628 | 32.9% | 55.7% |
| NRT | 1,667 | 33.4% | 55.6% |
| KIX | 1,646 | 33.5% | 56.1% |
| LAX | 1,639 | 33.8% | 56.8% |
| ORD | 1,707 | 32.7% | 55.3% |
| AMS | 1,673 | 32.9% | 55.3% |
| VIE | 1,690 | 33.0% | 55.8% |
| MAD | 1,707 | 32.8% | 55.4% |

The same eight locations were used in both runs, and they agree within about 1.5 points. Of
1,848 domains answering from at least five locations, 9 (0.5%) differed by location (July: 3 of 1,787).
Each of the nine was re-probed six times from three locations and every difference reproduced
(`repeat-control.txt`). July had one reproducible case out of three. Eight of the nine offer hybrid to Los
Angeles but not to the other locations. One of them is a New Zealand infrastructure domain that is classical from
Auckland. So a single vantage point remains a good estimate, with a few real exceptions.

## 7. Certificates

![Certificate key types](charts/05-certificates.png)

- Post-quantum certificate signatures: **0 of 40,014** certificate probes in December (July: 0 of 31,839).
- Cloudflare-fronted domains seen in both runs (26,638) are unchanged: about 96% elliptic-curve keys, median
  validity 90 days.
- Outside Cloudflare, the December sample of 7,383 certificates is 81% RSA. This is the first usable edge
  sample, so there is no July trend for it.
- RSA key transport (no forward secrecy) on the TLS 1.2 probe: 197 of 7,383 in the edge sample (2.7%), 13 of 28,983
  Cloudflare-fronted.

**Correction to carry into any article:** July's published certificate mix (77.8% ECDSA-SHA256, 5.5% RSA keys)
came about 99% from Cloudflare-fronted domains. It does not describe the wider web and should not be compared with
December's overall table in `summary.md`.

## 8. What this means

Hybrid key exchange protects the confidentiality of today's sessions against an adversary who records them now and
hopes to decrypt them with a future quantum computer. For most of this domain list that protection is now in
place, often without the site owner doing anything. The practical checks that remain are:

1. Is the endpoint on TLS 1.3? If not, nothing else can happen.
2. Is the TLS terminator you run yourself (load balancer, appliance, origin server) offering X25519MLKEM768?
3. What sits behind the CDN? This scan sees the public edge, not the link from the CDN to the origin, or internal,
   VPN, mail and API traffic.
4. Certificates and signatures are a separate, later migration. Inventory them now.

## 9. Coverage and limitations

| | July | December |
|---|---:|---:|
| Domains with a breadth result | 115,946 | 116,589 |
| Reachable | 92,435 | 93,107 |
| No address (DNS) | 15,897 | 16,436 |
| Timeout or unreachable | 5,268 | 5,027 |
| Connected, no usable answer | 2,346 | 2,019 |
| Cloudflare-fronted | 28,519 | 29,475 |
| Depth probes (4,000 domains x 8 locations) | 32,000 | 32,000 |

December covers the full population. July is missing 643 domains.

- The figures describe this July 2026 list (Tranco top 100,000 plus curated and government strata), not the whole
  internet. Sites that became popular since July are not in it.
- The pooled figure combines two measurement paths: the Cloudflare Worker, and a host in New Zealand for the
  addresses Workers cannot reach. The calibration can only test domains both can reach.
- One handshake per domain, apex name, port 443. The result is what the server selects when offered a hybrid key
  share; a real session also needs a client that offers one.
- Collection differed in mechanics. July used a cron cursor and ran from Auckland, Zurich and Singapore; December
  posted batches directly and ran from Auckland. Batches that hit the Worker's resource limit were split and
  retried, so some domains were probed more than once. Resolver failures got one slower retry; 789 still failed
  and are counted under "No address".
- The network breakdown uses the address each domain resolved to in December.
- Small strata are indicative only.

## Reproducing

```
python3 scripts/run_pass.py breadth|depth|cert --run-id <id> --out data/dec/<pass>.jsonl
node scripts/local_probe.mjs <refused-domains.txt> data/dec/cf-fill.jsonl 20 --cert
node scripts/calibrate_vantage.mjs data/dec/breadth.jsonl data/dec/calibration.json 2000 20
python3 scripts/aggregate.py --domains domains.csv --blocked-truth data/dec/blocked-truth.json --calibration data/dec/calibration.json --results data/dec/{breadth,depth,cert,cf-fill-final}.jsonl --out-dir results/2026-12-08
python3 scripts/compare.py results/2026-07-16/results.jsonl.zip results/2026-12-08/results.jsonl results/2026-12-08/metrics.json data/dec/flows.json
python3 scripts/recheck_flows.py data/dec/flows.json results/2026-12-08/recheck.json
node scripts/provider_flows.mjs <july results.jsonl> results/2026-12-08/results.jsonl results/2026-12-08/providers.json 20 12000
python3 scripts/make_charts.py results/2026-12-08/metrics.json results/2026-12-08/charts   # needs matplotlib
```

Every chart is also available as SVG in `charts/`.
