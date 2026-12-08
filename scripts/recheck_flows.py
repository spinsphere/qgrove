#!/usr/bin/env python3
"""Control for the matched-pair flows: re-probe a sample of switchers several times.

A domain that really changed should give its December answer every time. A load-balanced mix of
old and new servers will not. Usage: recheck_flows.py flows.json out.json [sample] [repeats]
"""
import collections, json, os, random, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dnsfix
from run_pass import HOST, call

dnsfix.pin(HOST)
flows = json.load(open(sys.argv[1]))
sample = int(sys.argv[3]) if len(sys.argv) > 3 else 300
repeats = int(sys.argv[4]) if len(sys.argv) > 4 else 5
out = {}
for name, domains in flows.items():
    pick = random.Random(42).sample(domains, min(sample, len(domains)))
    seen = collections.defaultdict(list)
    for _ in range(repeats):
        for i in range(0, len(pick), 50):
            body = {"domains": pick[i:i + 50], "cert": False, "run_id": "recheck-2026-12", "pass": "recheck",
                    "timeoutMs": 7000}
            try:
                for r in call("/scan", body, tries=4)["rows"]:
                    g = r.get("key_exchange_group")
                    if r["status"] in ("ok", "ok_hrr") and g:
                        seen[r["domain"]].append("MLKEM" in g)
            except RuntimeError as e:
                print("batch failed:", e, flush=True)
            time.sleep(0.5)
    new_is_hybrid = name == "c2h_edge"
    verdict = collections.Counter()
    for d in pick:
        v = seen.get(d, [])
        if len(v) < 3:
            verdict["too few answers"] += 1
        elif all(x == new_is_hybrid for x in v):
            verdict["consistently December answer"] += 1
        elif all(x != new_is_hybrid for x in v):
            verdict["consistently July answer"] += 1
        else:
            verdict["mixed"] += 1
    out[name] = {"population": len(domains), "sampled": len(pick), "repeats": repeats, "verdict": verdict}
    print(name, out[name], flush=True)
json.dump(out, open(sys.argv[2], "w"), indent=1)
