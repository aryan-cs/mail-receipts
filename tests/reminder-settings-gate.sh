#!/bin/bash
# Regression: a reminder kind disabled after the send marker must cancel
# at delivery time instead of sending, while an enabled kind still
# attempts delivery. Local only: resets local D1 rows, starts wrangler
# dev on 8799 without a Resend key (the control attempt gets a local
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
SETUP=$(python3 "$ROOT/tests/reminder-settings-gate.py" setup) || exit 1
ID1=$(echo "$SETUP" | python3 -c "import json,sys; print(json.load(sys.stdin)['TGT']['id'])")
ID2=$(echo "$SETUP" | python3 -c "import json,sys; print(json.load(sys.stdin)['CTL']['id'])")
curl -s -o /dev/null http://127.0.0.1:8799/cdn-cgi/local/scheduled
sleep 2
npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --json --command "SELECT j.message_id, j.kind, j.status, j.attempts, j.last_error FROM notification_jobs j WHERE (j.message_id = '$ID1' AND j.kind = 'reminder24') OR (j.message_id = '$ID2' AND j.kind = 'reminder48') ORDER BY j.message_id;" 2>/dev/null | python3 "$ROOT/tests/reminder-settings-gate.py" check "$ID1" "$ID2" || exit 1
# Second pass: global tracking off after the send marker must also cancel.
SETUP2=$(python3 "$ROOT/tests/reminder-settings-gate.py" setup-global) || exit 1
ID3=$(echo "$SETUP2" | python3 -c "import json,sys; print(json.load(sys.stdin)['GTGT']['id'])")
curl -s -o /dev/null http://127.0.0.1:8799/cdn-cgi/local/scheduled
sleep 2
npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --json --command "SELECT j.message_id, j.kind, j.status, j.attempts, j.last_error FROM notification_jobs j WHERE j.message_id = '$ID3' AND j.kind = 'reminder24' ORDER BY j.message_id;" 2>/dev/null | python3 "$ROOT/tests/reminder-settings-gate.py" check-global "$ID3"
