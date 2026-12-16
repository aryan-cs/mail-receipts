#!/bin/bash
# Regression: failed delivery attempts must back off exponentially
# (2, 4, ... minutes) and cap at 60 minutes. Four due reminder24 jobs are
# parked at attempts 0, 1, 5, and 6 so one local pass lands them at 1, 2, 6,
# and 7 attempts; their next_attempt_at deltas must be about 2, 4, 60, and
# 60 minutes (the cap, not 64 or 128). Local only: resets local D1 rows,
# starts wrangler dev on 8799 without a Resend key (attempts get a local
# 401; no real mail is sent).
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
SETUP=$(python3 "$ROOT/tests/reminder-backoff.py" setup) || exit 1
IDA1=$(echo "$SETUP" | python3 -c "import json,sys; print(json.load(sys.stdin)['A1']['id'])")
IDA2=$(echo "$SETUP" | python3 -c "import json,sys; print(json.load(sys.stdin)['A2']['id'])")
IDA6=$(echo "$SETUP" | python3 -c "import json,sys; print(json.load(sys.stdin)['A6']['id'])")
IDA7=$(echo "$SETUP" | python3 -c "import json,sys; print(json.load(sys.stdin)['A7']['id'])")
npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --command "UPDATE notification_jobs SET attempts=1 WHERE kind='reminder24' AND message_id='$IDA2'; UPDATE notification_jobs SET attempts=5 WHERE kind='reminder24' AND message_id='$IDA6'; UPDATE notification_jobs SET attempts=6 WHERE kind='reminder24' AND message_id='$IDA7';" > /dev/null 2>&1
curl -s -o /dev/null http://127.0.0.1:8799/cdn-cgi/local/scheduled
sleep 4
npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --json --command "SELECT j.message_id, j.kind, j.status, j.attempts, j.next_attempt_at FROM notification_jobs j WHERE j.message_id IN ('$IDA1','$IDA2','$IDA6','$IDA7') ORDER BY j.message_id, j.kind;" 2>/dev/null | python3 "$ROOT/tests/reminder-backoff.py" check "$IDA1" "$IDA2" "$IDA6" "$IDA7"
