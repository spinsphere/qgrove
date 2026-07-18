#!/bin/bash
# Autonomous, scientifically-correct end-to-end finisher. Unattended, idempotent, resumable.
#
#   1. wait for breadth-cron to report done (the watchdog drives it)
#   2. pull all breadth results from R2
#   3. list every `cf_blocked` domain (an AMBIGUOUS Worker status — it conflates
#      Cloudflare-fronted hosts with domains that do not resolve; see NOTES.md §0)
#   4. probe them all from this host. local_probe.mjs resolves via c-ares with a bounded
#      timeout and emits per-row `blocked_truth` (dns_fail | cf_fronted | blocked_other),
#      so this single pass BOTH disambiguates the status AND fills the genuine blind spot.
#      Concurrency 20: >=100 induced ~94% spurious timeouts -> survivorship bias (NOTES.md §7).
#      We deliberately do NOT run disambiguate_blocked.py: its bulk getaddrinfo lookups wedged
#      the local resolver, which then manufactured fake timeouts.
#   5. aggregate everything with the ground-truth remap into the final dated results
set -o pipefail
cd "$(dirname "$0")/.." || exit 1   # repo root, wherever this is checked out
B="https://qgrove-probe.g5ix.workers.dev"
UA="qgrove-research/0.1 (+https://spinsphere.xyz/qgrove)"
L=data/finisher.log
CONC=20
log() { echo "$(date -u +%H:%M:%S) finisher: $*" >> $L; }

log "started"

# --- 1. wait for breadth ---
while true; do
  s=$(curl -s -m 20 -H "user-agent: $UA" "$B/status?run_id=breadth-cron")
  if echo "$s" | grep -q '"done": *true'; then log "breadth-cron DONE"; break; fi
  log "waiting on breadth $(echo "$s" | grep -o '"progress": *"[^"]*"' | head -1)"
  sleep 300
done

# --- 2. pull breadth results ---
log "fetching breadth results from R2"
python3 scripts/fetch_results.py breadth-cron data/breadth-cron.jsonl >> $L 2>&1
log "breadth rows: $(wc -l < data/breadth-cron.jsonl)"

# --- 3. list ambiguous cf_blocked domains ---
python3 - >> $L 2>&1 <<'PYEOF'
import json
cf=set()
for fp in ["data/breadth-tranco.jsonl","data/breadth-cron.jsonl","data/cert-breadth.jsonl","data/depth-cron.jsonl"]:
    try:
        for l in open(fp):
            r=json.loads(l)
            if r.get("status")=="cf_blocked": cf.add(r["domain"])
    except FileNotFoundError: pass
open("data/cf-blocked.txt","w").write("\n".join(sorted(cf)))
print(f"cf_blocked (ambiguous) to disambiguate+fill: {len(cf)}")
PYEOF

# --- 4. one local pass: disambiguates AND fills ---
log "local fill of $(wc -l < data/cf-blocked.txt) cf_blocked domains at concurrency $CONC"
node scripts/local_probe.mjs data/cf-blocked.txt data/cf-fill.jsonl $CONC --cert >> $L 2>&1
log "cf-fill rows: $(wc -l < data/cf-fill.jsonl)"

# derive the ground-truth map from the fill rows themselves (no extra DNS)
python3 - >> $L 2>&1 <<'PYEOF'
import json, collections
t={}
for l in open("data/cf-fill.jsonl"):
    r=json.loads(l)
    bt=r.get("blocked_truth")
    if bt and bt!="unknown":
        t[r["domain"]]={"true_status":bt,"ips":[r["remote_ip"]] if r.get("remote_ip") else []}
json.dump(t,open("data/blocked-truth.json","w"),indent=0)
print("blocked_truth derived from fill:",dict(collections.Counter(v["true_status"] for v in t.values())))
PYEOF

# --- 5. final aggregation with ground-truth remap ---
log "aggregating (with --blocked-truth)"
python3 scripts/aggregate.py --domains domains.csv --blocked-truth data/blocked-truth.json \
  --results 'data/breadth-tranco.jsonl' 'data/breadth-cron.jsonl' 'data/cert-breadth.jsonl' \
            'data/cf-fill.jsonl' 'data/depth-cron.jsonl' 'data/depth-enterprise.jsonl' \
            'data/depth-cdn.jsonl' 'data/depth-general.jsonl' \
  --out-dir results/2026-07-16 >> $L 2>&1
cp results/2026-07-16/summary.md summary.md
log "FINISHED — results/2026-07-16/ updated"
