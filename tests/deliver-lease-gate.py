# Helper for tests/deliver-lease-gate.sh. Local wrangler dev on port 8799 only.
# Usage:
#   python3 tests/deliver-lease-gate.py setup
#   python3 tests/deliver-lease-gate.py check <expiredId> <leasedId> <leaseStamp> <uncertainStamp> < readback.json
import http.client, json, sys, time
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
    for tag, subj, rcpt in [('EXP', 'Lease expired', 'lease-exp@example.com'), ('HELD', 'Lease held', 'lease-held@example.com')]:
        st, _, m = req('POST', '/api/messages', {'subject': subj, 'recipients': [rcpt]})
        assert st in (200, 201) and m and m.get('id'), (st, m)
        st2, _, s = req('POST', '/api/messages/%s/sent' % m['id'], {'scheduledAt': past})
        assert st2 == 200 and s, (st2, s)
        out[tag] = {'id': m['id']}
    print(json.dumps(out))
elif phase == 'check':
    rows = json.loads(sys.stdin.read())[0]['results']
    exp_id, held_id, lease_stamp, unc = sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]
    by_id = dict((r['message_id'], r) for r in rows)
    fails = []
    exp = by_id.get(exp_id)
    held = by_id.get(held_id)
    if not exp:
        fails.append('expired job missing')
    else:
        if exp['status'] != 'failed': fails.append('expired status=%s expected failed' % exp['status'])
        if exp['attempts'] != 2: fails.append('expired attempts=%s expected 2' % exp['attempts'])
        if 'uncertain' not in (exp['last_error'] or ''): fails.append('expired last_error=%s' % exp['last_error'])
        if exp['locked_until'] is not None: fails.append('expired locked_until=%s expected null' % exp['locked_until'])
    if not held:
        fails.append('held job missing')
    else:
        if held['status'] != 'processing': fails.append('held status=%s expected processing' % held['status'])
        if held['attempts'] != 1: fails.append('held attempts=%s expected 1 (untouched)' % held['attempts'])
        if held['locked_until'] != lease_stamp: fails.append('held locked_until=%s expected %s' % (held['locked_until'], lease_stamp))
        if held['uncertain_since'] != unc: fails.append('held uncertain_since=%s expected %s' % (held['uncertain_since'], unc))
    if fails:
        print('LEASE GATE FAIL')
        for f in fails: print(' -', f)
        sys.exit(1)
    print('LEASE GATE PASS expired_reclaimed=failed attempts=2 held_untouched=processing attempts=1')
else:
    raise SystemExit('bad phase')
