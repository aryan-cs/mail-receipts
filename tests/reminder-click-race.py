# Helper for tests/reminder-click-race.sh. Local wrangler dev on port 8799 only.
# Usage:
#   python3 tests/reminder-click-race.py setup
#   python3 tests/reminder-click-race.py click <linkId>
#   python3 tests/reminder-click-race.py check <targetId> <controlId> < readback.json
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
    r = conn.getresponse(); raw = r.read().decode(); conn.close()
    try: parsed = json.loads(raw)
    except Exception: parsed = None
    return r.status, dict((k.lower(), v) for k, v in r.getheaders()), parsed

phase = sys.argv[1]
if phase == 'setup':
    past = time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(time.time() - 25 * 3600))
    out = {}
    for tag, subj, rcpt in [('YEAR', 'Click race target', 'clickrace@example.com'), ('CTL', 'Click race control', 'clickctl@example.com')]:
        st, _, m = req('POST', '/api/messages', {'subject': subj, 'recipients': [rcpt], 'links': ['https://example.com/landing?x=1#frag']})
        assert st in (200, 201) and m and m.get('id'), (st, m)
        st2, _, s = req('POST', '/api/messages/%s/sent' % m['id'], {'scheduledAt': past})
        assert st2 == 200 and s, (st2, s)
        out[tag] = {'id': m['id'], 'link': m['links'][0]['id']}
    print(json.dumps(out))
elif phase == 'click':
    st, headers, _ = req('GET', '/r/' + sys.argv[2], None, auth=False)
    print(json.dumps({'status': st, 'location': headers.get('location', '')}))
elif phase == 'check':
    rows = json.loads(sys.stdin.read())[0]['results']
    target = [r for r in rows if r['message_id'] == sys.argv[2] and r['kind'] == 'reminder24'][0]
    control = [r for r in rows if r['message_id'] == sys.argv[3] and r['kind'] == 'reminder24'][0]
    fails = []
    if target['status'] != 'cancelled': fails.append('target reminder24 status=%s' % target['status'])
    if target['last_error']: fails.append('target last_error=%s' % target['last_error'])
    if target['clicks'] != 1: fails.append('target clicks=%s' % target['clicks'])
    if target['first_open_at'] is not None: fails.append('target first_open_at=%s' % target['first_open_at'])
    if control['status'] == 'cancelled': fails.append('control reminder24 was cancelled')
    if control['attempts'] < 1: fails.append('control attempts=%s' % control['attempts'])
    if fails:
        print('CLICK RACE FAIL')
        for f in fails: print(' -', f)
        sys.exit(1)
    print('CLICK RACE PASS target=cancelled control_status=%s control_attempts=%s' % (control['status'], control['attempts']))
else:
    raise SystemExit('bad phase')
