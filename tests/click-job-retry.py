# Helper for tests/click-job-retry.sh. Local wrangler dev on port 8799 only.
# Usage:
#   python3 tests/click-job-retry.py setup
#   python3 tests/click-job-retry.py click <linkId>
#   python3 tests/click-job-retry.py immediate <messageId> < immediate.json
#   python3 tests/click-job-retry.py final <messageId> < readback.json
import http.client, json, sys
TOKEN = 'test-token-local'
ORIG = 'https://example.com/click-job?x=1#frag'

def req(method, path, body=None, auth=True, headers=None):
    conn = http.client.HTTPConnection('127.0.0.1', 8799, timeout=60)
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
    st, _, m = req('POST', '/api/messages', {'subject': 'Click alert job', 'recipients': ['clickjob@example.com'], 'links': [ORIG]})
    assert st in (200, 201) and m and m.get('id') and m.get('links') and m['links'][0].get('id'), (st, m)
    st2, _, s = req('POST', '/api/messages/%s/sent' % m['id'], {})
    assert st2 == 200 and s and s.get('sentAt'), (st2, s)
    print(json.dumps({'id': m['id'], 'link': m['links'][0]['id']}))
elif phase == 'click':
    st, hdrs, _ = req('GET', '/r/%s' % sys.argv[2], None, auth=False, headers={'user-agent': 'clickjob-agent'})
    print(json.dumps({'status': st, 'location': hdrs.get('location')}))
elif phase in ('immediate', 'final'):
    rows = json.loads(sys.stdin.read())[0]['results']
    jobs = [r for r in rows if r['message_id'] == sys.argv[2] and r['kind'] == 'click']
    expected = 1 if phase == 'immediate' else 2
    fails = []
    if len(jobs) != 1:
        fails.append('click jobs=%s' % len(jobs))
    else:
        job = jobs[0]
        if job['status'] != 'pending': fails.append('status=%s' % job['status'])
        if job['attempts'] != expected: fails.append('attempts=%s expected %s' % (job['attempts'], expected))
        if job['uncertain_since'] is not None: fails.append('uncertain_since=%s' % job['uncertain_since'])
        if not job['last_error']: fails.append('last_error empty')
    if fails:
        print('CLICK JOB FAIL (%s)' % phase)
        for f in fails: print(' -', f)
        sys.exit(1)
    print('CLICK JOB %s PASS status=pending attempts=%s uncertain_cleared' % (phase.upper(), expected))
else:
    raise SystemExit('bad phase')
