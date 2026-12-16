# Helper for tests/reminder-backoff.sh. Local wrangler dev on port 8799 only.
# Usage:
#   python3 tests/reminder-backoff.py setup
#   python3 tests/reminder-backoff.py check <idA1> <idA2> <idA6> <idA7> < readback.json
import http.client, json, sys, time
from datetime import datetime, timezone
TOKEN = 'test-token-local'

def req(method, path, body=None, auth=True):
    conn = http.client.HTTPConnection('127.0.0.1', 8799, timeout=15)
    headers = {}
    data = None
    if body is not None:
        data = json.dumps(body); headers['content-type'] = 'application/json'
    if auth: headers['authorization'] = 'Bearer ' + TOKEN
    conn.request(method, path, body=data, headers=headers)
    r = conn.getresponse(); raw = r.read().decode('utf-8', 'replace'); conn.close()
    try: parsed = json.loads(raw)
    except Exception: parsed = None
    return r.status, dict((k.lower(), v) for k, v in r.getheaders()), parsed

phase = sys.argv[1]
if phase == 'setup':
    past = time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(time.time() - 25 * 3600))
    out = {}
    for tag, subj, rcpt in [('A1', 'Backoff one', 'bo1@example.com'), ('A2', 'Backoff two', 'bo2@example.com'), ('A6', 'Backoff six', 'bo6@example.com'), ('A7', 'Backoff seven', 'bo7@example.com')]:
        st, _, m = req('POST', '/api/messages', {'subject': subj, 'recipients': [rcpt]})
        assert st in (200, 201) and m and m.get('id'), (st, m)
        st2, _, s = req('POST', '/api/messages/%s/sent' % m['id'], {'scheduledAt': past})
        assert st2 == 200 and s, (st2, s)
        out[tag] = {'id': m['id']}
    print(json.dumps(out))
elif phase == 'check':
    rows = json.loads(sys.stdin.read())[0]['results']
    now = datetime.now(timezone.utc)
    # tag -> (message id arg index, expected attempts after the pass, expected wait seconds)
    cases = [
        ('A1', sys.argv[2], 1, 120),
        ('A2', sys.argv[3], 2, 240),
        ('A6', sys.argv[4], 6, 3600),
        ('A7', sys.argv[5], 7, 3600),
    ]
    fails = []
    for tag, mid, exp_attempts, exp_wait in cases:
        found = [r for r in rows if r['message_id'] == mid and r['kind'] == 'reminder24']
        if len(found) != 1:
            fails.append('%s jobs=%s' % (tag, len(found))); continue
        job = found[0]
        if job['status'] != 'pending': fails.append('%s status=%s' % (tag, job['status']))
        if job['attempts'] != exp_attempts: fails.append('%s attempts=%s' % (tag, job['attempts']))
        delta = (datetime.fromisoformat(job['next_attempt_at'].replace('Z', '+00:00')) - now).total_seconds()
        if abs(delta - exp_wait) > 90: fails.append('%s next_attempt delta=%ss expected ~%ss' % (tag, round(delta), exp_wait))
    if fails:
        print('BACKOFF FAIL')
        for f in fails: print(' -', f)
        sys.exit(1)
    print('BACKOFF PASS waits: attempts1~2m attempts2~4m attempts6~60m attempts7~60m capped')
else:
    raise SystemExit('bad phase')
