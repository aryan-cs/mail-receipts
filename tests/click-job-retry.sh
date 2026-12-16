#!/bin/bash
# Regression: the first eligible click must create a click alert job and
# attempt delivery immediately (recordClick calls deliverDue for that job).
# Locally there is no Resend key, so the attempt fails definitively (401):
# the job must return to pending at 1 attempt with its uncertain flag
# cleared, and a later scheduled pass must retry it exactly once more.
# Local only: resets local D1 rows and starts wrangler dev on 8799; the
# redirect goes to example.com and no real mail is sent.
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
SETUP=$(python3 "$ROOT/tests/click-job-retry.py" setup) || exit 1
ID=$(echo "$SETUP" | python3 -c "import json,sys; print(json.load(sys.stdin)['id'])")
LINK=$(echo "$SETUP" | python3 -c "import json,sys; print(json.load(sys.stdin)['link'])")
CLICK=$(python3 "$ROOT/tests/click-job-retry.py" click "$LINK") || exit 1
echo "click: $CLICK"
npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --json --command "SELECT j.message_id, j.kind, j.status, j.attempts, j.uncertain_since, j.last_error FROM notification_jobs j WHERE j.message_id='$ID';" 2>/dev/null | python3 "$ROOT/tests/click-job-retry.py" immediate "$ID" || exit 1
npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --command "UPDATE notification_jobs SET next_attempt_at='2000-01-01T00:00:00.000Z' WHERE kind='click' AND message_id='$ID';" > /dev/null 2>&1
curl -s -o /dev/null http://127.0.0.1:8799/cdn-cgi/local/scheduled
sleep 3
npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --json --command "SELECT j.message_id, j.kind, j.status, j.attempts, j.uncertain_since, j.last_error FROM notification_jobs j WHERE j.message_id='$ID';" 2>/dev/null | python3 "$ROOT/tests/click-job-retry.py" final "$ID"
