#!/usr/bin/env python3
"""Drive the R2-backed queue via sequential /run-once calls, because the free-tier cron
scheduler fires unreliably. /run-once is a single request (throttle-safe when sequential) and
advances the same R2 cursor the cron uses, so this is resumable and cooperative. It drains
whatever runs are active (breadth-cron, then depth-cron) until all report idle.

Usage: drive_cron.py [pace_seconds]"""
import sys, json, time, urllib.request
import os as _os, sys as _sys
_sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
import dnsfix as _dnsfix
_dnsfix.pin("qgrove-probe.g5ix.workers.dev")   # bypass wedged systemd-resolved (NOTES.md §7)

WORKER = "https://qgrove-probe.g5ix.workers.dev"
UA = "qgrove-research/0.1 (+https://spinsphere.xyz/qgrove; abuse: simon@spinsphere.xyz)"

def get(path):
    req = urllib.request.Request(f"{WORKER}{path}", headers={"user-agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode())

def status(run="breadth-cron"):
    try:
        return get(f"/status?run_id={run}")
    except Exception:
        return None

def run_once(retries=4):
    for a in range(retries):
        try:
            req = urllib.request.Request(f"{WORKER}/run-once", headers={"user-agent": UA})
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.loads(r.read().decode())
        except Exception as e:
            code = getattr(e, "code", None)
            time.sleep(min(10, (2 if code in (429, 503) else 1) * (2 ** a)))
    return {"_error": True}

def main():
    pace = float(sys.argv[1]) if len(sys.argv) > 1 else 0.4
    processed = 0; calls = 0; idle_streak = 0; errs = 0
    stuck_cursor = None; stuck_count = 0   # detect a cursor that won't advance (poison batch)
    t0 = time.time()
    while True:
        d = run_once()
        calls += 1
        if d.get("_error"):
            errs += 1
            # A persistent failure usually means the batch at the current cursor is a poison
            # batch (all-dead domains -> too many pending sockets -> 1102). Detect a non-advancing
            # cursor and SKIP that batch so one bad batch can't stall the whole run.
            s = status()
            cur = s and s.get("cursor")
            if cur is not None and cur == stuck_cursor:
                stuck_count += 1
            else:
                stuck_cursor = cur; stuck_count = 1
            if stuck_count >= 4 and cur is not None:
                try:
                    r = get(f"/control?run_id=breadth-cron&skip=10")
                    print(f"  SKIPPED poison batch at cursor {r.get('from')} -> {r.get('cursor')} ({r.get('skipped')} domains marked skipped_resource_limit)", flush=True)
                    stuck_count = 0; errs = 0
                except Exception as e:
                    print(f"  skip failed: {e}", flush=True)
                continue
            if errs > 40:
                print("too many consecutive errors; stopping", flush=True); break
            time.sleep(3); continue
        errs = 0; stuck_cursor = None; stuck_count = 0
        if d.get("idle"):
            idle_streak += 1
            if idle_streak >= 3:
                print(f"all runs idle -> DONE. {processed} processed in {calls} calls, {time.time()-t0:.0f}s", flush=True)
                break
            time.sleep(2); continue
        idle_streak = 0
        processed += d.get("processed", 0)
        if calls % 25 == 0:
            rate = processed / max(time.time()-t0, 1) * 60
            print(f"  {calls} calls, {processed} processed, ~{rate:.0f}/min, run={d.get('run_id')} cursor={d.get('cursor')} region={d.get('region','')}", flush=True)
        time.sleep(pace)
    print(f"driver exit: {processed} processed, {calls} calls", flush=True)

if __name__ == "__main__":
    main()
