#!/usr/bin/env python3
"""Pull a cron run's raw results out of R2 via the Worker's paginated /export endpoint.
Usage: fetch_results.py <run_id> <out.jsonl>"""
import sys, urllib.request, urllib.parse, json
import os as _os, sys as _sys
_sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
import dnsfix as _dnsfix
_dnsfix.pin("qgrove-probe.g5ix.workers.dev")   # bypass wedged systemd-resolved (NOTES.md §7)

WORKER = "https://qgrove-probe.g5ix.workers.dev"
UA = {"user-agent": "qgrove-research/0.1 (+https://spinsphere.xyz/qgrove)"}

def main():
    run_id, out = sys.argv[1], sys.argv[2]
    cursor = ""
    total = 0
    with open(out, "w") as f:
        while True:
            q = {"run_id": run_id, "limit": "25"}
            if cursor:
                q["cursor"] = cursor
            req = urllib.request.Request(f"{WORKER}/export?{urllib.parse.urlencode(q)}", headers=UA)
            with urllib.request.urlopen(req, timeout=120) as r:
                body = r.read().decode()
                trunc = r.headers.get("x-qgrove-truncated") == "true"
                cursor = r.headers.get("x-qgrove-cursor", "")
                cnt = r.headers.get("x-qgrove-count", "0")
            for line in body.splitlines():
                line = line.strip()
                if line:
                    f.write(line + "\n")
                    total += 1
            print(f"  fetched {cnt} objects ({total} rows total), truncated={trunc}")
            if not trunc or not cursor:
                break
    print(f"wrote {total} rows -> {out}")

if __name__ == "__main__":
    main()
