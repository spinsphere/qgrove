#!/usr/bin/env python3
"""Rigorously verify that a Cloudflare Worker cannot raw-socket-probe Cloudflare-fronted
hosts. Resolve+classify each domain against Cloudflare's published IP ranges locally, probe
the same set from the deployed worker, and cross-tabulate cf_fronted vs. probe status."""
import ipaddress, json, socket, sys, urllib.request

WORKER = "https://qgrove-probe.g5ix.workers.dev/"

def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 qgrove-research"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode()

def cf_networks():
    nets = []
    for u in ("https://www.cloudflare.com/ips-v4/", "https://www.cloudflare.com/ips-v6/"):
        for line in fetch(u).split():
            line = line.strip()
            if "/" in line:
                try: nets.append(ipaddress.ip_network(line))
                except ValueError: pass
    return nets

def resolve(host):
    ips = set()
    try:
        for fam, *_ , sa in socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP):
            ips.add(sa[0])
    except Exception as e:
        return [], str(e)
    return sorted(ips), None

def is_cf(ips, nets):
    for ip in ips:
        a = ipaddress.ip_address(ip)
        if any(a in n for n in nets):
            return True
    return False

TARGETS = [
    # expected Cloudflare-fronted
    "cloudflare.com","discord.com","medium.com","gitlab.com","patreon.com",
    "digitalocean.com","hackerone.com","upwork.com","canva.com","udemy.com",
    # expected NOT Cloudflare
    "www.google.com","github.com","www.microsoft.com","www.apple.com","amazon.com",
    "wikipedia.org","fastly.com","www.akamai.com","www.bankofamerica.com","dnb.no",
    # literal IPs (controls): 1.1.1.1 = Cloudflare DNS, 104.16/12 = Cloudflare edge
    "1.1.1.1","104.16.132.229",
]

def main():
    nets = cf_networks()
    print(f"loaded {len(nets)} Cloudflare CIDR ranges\n")
    preds = {}
    for t in TARGETS:
        ips, err = resolve(t)
        cf = is_cf(ips, nets) if ips else None
        preds[t] = {"ips": ips[:3], "cf_fronted": cf, "resolve_err": err}

    # Probe the same set from the deployed worker
    q = ",".join(TARGETS)
    data = json.loads(fetch(f"{WORKER}?targets={urllib.parse.quote(q)}&conc=6"))
    status = {r["host"]: r for r in data["results"]}

    print(f"worker colo: {data['edge']['colo']} ({data['edge']['country']})\n")
    print(f"{'domain':26} {'local_cf?':10} {'worker_status':14} {'group_or_err':22}")
    print("-"*76)
    agree = disagree = 0
    for t in TARGETS:
        p = preds[t]; r = status.get(t, {})
        cfp = {True:"CF", False:"non-CF", None:"?"}[p["cf_fronted"]]
        st = r.get("status","?")
        detail = r.get("key_exchange_group") or (r.get("error","")[:22])
        # expectation: CF-fronted -> cf_blocked ; non-CF -> ok/ok_hrr/other-non-block
        blocked = st == "cf_blocked"
        if p["cf_fronted"] is True and blocked: agree += 1; mark="OK"
        elif p["cf_fronted"] is False and not blocked: agree += 1; mark="OK"
        elif p["cf_fronted"] is None: mark="-"
        else: disagree += 1; mark="!!MISMATCH"
        print(f"{t:26} {cfp:10} {st:14} {str(detail):22} {mark}")
    print("-"*76)
    print(f"agreements: {agree}  mismatches: {disagree}")

if __name__ == "__main__":
    import urllib.parse
    main()
