#!/usr/bin/env bash
# Recover a wedged explorer projection: the cursor stops advancing while the chain tip runs.
# Stop the relay, backfill (cursor, tip+margin) from the block store, restart, verify lag.
#   DRY_RUN=1 ./explorer-recover.sh      plan only
# Env: API CONTAINER DATA NETWORK IMAGE DB EXPLORER THRESHOLD RUN_UID MARKER LOG ALERT
set -uo pipefail
API=${API:-http://127.0.0.1:3050}
CONTAINER=${CONTAINER:-gerolamo-preprod-relay}
DATA=${DATA:-/home/don/gerolamo/preprod/relay}
NETWORK=${NETWORK:-preprod}
IMAGE=${IMAGE:-gerolamo:preprod}
DB=${DB:-preprod.db}
EXPLORER=${EXPLORER:-preprod.explorer.db}
THRESHOLD=${THRESHOLD:-5000}
RUN_UID=${RUN_UID:-1000}
MARKER=${MARKER:-/home/don/gerolamo/node/.maintenance}
LOG=${LOG:-/home/don/gerolamo/logs/explorer-recover.log}
ALERT=${ALERT:-/home/don/gerolamo/logs/alerts.log}
DRY=${DRY_RUN:-0}

log() { echo "$(date -u +%FT%TZ) $*" | tee -a "$LOG"; }
mkdir -p "$(dirname "$LOG")" "$(dirname "$ALERT")"

exec 9>"$DATA/.explorer-recover.lock" || { log "cannot open lock"; exit 1; }
flock -n 9 || { log "another recovery holds the lock"; exit 0; }

st=$(curl -s --max-time 8 "$API/api/v0/gerolamo/status") || { log "status unreachable at $API"; exit 2; }
read -r tip cursor lag < <(printf '%s' "$st" | python3 -c 'import json,sys;d=json.load(sys.stdin);print(d["tip"]["slot"],d["index"]["mb_cursor_slot"],d["index"]["lag_slots"])' 2>/dev/null) || { log "status parse failed"; exit 2; }
log "tip=$tip cursor=$cursor lag=$lag threshold=$THRESHOLD"

if [ "${lag:-0}" -le "$THRESHOLD" ] 2>/dev/null; then log "no recovery needed (lag $lag)"; exit 0; fi
if [ "$DRY" = "1" ]; then log "DRY RUN: would stop $CONTAINER and backfill slots ($cursor, $((tip+600)))"; exit 0; fi

touch "$MARKER"
trap 'rm -f "$MARKER"' EXIT

log "stopping $CONTAINER"
docker stop "$CONTAINER" >/dev/null || { log "docker stop failed"; exit 3; }

TO=$((tip + 600))
log "backfilling slots ($cursor, $TO) from $DATA"
docker run --rm --user "$RUN_UID:$RUN_UID" -v "$DATA":/data -w /app --entrypoint bun "$IMAGE" \
  scripts/explorer-backfill.ts --db "/data/$DB" --from "$cursor" --to "$TO" --network "$NETWORK" \
  --blocks /data/db --explorer "/data/$EXPLORER" --apply --port 3030 >>"$LOG" 2>&1
rc=$?
if [ "$rc" -ne 0 ]; then
  log "backfill failed rc=$rc; restarting $CONTAINER anyway"
  docker start "$CONTAINER" >/dev/null
  echo "ALERT explorer recovery backfill failed rc=$rc" >>"$ALERT"
  exit 4
fi

log "starting $CONTAINER"
docker start "$CONTAINER" >/dev/null || { log "docker start failed"; exit 5; }

for _ in $(seq 1 12); do
  sleep 5
  lag2=$(curl -s --max-time 5 "$API/api/v0/gerolamo/status" | python3 -c 'import json,sys;print(json.load(sys.stdin)["index"]["lag_slots"])' 2>/dev/null)
  if [ -n "${lag2:-}" ] && [ "$lag2" -le "$THRESHOLD" ] 2>/dev/null; then log "recovered: lag $lag2"; exit 0; fi
done
log "still lagging after recovery"
echo "ALERT explorer recovery did not clear the lag" >>"$ALERT"
exit 6
