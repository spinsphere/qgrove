#!/bin/bash
# Self-healing supervisor for the queue driver. Restarts drive_cron.py whenever it exits,
# until BOTH runs report done. Survives driver crashes and throttle-escalation stalls.
cd "$(dirname "$0")/.." || exit 1   # repo root, wherever this is checked out
B="https://qgrove-probe.g5ix.workers.dev"
UA="qgrove-research/0.1 (+https://spinsphere.xyz/qgrove)"
log() { echo "$(date -u +%H:%M:%S) watchdog: $*" >> data/watchdog.log; }
done_run() { curl -s -m 15 -H "user-agent: $UA" "$B/status?run_id=$1" | grep -q '"done": *true'; }

log "started"
restarts=0
while true; do
  if done_run depth-cron && done_run breadth-cron; then
    log "both runs done -> exiting"; break
  fi
  log "starting driver (restart #$restarts)"
  python3 -u scripts/drive_cron.py 0.4 >> data/drive_cron.log 2>&1
  code=$?
  restarts=$((restarts+1))
  log "driver exited (code $code); will re-check and restart if not done"
  sleep 10   # avoid a tight restart loop if the driver dies immediately
done
log "supervisor finished after $restarts driver run(s)"
