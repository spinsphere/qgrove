#!/usr/bin/env python3
"""Intra-vantage repeat-probe control.

Separates load-balancer flapping from genuine geographic variance: re-probes each domain N
times from the SAME vantage. If a domain's group is stable within each colo but differs
between colos, that is real geographic variance; if it varies within a colo, it is a
heterogeneous origin/edge pool (LB flap) and must not be counted as geographic.

Usage: repeat_control.py <domain[,domain...]> [reps] [regions_csv]
Example: repeat_control.py imf.org,thefp.com,cookieconfirm.com 6 weur,oc
"""
import sys, json, time, collections, urllib.request

W = "https://qgrove-probe.g5ix.workers.dev"
UA = {"user-agent": "qgrove-research/0.1 (+https://spinsphere.xyz/qgrove)", "content-type": "application/json"}

def main():
    doms = sys.argv[1].split(",")
    reps = int(sys.argv[2]) if len(sys.argv) > 2 else 6
    regions = (sys.argv[3] if len(sys.argv) > 3 else "weur,oc").split(",")
    res = collections.defaultdict(lambda: collections.defaultdict(list))
    for region in regions:
        for _ in range(reps):
            body = json.dumps({"domains": doms, "cert": False, "timeoutMs": 7000}).encode()
            req = urllib.request.Request(f"{W}/scan-at?region={region}&shard=0", data=body, method="POST", headers=UA)
            try:
                with urllib.request.urlopen(req, timeout=60) as r:
                    d = json.loads(r.read().decode())
                    for row in d.get("rows", []):
                        if row["status"] in ("ok", "ok_hrr") and row.get("key_exchange_group"):
                            res[row["domain"]][f"{region}/{d.get('colo')}"].append(row["key_exchange_group"])
            except Exception as e:
                print(f"  err {region}: {getattr(e,'code','?')}", flush=True)
            time.sleep(1)
    print(f"=== INTRA-VANTAGE REPEAT CONTROL ({reps} probes per domain per vantage) ===")
    for dom in doms:
        seen_per_colo = {}
        for van, groups in res[dom].items():
            uniq = sorted(set(groups))
            seen_per_colo[van] = uniq
            verdict = "STABLE" if len(uniq) == 1 else "FLAPPING (within-colo variance)"
            print(f"{dom:22} {van:14} {len(groups)} probes -> {uniq}  {verdict}")
        stable = all(len(v) == 1 for v in seen_per_colo.values())
        across = {v[0] for v in seen_per_colo.values() if len(v) == 1}
        if stable and len(across) > 1:
            print(f"  => {dom}: REAL GEOGRAPHIC VARIANCE (stable within each colo, differs between)")
        elif stable:
            print(f"  => {dom}: no variance (stable and identical across colos)")
        else:
            print(f"  => {dom}: LOAD-BALANCER FLAP (not geographic)")

if __name__ == "__main__":
    main()
