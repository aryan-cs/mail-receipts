# Helper for tests/reminder-uncertain-window.sh. Local wrangler dev on port 8799 only.
# Usage:
#   python3 tests/reminder-uncertain-window.py setup
#   python3 tests/reminder-uncertain-window.py check <targetId> <controlId> <ctlUncertain> < readback.json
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
    now = time.time()
    past = time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(now - 25 * 3600))
    out = {
        'TGT_UNCERTAIN': time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(now - 24 * 3600)),
        'CTL_UNCERTAIN': time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(now - 22 * 3600)),
    }
    for tag, subj, rcpt in [('TGT', 'Uncertain target', 'unc-target@example.com'), ('CTL', 'Uncertain control', 'unc-control@example.com')]:
        st, _, m = req('POST', '/api/messages', {'subject': subj, 'recipients': [rcpt]})
        assert st in (200, 201) and m and m.get('id'), (st, m)
        st2, _, s = req('POST', '/api/messages/%s/sent' % m['id'], {'scheduledAt': past})
        assert st2 == 200 and s, (st2, s)
        out[tag] = {'id': m['id']}
    print(json.dumps(out))
elif phase == 'check':
    rows = json.loads(sys.stdin.read())[0]['results']
    target = [r for r in rows if r['message_id'] == sys.argv[2] and r['kind'] == 'reminder24'][0]
    control = [r for r in rows if r['message_id'] == sys.argv[3] and r['kind'] == 'reminder24'][0]
    fails = []
    if target['status'] != 'failed': fails.append('target reminder24 status=%s' % target['status'])
    if target['attempts'] != 2: fails.append('target attempts=%s' % target['attempts'])
    if 'uncertain' not in (target['last_error'] or ''): fails.append('target last_error=%s' % target['last_error'])
    if control['status'] != 'pending': fails.append('control reminder24 status=%s' % control['status'])
    if control['attempts'] != 2: fails.append('control attempts=%s' % control['attempts'])
    if control['uncertain_since'] != sys.argv[4]: fails.append('control uncertain_since=%s expected %s' % (control['uncertain_since'], sys.argv[4]))
    if fails:
        print('UNCERTAIN WINDOW FAIL')
        for f in fails: print(' -', f)
        sys.exit(1)
    print('UNCERTAIN WINDOW PASS target=failed attempts=%s control=pending attempts=%s uncertain_preserved' % (target['attempts'], control['attempts']))
else:
    raise SystemExit('bad phase')
