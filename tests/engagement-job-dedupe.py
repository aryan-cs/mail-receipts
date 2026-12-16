# Helper for tests/engagement-job-dedupe.sh. Local wrangler dev on port 8799 only.
# Usage:
#   python3 tests/engagement-job-dedupe.py setup
#   python3 tests/engagement-job-dedupe.py pixel <messageId>
#   python3 tests/engagement-job-dedupe.py click <linkId>
#   python3 tests/engagement-job-dedupe.py check < readback.json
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
    st, _, m = req('POST', '/api/messages', {'subject': 'Dedupe test', 'recipients': ['dedupe@example.com'], 'links': ['https://example.com/landing']})
    assert st in (200, 201) and m and m.get('id') and m.get('links'), (st, m)
    st2, _, s = req('POST', '/api/messages/%s/sent' % m['id'], {})
    assert st2 == 200 and s and s.get('sentAt'), (st2, s)
    print(json.dumps({'id': m['id'], 'linkId': m['links'][0]['id']}))
elif phase == 'pixel':
    st, _, _ = req('GET', '/p/%s.gif' % sys.argv[2], None, auth=False, headers={'user-agent': 'dedupe-agent'})
    assert st == 200, st
    print('pixel status=%s' % st)
elif phase == 'click':
    st, hdrs, _ = req('GET', '/r/%s' % sys.argv[2], None, auth=False, headers={'user-agent': 'dedupe-agent'})
    assert st == 302 and hdrs.get('location') == 'https://example.com/landing', (st, hdrs)
    print('click status=%s location exact' % st)
elif phase == 'check':
    rows = json.loads(sys.stdin.read())[0]['results']
    fails = []
    def kinds(k):
        return [r for r in rows if r['kind'] == k]
    for kind in ('open', 'click'):
        jobs = kinds(kind)
        if len(jobs) != 1:
            fails.append('%s jobs=%s' % (kind, len(jobs)))
        else:
            if jobs[0]['status'] != 'pending': fails.append('%s status=%s' % (kind, jobs[0]['status']))
            if jobs[0]['attempts'] != 1: fails.append('%s attempts=%s' % (kind, jobs[0]['attempts']))
    for kind in ('reminder24', 'reminder48', 'reminder72'):
        jobs = kinds(kind)
        if len(jobs) != 1 or jobs[0]['status'] != 'cancelled':
            fails.append('%s jobs=%s' % (kind, [(j['status'],) for j in jobs]))
    if not rows or rows[0]['open_count'] != 2:
        fails.append('open_count=%s' % (rows[0]['open_count'] if rows else None))
    if fails:
        print('ENGAGEMENT DEDUPE FAIL')
        for f in fails: print(' -', f)
        sys.exit(1)
    print('ENGAGEMENT DEDUPE PASS one open job, one click job, attempts=1 each, reminders cancelled, open_count=2')
else:
    raise SystemExit('bad phase')
