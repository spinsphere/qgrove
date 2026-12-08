#!/usr/bin/env python3
"""Resumable single-session driver for one measurement pass.

Same Worker code and probe settings as the July cron-driven run (batch of 50 TLS 1.3 probes,
6 sockets in flight, 7 s timeout), but batches are posted straight to /scan and /scan-at and the
rows are appended to a local JSONL file. A batch that keeps failing (Worker resource limits) is
bisected; only a fragment of <=3 domains that still fails is recorded as skipped_resource_limit.

Usage:
  run_pass.py breadth --run-id breadth-2026-12 --out data/dec/breadth.jsonl
  run_pass.py depth   --run-id depth-2026-12   --out data/dec/depth.jsonl
  run_pass.py cert    --run-id cert-2026-12    --out data/dec/cert.jsonl

cert = TLS 1.2 certificate probe from the edge on the depth subsample plus a seeded 10% sample
of the remaining list (seed 42).
"""
import argparse, concurrent.futures as cf, csv, json, os, random, sys, threading, time, urllib.error, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dnsfix

HOST = "qgrove-probe.g5ix.workers.dev"
UA = "qgrove-research/0.1"
REGIONS = ["wnam", "enam", "weur", "eeur", "apac", "apac-ne", "oc", "afr"]
lock = threading.Lock()


def call(path, body, tries):
    last = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(f"https://{HOST}{path}", data=json.dumps(body).encode(),
                                         headers={"content-type": "application/json", "user-agent": UA})
            with urllib.request.urlopen(req, timeout=150) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code} {e.read()[:120]!r}"
        except Exception as e:
            last = repr(e)
        time.sleep(min(20, 2 ** attempt) * (0.6 + 0.8 * random.random()))
    raise RuntimeError(last)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["breadth", "depth", "cert"])
    ap.add_argument("--run-id", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--domains", default=os.path.join(HERE, "..", "domains.csv"))
    ap.add_argument("--concurrency", type=int, default=4)
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    dnsfix.pin(HOST)
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)

    with open(a.domains, newline="") as f:
        rows = list(csv.DictReader(f))
    if a.mode == "breadth":
        names, size, regions = [d["domain"] for d in rows], 50, [None]
    elif a.mode == "depth":
        names, size, regions = [d["domain"] for d in rows if d["in_depth_subsample"] == "true"], 50, REGIONS
    else:
        rng = random.Random(42)
        names = [d["domain"] for d in rows if d["in_depth_subsample"] == "true" or rng.random() < 0.10]
        size, regions = 25, [None]
    if a.limit:
        names = names[:a.limit]

    statefile = a.out + ".state"
    done = set(open(statefile).read().split()) if os.path.exists(statefile) else set()
    jobs = []
    for i in range(0, len(names), size):
        for region in regions:
            key = f"{region or 'x'}:{i}"
            if key not in done:
                jobs.append((key, region, names[i:i + size]))
    print(f"{a.mode}: {len(names)} domains, {len(jobs)} batches to run ({len(done)} done)", flush=True)

    pas = {"breadth": "breadth", "depth": "depth", "cert": "cert-sample"}[a.mode]

    def probe(region, doms):
        body = {"domains": doms, "cert": a.mode == "cert", "run_id": a.run_id, "pass": pas, "timeoutMs": 7000}
        path = f"/scan-at?region={region}&shard=0" if region else "/scan"
        try:
            got = call(path, body, tries=1 if len(doms) > 12 else 3).get("rows") or []
            if len(got) != len(doms):
                raise RuntimeError(f"short response {len(got)}/{len(doms)}")
        except RuntimeError as e:
            print(f"  batch of {len(doms)} failed ({region}): {e}", flush=True)
            if len(doms) > 3:
                h = len(doms) // 2
                return probe(region, doms[:h]) + probe(region, doms[h:])
            if "HTTP 503" not in str(e):
                raise  # network trouble, not a poison batch: leave it for a re-run
            got = [{"domain": d, "status": "skipped_resource_limit", "run_id": a.run_id, "pass": pas,
                    "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())} for d in doms]
        if region:
            for r in got:
                r["region_hint"] = region
        return got

    n = failed = 0
    t0 = time.time()

    def do(job):
        nonlocal n, failed
        key, region, doms = job
        try:
            got = probe(region, doms)
        except Exception as e:
            with lock:
                failed += 1
            print(f"  gave up on {key}: {e}", flush=True)
            return
        with lock:
            with open(a.out, "a") as f:
                f.write("".join(json.dumps(r) + "\n" for r in got))
            with open(statefile, "a") as f:
                f.write(key + "\n")
            n += 1
            if n % 50 == 0:
                el = time.time() - t0
                print(f"  {n}/{len(jobs)} batches, {el:.0f}s, eta {el / n * (len(jobs) - n) / 60:.0f} min", flush=True)

    with cf.ThreadPoolExecutor(max_workers=a.concurrency) as ex:
        list(ex.map(do, jobs))
    print(f"FINISHED {a.mode}: {n} batches ok, {failed} failed, {time.time() - t0:.0f}s", flush=True)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
