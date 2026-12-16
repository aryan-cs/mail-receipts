# Helper for tests/open-job-retry.sh. Local wrangler dev on port 8799 only.
# Usage:
#   python3 tests/open-job-retry.py setup
#   python3 tests/open-job-retry.py pixel <messageId>
#   python3 tests/open-job-retry.py check <messageId> < readback.json
import http.client, json, sys
TOKEN = 'test-token-local'

def req(method, path, body=None, auth=True, headers=None):
    conn = http.client.HTTPConnection('127.0.0.1', 8799, timeout=15)
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        data = json.dumps(body); hdrs['content-type'] = 'application/json'
    if auth: hdrs['authorization'] = 'Bearer ' + TOKEN
    conn.request(method, path, body=data, headers=hdrs)
    r = conn.getresponse(); raw = r.read().decode('utf-8', 'replace'); conn.close()
    try: parsed = json.loads(raw)
    except Exception: parsed = None
    return r.status, dict((k.lower(), v) for k, v in r.getheaders()), parsed

phase = sys.argv[1]
if phase == 'setup':
    st, _, m = req('POST', '/api/messages', {'subject': 'Open alert job', 'recipients': ['openjob@example.com']})
    assert st in (200, 201) and m and m.get('id'), (st, m)
    st2, _, s = req('POST', '/api/messages/%s/sent' % m['id'], {})
    assert st2 == 200 and s and s.get('sentAt'), (st2, s)
    print(json.dumps({'id': m['id']}))
elif phase == 'pixel':
    st, _, _ = req('GET', '/p/%s.gif' % sys.argv[2], None, auth=False, headers={'user-agent': 'openjob-agent'})
    print(json.dumps({'status': st}))
elif phase == 'check':
    rows = json.loads(sys.stdin.read())[0]['results']
    jobs = [r for r in rows if r['message_id'] == sys.argv[2] and r['kind'] == 'open']
    fails = []
    if len(jobs) != 1:
        fails.append('open jobs=%s' % len(jobs))
    else:
        job = jobs[0]
        if job['status'] != 'pending': fails.append('status=%s' % job['status'])
        if job['attempts'] != 2: fails.append('attempts=%s' % job['attempts'])
        if job['uncertain_since'] is not None: fails.append('uncertain_since=%s' % job['uncertain_since'])
        if not job['last_error']: fails.append('last_error empty')
        if not job['first_open_at']: fails.append('first_open_at empty')
    if fails:
        print('OPEN JOB FAIL')
        for f in fails: print(' -', f)
        sys.exit(1)
    print('OPEN JOB PASS status=pending attempts=2 uncertain_cleared after_definitive_failure')
else:
    raise SystemExit('bad phase')
