# Helper for tests/reminder-unsent-cancel.sh. Local wrangler dev on port 8799 only.
# Usage:
#   python3 tests/reminder-unsent-cancel.py setup
#   python3 tests/reminder-unsent-cancel.py check <targetId> <controlId> < readback.json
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
    out = {'PAST': past}
    # Target: created but never sent, so sent_at stays null. The shell
    # script parks a due reminder24 job for it directly in local D1.
    st, _, m = req('POST', '/api/messages', {'subject': 'Unsent target', 'recipients': ['unsent-target@example.com']})
    assert st in (200, 201) and m and m.get('id'), (st, m)
    out['TGT'] = {'id': m['id']}
    # Control: sent 25 hours ago, so its reminder24 job is due and attempts.
    st, _, m = req('POST', '/api/messages', {'subject': 'Sent control', 'recipients': ['sent-control@example.com']})
    assert st in (200, 201) and m and m.get('id'), (st, m)
    st2, _, s = req('POST', '/api/messages/%s/sent' % m['id'], {'scheduledAt': past})
    assert st2 == 200 and s, (st2, s)
    out['CTL'] = {'id': m['id']}
    print(json.dumps(out))
elif phase == 'check':
    rows = json.loads(sys.stdin.read())[0]['results']
    target = [r for r in rows if r['message_id'] == sys.argv[2] and r['kind'] == 'reminder24'][0]
    control = [r for r in rows if r['message_id'] == sys.argv[3] and r['kind'] == 'reminder24'][0]
    fails = []
    if target['status'] != 'cancelled': fails.append('target reminder24 status=%s' % target['status'])
    if target['attempts'] != 1: fails.append('target attempts=%s' % target['attempts'])
    if control['status'] != 'pending': fails.append('control reminder24 status=%s' % control['status'])
    if control['attempts'] != 1: fails.append('control attempts=%s' % control['attempts'])
    if fails:
        print('UNSENT REMINDER CANCEL FAIL')
        for f in fails: print(' -', f)
        sys.exit(1)
    print('UNSENT REMINDER CANCEL PASS target=cancelled attempts=%s control=pending attempts=%s' % (target['attempts'], control['attempts']))
else:
    raise SystemExit('bad phase')
