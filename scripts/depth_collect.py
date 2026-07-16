#!/usr/bin/env python3
"""Standalone, single-threaded, interleaved depth collector (throttle-safe).
For each batch across ALL regions before advancing, so domains get all vantages early and a
partial run still yields full-vantage rows. Usage:
  depth_collect.py <out.jsonl> <limit> <pace_seconds> [regions_csv]"""
import sys, json, csv, time, urllib.request, urllib.parse

WORKER = "https://qgrove-probe.g5ix.workers.dev"
UA = "qgrove-research/0.1 (+https://spinsphere.xyz/qgrove; abuse: simon@spinsphere.xyz)"

def post_scan_at(region, shard, domains, timeout_ms=6000, retries=5):
    url = f"{WORKER}/scan-at?region={region}&shard={shard}"
    body = json.dumps({"domains": domains, "cert": False, "run_id": "depth-collect", "pass": "depth", "timeoutMs": timeout_ms}).encode()
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, data=body, method="POST",
                                         headers={"content-type": "application/json", "user-agent": UA})
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.loads(r.read().decode())
        except Exception as e:
            code = getattr(e, "code", None)
            if attempt == retries - 1:
                return {"_error": f"{code or ''} {e}"}
            time.sleep(min(12, (3 if code in (429, 503) else 1) * (2 ** attempt)))

def main():
    out = sys.argv[1]
    limit = int(sys.argv[2])
    pace = float(sys.argv[3])
    regions = (sys.argv[4] if len(sys.argv) > 4 else "wnam,enam,weur,eeur,apac,apac-ne,oc,afr").split(",")
    import os
    _sf=os.environ.get("SECTOR_FILTER")
    allsub = [r["domain"] for r in csv.DictReader(open("domains.csv")) if r["in_depth_subsample"] == "true" and (not _sf or r["sector"]==_sf)]
    # Strided sample across the WHOLE subsample so we cover both curated enterprise (origin-hosted,
    # typically no vantage variance) AND the Tranco/general portion (CDN-fronted, where geographic
    # variance actually appears). Uniform stride preserves the stratification.
    step = max(1, len(allsub) // limit)
    sub = allsub[::step][:limit]
    batches = [sub[i:i+50] for i in range(0, len(sub), 50)]
    total_calls = len(batches) * len(regions)
    print(f"depth_collect: {len(sub)} domains x {len(regions)} regions = {len(sub)*len(regions)} probes, {total_calls} calls, pace {pace}s", flush=True)
    done = 0; rows = 0; errs = 0
    with open(out, "w") as f:
        for bi, batch in enumerate(batches):
            for ri, region in enumerate(regions):
                data = post_scan_at(region, ri % 8, batch)
                done += 1
                if data.get("_error"):
                    errs += 1
                else:
                    for row in data.get("rows", []):
                        row["region_hint"] = region
                        f.write(json.dumps(row) + "\n")
                        rows += 1
                    f.flush()
                if done % 8 == 0:
                    print(f"  {done}/{total_calls} calls, {rows} rows, {errs} errs (batch {bi+1}/{len(batches)}, last colo {data.get('colo')})", flush=True)
                time.sleep(pace)
    print(f"DONE: {done} calls, {rows} rows, {errs} errs -> {out}", flush=True)

if __name__ == "__main__":
    main()
