#!/bin/bash
# Regression: one scheduled pass must claim at most 50 due jobs. Fifty five
# due reminder24 jobs are parked with an uncertain_since 24 hours in the
# past, so a claimed job fails terminally without a provider call. After one
# local scheduled pass exactly 50 must be failed and 5 must still be pending
# and untouched. Local only: resets local D1 rows and starts wrangler dev on
# 8799; claimed jobs never reach the provider, so no mail is sent.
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
SETUP=$(python3 "$ROOT/tests/deliver-batch-limit.py" setup) || exit 1
IDLIST=$(printf '%s' "$SETUP" | python3 -c 'import json,sys; ids=json.load(sys.stdin)["ids"]; print(",".join("\x27"+x+"\x27" for x in ids))')
UNC=$(python3 -c 'import time; print(time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time()-24*3600)))')
npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --command "UPDATE notification_jobs SET attempts=1, uncertain_since='$UNC' WHERE kind='reminder24' AND message_id IN ($IDLIST);" > /dev/null 2>&1
curl -s -o /dev/null http://127.0.0.1:8799/cdn-cgi/local/scheduled
sleep 3
npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --json --command "SELECT message_id, kind, status, attempts, last_error, uncertain_since FROM notification_jobs WHERE kind='reminder24' AND message_id IN ($IDLIST) ORDER BY message_id;" 2>/dev/null | python3 "$ROOT/tests/deliver-batch-limit.py" check "$UNC"
