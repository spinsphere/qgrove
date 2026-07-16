#!/usr/bin/env python3
"""Disambiguate the Worker's `cf_blocked` status into its true causes.

WHY THIS EXISTS (a measurement-validity fix):
The Workers runtime throws the SAME error — "proxy request failed, cannot connect to the
specified address" — for every address it refuses. Empirically that includes at least:
  * hosts on Cloudflare IP ranges (the real blind spot)
  * hosts that DO NOT RESOLVE at all (NXDOMAIN / no A record)
  * localhost / private / unroutable addresses
A domain that provably does not exist returns exactly the same status as cloudflare.com.
Counting all of them as "Cloudflare-fronted" INFLATES the blind-spot figure and corrupts the
scan-completeness statistics. (Our earlier 22-domain validation missed this because every
domain in that sample resolved.)

METHOD: resolve every cf_blocked domain from this host and classify against Cloudflare's
PUBLISHED IP ranges (cloudflare.com/ips-v4, ips-v6):
  no A/AAAA record            -> dns_fail            (a normal scan outcome, NOT a blind spot)
  resolves into a CF range    -> cf_fronted          (the genuine, unmeasurable-from-edge cohort)
  resolves outside CF ranges  -> blocked_other       (refused for another reason; e.g. 1.1.1.1,
                                                      which is Cloudflare infra outside the
                                                      published CDN ranges — a documented superset)

Emits a JSON map {domain: true_status} consumed by aggregate.py.

Usage: disambiguate_blocked.py <cf-blocked.txt> <out.json> [workers]
"""
import ipaddress, json, socket, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor

def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "qgrove-research/0.1"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode()

def cf_networks():
    nets = []
    for u in ("https://www.cloudflare.com/ips-v4/", "https://www.cloudflare.com/ips-v6/"):
        for line in fetch(u).split():
            line = line.strip()
            if "/" in line:
                try:
                    nets.append(ipaddress.ip_network(line))
                except ValueError:
                    pass
    return nets

def main():
    inp, outp = sys.argv[1], sys.argv[2]
    workers = int(sys.argv[3]) if len(sys.argv) > 3 else 40
    nets = cf_networks()
    print(f"loaded {len(nets)} Cloudflare CIDRs")
    domains = [l.strip() for l in open(inp) if l.strip()]
    print(f"disambiguating {len(domains)} cf_blocked domains")

    def classify(host):
        try:
            infos = socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)
            ips = sorted({i[4][0] for i in infos})
        except Exception:
            return host, "dns_fail", []
        if not ips:
            return host, "dns_fail", []
        for ip in ips:
            try:
                a = ipaddress.ip_address(ip)
            except ValueError:
                continue
            if any(a in n for n in nets):
                return host, "cf_fronted", ips[:3]
        return host, "blocked_other", ips[:3]

    out = {}
    counts = {"dns_fail": 0, "cf_fronted": 0, "blocked_other": 0}
    done = 0
    with ThreadPoolExecutor(max_workers=workers) as ex:
        for host, status, ips in ex.map(classify, domains):
            out[host] = {"true_status": status, "ips": ips}
            counts[status] += 1
            done += 1
            if done % 500 == 0:
                print(f"  {done}/{len(domains)}: {counts}")
    json.dump(out, open(outp, "w"), indent=0)
    n = len(domains)
    print("\n=== cf_blocked DISAMBIGUATION ===")
    for k, v in counts.items():
        print(f"  {k:15} {v:6}  ({100*v/n:.1f}% of cf_blocked)")
    print(f"\nwrote {outp}")
    print("=> Only 'cf_fronted' is the genuine Cloudflare blind spot; 'dns_fail' is a normal")
    print("   scan outcome and must NOT be counted as Cloudflare-fronted.")

if __name__ == "__main__":
    main()
