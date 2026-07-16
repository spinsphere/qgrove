#!/bin/bash
# Autonomous, scientifically-correct end-to-end finisher. Unattended and idempotent.
#
#   1. wait for breadth-cron to report done (the watchdog drives it)
#   2. pull all breadth results from R2
#   3. DISAMBIGUATE `cf_blocked` -> dns_fail | cf_fronted | blocked_other using out-of-band
#      ground truth (local DNS + Cloudflare published ranges). The Worker returns the SAME
#      error for Cloudflare IPs and for non-resolving domains, so this step is REQUIRED for
#      the blind-spot figure to be correct at all. See NOTES.md §0.
#   4. fill ONLY the genuinely Cloudflare-fronted domains from this host, at a concurrency
#      proven not to induce timeouts (>=100 caused ~94% spurious timeouts -> survivorship bias)
#   5. aggregate with the ground-truth remap into the final dated results
set -o pipefail
cd REPO_ROOT || exit 1
B="https://qgrove-probe.g5ix.workers.dev"
UA="qgrove-research/0.1 (+https://spinsphere.xyz/qgrove)"
L=data/finisher.log
CONC=30           # empirically safe: 5/15/30 all give 0 induced timeouts; 100 does not
log() { echo "$(date -u +%H:%M:%S) finisher: $*" >> $L; }

log "started"

# --- 1. wait for breadth ---
while true; do
  s=$(curl -s -m 20 -H "user-agent: $UA" "$B/status?run_id=breadth-cron")
  if echo "$s" | grep -q '"done": *true'; then log "breadth-cron DONE"; break; fi
  log "waiting on breadth $(echo "$s" | grep -o '"progress": *"[^"]*"' | head -1)"
  sleep 300
done

# --- 2. pull breadth ---
log "fetching breadth results from R2"
python3 scripts/fetch_results.py breadth-cron data/breadth-cron.jsonl >> $L 2>&1
log "breadth rows: $(wc -l < data/breadth-cron.jsonl)"

# --- 3. disambiguate cf_blocked ---
python3 - <<'PY' >> $L 2>&1
import json
cf=set()
for fp in ["data/breadth-tranco.jsonl","data/breadth-cron.jsonl","data/cert-breadth.jsonl","data/depth-cron.jsonl"]:
    try:
        for l in open(fp):
            r=json.loads(l)
            if r.get("status")=="cf_blocked": cf.add(r["domain"])
    except FileNotFoundError: pass
open("data/cf-blocked.txt","w").write("\n".join(sorted(cf)))
print(f"cf_blocked to disambiguate: {len(cf)}")
PY
log "disambiguating $(wc -l < data/cf-blocked.txt) cf_blocked domains (DNS + CF ranges)"
python3 scripts/disambiguate_blocked.py data/cf-blocked.txt data/blocked-truth.json 40 >> $L 2>&1

# --- 4. local fill of ONLY the genuinely Cloudflare-fronted cohort ---
python3 - <<'PY' >> $L 2>&1
import json
t=json.load(open("data/blocked-truth.json"))
cf=[d for d,v in t.items() if v["true_status"]=="cf_fronted"]
open("data/cf-fronted.txt","w").write("\n".join(sorted(cf)))
print(f"genuinely cf_fronted (the real blind spot) to fill locally: {len(cf)}")
PY
log "local fill of $(wc -l < data/cf-fronted.txt) cf_fronted domains at concurrency $CONC"
node scripts/local_probe.mjs data/cf-fronted.txt data/cf-fill.jsonl $CONC --cert >> $L 2>&1
log "cf-fill rows: $(wc -l < data/cf-fill.jsonl)"

# --- 5. final aggregation with ground-truth remap ---
log "aggregating (with --blocked-truth)"
python3 scripts/aggregate.py --domains domains.csv --blocked-truth data/blocked-truth.json \
  --results 'data/breadth-tranco.jsonl' 'data/breadth-cron.jsonl' 'data/cert-breadth.jsonl' \
            'data/cf-fill.jsonl' 'data/depth-cron.jsonl' 'data/depth-enterprise.jsonl' \
            'data/depth-cdn.jsonl' 'data/depth-general.jsonl' \
  --out-dir results/2026-07-16 >> $L 2>&1
cp results/2026-07-16/summary.md summary.md
log "FINISHED — results/2026-07-16/ updated"
