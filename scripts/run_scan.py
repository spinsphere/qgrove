#!/usr/bin/env python3
"""qgrove orchestration driver.

Drives the deployed qgrove-probe Worker over HTTP, batching a domain list within free-tier
ceilings (<=50 external subrequests/invocation => 50 domains/batch TLS1.3, 25 when cert=1).
Each inbound HTTP call = 1 Worker invocation; 100k/day budget makes this comfortable.

Modes:
  breadth  -> probe every domain from the running edge colo (single vantage). cert probe on
              the depth subsample + a seeded random sample of the rest.
  depth    -> probe the depth subsample from each --region via Vantage DOs (multi-vantage),
              sharded so batches to one region run in parallel.

Resumable: completed batch keys are checkpointed to <out>.state; re-running skips them.
Output: appends one JSON object per (domain x vantage) to <out> (JSONL).
"""
import argparse, concurrent.futures as cf, csv, hashlib, json, os, random, sys, threading, time, urllib.request, urllib.parse

WORKER = os.environ.get("QGROVE_URL", "https://qgrove-probe.g5ix.workers.dev")
_write_lock = threading.Lock()
_state_lock = threading.Lock()

def post(path, params=None, body=None, timeout=90, retries=6):
    url = WORKER + path + ("?" + urllib.parse.urlencode(params) if params else "")
    data = json.dumps(body).encode() if body is not None else None
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, data=data, method="POST" if data else "GET",
                                         headers={"content-type": "application/json",
                                                  "user-agent": "qgrove-research/0.1 (+https://spinsphere.xyz/qgrove; abuse: simon@spinsphere.xyz)"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode())
        except Exception as e:
            last = e
            # exponential backoff + jitter, CAPPED at 15s (transient 503/429 recover fast;
            # long sleeps just stall the whole run).
            code = getattr(e, "code", None)
            base = 2.0 if code in (429, 503) else 1.0
            time.sleep(min(15.0, base * (2 ** attempt)) * (0.6 + 0.8 * random.random()))
    raise last

# Gentle startup ramp: stagger the first wave so we don't hit the edge with N cold
# connections in the same instant (which returns a transient 503 burst).
_ramp = {"n": 0}
def ramp_stagger(concurrency, pace=0.0):
    with _state_lock:
        i = _ramp["n"]; _ramp["n"] += 1
    if i < concurrency:
        time.sleep(i * 0.4)
    # global pacing: space out submissions to stay under the workers.dev rate limiter
    if pace > 0:
        with _state_lock:
            wait = _ramp.get("next", 0) - time.time()
            if wait < 0: wait = 0
            _ramp["next"] = time.time() + max(wait, 0) + pace
        time.sleep(wait)

def chunk(lst, n):
    for i in range(0, len(lst), n):
        yield lst[i:i + n]

def load_domains(path):
    rows = []
    with open(path, newline="") as f:
        for r in csv.DictReader(f):
            rows.append(r)
    return rows

def load_state(state_path):
    done = set()
    if os.path.exists(state_path):
        with open(state_path) as f:
            for line in f:
                done.add(line.strip())
    return done

def mark_done(state_path, key):
    with _state_lock:
        with open(state_path, "a") as f:
            f.write(key + "\n")

def write_rows(out, rows, extra):
    with _write_lock:
        with open(out, "a") as f:
            for row in rows:
                row.update(extra)
                f.write(json.dumps(row) + "\n")

def batch_key(run_id, tag, idx):
    return f"{run_id}:{tag}:{idx}"

def run_breadth(args):
    domains = load_domains(args.domains)
    if args.limit:
        domains = domains[:args.limit]
    # choose cert-probe subset: depth subsample + seeded random sample of the rest
    rng = random.Random(args.seed)
    cert_set, nocert_set = [], []
    for d in domains:
        in_sub = str(d.get("in_depth_subsample", "")).lower() in ("1", "true", "yes")
        if in_sub or rng.random() < args.cert_sample:
            cert_set.append(d["domain"])
        else:
            nocert_set.append(d["domain"])
    print(f"breadth: {len(domains)} domains | cert={len(cert_set)} (subsample+{args.cert_sample:.0%} sample) nocert={len(nocert_set)}")

    state = load_state(args.out + ".state")
    jobs = []  # (tag, idx, domains_list, cert)
    for i, b in enumerate(chunk(nocert_set, 50)):
        jobs.append(("b0", i, b, False))
    for i, b in enumerate(chunk(cert_set, 25)):
        jobs.append(("b1", i, b, True))
    jobs = [j for j in jobs if batch_key(args.run_id, j[0], j[1]) not in state]
    print(f"  {len(jobs)} batches to run ({len(state)} already done)")

    counts = {"rows": 0, "batches": 0}
    def do(job):
        tag, idx, doms, cert = job
        try:
            ramp_stagger(args.concurrency, args.pace)
            body = {"domains": doms, "cert": cert, "run_id": args.run_id, "pass": "breadth"}
            data = post("/scan", body=body)
            rows = data.get("rows", [])
            write_rows(args.out, rows, {})
            mark_done(args.out + ".state", batch_key(args.run_id, tag, idx))  # only checkpoint on success
            with _state_lock:
                counts["rows"] += len(rows); counts["batches"] += 1
                if counts["batches"] % 20 == 0:
                    print(f"    {counts['batches']}/{len(jobs)} batches, {counts['rows']} rows, colo={data.get('colo')}")
            return len(rows)
        except Exception as e:  # a failed batch must NOT kill the run; leave it un-checkpointed for re-run
            with _state_lock:
                counts.setdefault("failed", 0); counts["failed"] += 1
            with open(args.out + ".failures", "a") as f:
                f.write(f"{batch_key(args.run_id, tag, idx)}\t{e}\n")
            return 0

    with cf.ThreadPoolExecutor(max_workers=args.concurrency) as ex:
        list(ex.map(do, jobs))
    print(f"breadth done: {counts['batches']} batches, {counts['rows']} rows -> {args.out}")

def run_depth(args):
    domains = load_domains(args.domains)
    sub = [d["domain"] for d in domains
           if str(d.get("in_depth_subsample", "")).lower() in ("1", "true", "yes")]
    if args.limit:
        sub = sub[:args.limit]
    regions = args.regions.split(",")
    print(f"depth: {len(sub)} subsample domains x {len(regions)} regions = {len(sub)*len(regions)} domain-probes")

    state = load_state(args.out + ".state")
    bsize = 25 if args.cert else 50
    chunks = list(chunk(sub, bsize))
    # Interleave region-outer -> batch-outer: process batch i across ALL regions before batch i+1,
    # so the first domains get all vantages quickly and partial runs still yield full-vantage rows.
    jobs = []  # (region, idx, domains, shard)
    for i, b in enumerate(chunks):
        for ri, region in enumerate(regions):
            jobs.append((region, i, b, ri % 8))
    jobs = [j for j in jobs if batch_key(args.run_id, f"d-{j[0]}", j[1]) not in state]
    print(f"  {len(jobs)} depth batches to run ({len(state)} already done)")

    counts = {"rows": 0, "batches": 0}
    def do(job):
        region, idx, doms, shard = job
        try:
            ramp_stagger(args.concurrency, args.pace)
            body = {"domains": doms, "cert": args.cert, "run_id": args.run_id, "pass": "depth", "timeoutMs": args.timeout_ms}
            data = post("/scan-at", params={"region": region, "shard": shard}, body=body)
            rows = data.get("rows", [])
            write_rows(args.out, rows, {"region_hint": region})
            mark_done(args.out + ".state", batch_key(args.run_id, f"d-{region}", idx))
            with _state_lock:
                counts["rows"] += len(rows); counts["batches"] += 1
                if counts["batches"] % 10 == 0:
                    print(f"    {counts['batches']}/{len(jobs)} batches, {counts['rows']} rows, last colo={data.get('colo')}")
            return len(rows)
        except Exception as e:
            with _state_lock:
                counts.setdefault("failed", 0); counts["failed"] += 1
            with open(args.out + ".failures", "a") as f:
                f.write(f"{batch_key(args.run_id, f'd-{region}', idx)}\t{e}\n")
            return 0

    with cf.ThreadPoolExecutor(max_workers=args.concurrency) as ex:
        list(ex.map(do, jobs))
    print(f"depth done: {counts['batches']} batches, {counts['rows']} rows -> {args.out}")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["breadth", "depth"], required=True)
    ap.add_argument("--domains", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--run-id", dest="run_id", required=True)
    ap.add_argument("--concurrency", type=int, default=12)
    ap.add_argument("--cert-sample", dest="cert_sample", type=float, default=0.10)
    ap.add_argument("--cert", action="store_true", help="(depth) run TLS1.2 cert probe too")
    ap.add_argument("--regions", default="wnam,enam,weur,eeur,apac,apac-ne,oc,afr")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--pace", type=float, default=0.0, help="seconds between submissions (paced sequential mode)")
    ap.add_argument("--timeout-ms", dest="timeout_ms", type=int, default=10000, help="per-probe timeout in the worker")
    args = ap.parse_args()
    t0 = time.time()
    (run_breadth if args.mode == "breadth" else run_depth)(args)
    print(f"elapsed {time.time()-t0:.0f}s")

if __name__ == "__main__":
    main()
