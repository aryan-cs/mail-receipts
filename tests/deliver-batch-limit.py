# Helper for tests/deliver-batch-limit.sh. Local wrangler dev on port 8799 only.
# Usage:
#   python3 tests/deliver-batch-limit.py setup
#   python3 tests/deliver-batch-limit.py check <uncertain_stamp> < readback.json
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
    ids = []
    for i in range(55):
        st, _, m = req('POST', '/api/messages', {'subject': 'Batch limit %02d' % i, 'recipients': ['batch%02d@example.com' % i]})
        assert st in (200, 201) and m and m.get('id'), (st, m)
        st2, _, s = req('POST', '/api/messages/%s/sent' % m['id'], {'scheduledAt': past})
        assert st2 == 200 and s, (st2, s)
        ids.append(m['id'])
    print(json.dumps({'ids': ids}))
elif phase == 'check':
    rows = json.loads(sys.stdin.read())[0]['results']
    unc = sys.argv[2]
    fails = []
    if len(rows) != 55:
        fails.append('rows=%s expected 55' % len(rows))
    failed = [r for r in rows if r['status'] == 'failed']
    pending = [r for r in rows if r['status'] == 'pending']
    other = [r for r in rows if r['status'] not in ('failed', 'pending')]
    if len(failed) != 50:
        fails.append('failed=%s expected 50' % len(failed))
    if len(pending) != 5:
        fails.append('pending=%s expected 5' % len(pending))
    if other:
        fails.append('other statuses=%s' % [r['status'] for r in other])
    for r in failed:
        if r['attempts'] != 2:
            fails.append('failed attempts=%s expected 2' % r['attempts'])
        if 'uncertain' not in (r['last_error'] or ''):
            fails.append('failed last_error=%s' % r['last_error'])
    for r in pending:
        if r['attempts'] != 1:
            fails.append('pending attempts=%s expected 1 (unselected)' % r['attempts'])
        if r['uncertain_since'] != unc:
            fails.append('pending uncertain_since=%s expected %s' % (r['uncertain_since'], unc))
    if fails:
        print('BATCH LIMIT FAIL')
        for f in fails: print(' -', f)
        sys.exit(1)
    print('BATCH LIMIT PASS selected=50 failed=50 remaining_pending=5')
else:
    raise SystemExit('bad phase')
