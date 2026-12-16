#!/bin/bash
# Regression: a click recorded after a reminder job is claimed for
# processing must still cancel that reminder. Clicks set no first_open_at,
# so deliverDue rechecks the click count. Local only: resets local D1 rows,
# starts wrangler dev on 8799 without a Resend key (the control job gets a
# local 401 and returns to pending; no real mail is sent).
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
SETUP=$(python3 "$ROOT/tests/reminder-click-race.py" setup) || exit 1
ID1=$(echo "$SETUP" | python3 -c "import json,sys; print(json.load(sys.stdin)['YEAR']['id'])")
LINK1=$(echo "$SETUP" | python3 -c "import json,sys; print(json.load(sys.stdin)['YEAR']['link'])")
ID2=$(echo "$SETUP" | python3 -c "import json,sys; print(json.load(sys.stdin)['CTL']['id'])")
npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --command "UPDATE notification_jobs SET status='processing', locked_until='2000-01-01T00:00:00.000Z' WHERE kind='reminder24' AND message_id IN ('$ID1','$ID2');" > /dev/null 2>&1
CLICK=$(python3 "$ROOT/tests/reminder-click-race.py" click "$LINK1") || exit 1
echo "click: $CLICK"
for i in 1 2 3 4 5 6 7 8 9 10; do
  N=$(npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --json --command "SELECT COUNT(*) AS n FROM clicks WHERE message_id='$ID1';" 2>/dev/null | python3 -c "import json,sys; print(json.load(sys.stdin)[0]['results'][0]['n'])" 2>/dev/null || echo "?")
  if [ "$N" = "1" ]; then break; fi
  sleep 1
done
curl -s -o /dev/null http://127.0.0.1:8799/cdn-cgi/local/scheduled
sleep 2
npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --json --command "SELECT j.message_id, j.kind, j.status, j.attempts, j.last_error, m.first_open_at, (SELECT COUNT(*) FROM clicks c WHERE c.message_id=j.message_id) AS clicks FROM notification_jobs j JOIN messages m ON m.id=j.message_id WHERE j.message_id IN ('$ID1','$ID2') ORDER BY j.message_id, j.kind;" 2>/dev/null | python3 "$ROOT/tests/reminder-click-race.py" check "$ID1" "$ID2"
