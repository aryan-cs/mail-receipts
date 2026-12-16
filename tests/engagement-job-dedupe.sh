#!/bin/bash
# Regression: repeated eligible engagement must not duplicate alert jobs.
# Two pixel fetches create exactly one open job and two redirect fetches
# create exactly one click job (deterministic job ids with INSERT OR
# IGNORE), each attempted once immediately. Because the local attempts
# fail definitively (401, no Resend key), the jobs return to pending with
# a future retry time, so the second engagement does not re-attempt them.
# The opens also cancel all three pending reminder jobs. Local only:
# resets local D1 rows and starts wrangler dev on 8799; no real mail sent.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/worker" || exit 2
cleanup() { kill $SRVPID 2>/dev/null; pkill -f "wrangler dev --local --port 8799" 2>/dev/null; }
npx wrangler d1 migrations apply mail-tracker --local --config wrangler.jsonc > /dev/null 2>&1
npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --command "DELETE FROM settings; DELETE FROM notification_jobs; DELETE FROM open_events; DELETE FROM clicks; DELETE FROM links; DELETE FROM messages;" > /dev/null 2>&1
nohup npx wrangler dev --local --port 8799 --var API_TOKEN:test-token-local --var ALERT_TO:owner@example.com > /dev/null 2>&1 &
SRVPID=$!
trap cleanup EXIT
for i in $(seq 1 30); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8799/api/settings || true)
  if [ "$CODE" != "000" ]; then break; fi
  sleep 2
done
SETUP=$(python3 "$ROOT/tests/engagement-job-dedupe.py" setup) || exit 1
ID=$(echo "$SETUP" | python3 -c "import json,sys; print(json.load(sys.stdin)['id'])")
LINK=$(echo "$SETUP" | python3 -c "import json,sys; print(json.load(sys.stdin)['linkId'])")
python3 "$ROOT/tests/engagement-job-dedupe.py" pixel "$ID" || exit 1
sleep 3
python3 "$ROOT/tests/engagement-job-dedupe.py" pixel "$ID" || exit 1
sleep 3
python3 "$ROOT/tests/engagement-job-dedupe.py" click "$LINK" || exit 1
sleep 3
python3 "$ROOT/tests/engagement-job-dedupe.py" click "$LINK" || exit 1
sleep 3
npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --json --command "SELECT j.kind, j.status, j.attempts, m.open_count FROM notification_jobs j JOIN messages m ON m.id=j.message_id WHERE j.message_id='$ID' ORDER BY j.kind;" 2>/dev/null | python3 "$ROOT/tests/engagement-job-dedupe.py" check
