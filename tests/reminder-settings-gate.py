# Helper for tests/reminder-unsent-cancel.sh. Local wrangler dev on port 8799 only.
# Usage:
#   python3 tests/reminder-settings-gate.py setup
#   python3 tests/reminder-settings-gate.py check <targetId> <controlId> < readback.json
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
    past25 = time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(now - 25 * 3600))
    past49 = time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(now - 49 * 3600))
    out = {}
    # Target: sent 25 hours ago with all reminders enabled, so its
    # reminder24 job exists and is due. The setting is disabled below,
    # after the send marker, which is the case this regression covers.
    st, _, m = req('POST', '/api/messages', {'subject': 'Settings gate target', 'recipients': ['gate-target@example.com']})
    assert st in (200, 201) and m and m.get('id'), (st, m)
    st2, _, s = req('POST', '/api/messages/%s/sent' % m['id'], {'scheduledAt': past25})
    assert st2 == 200 and s, (st2, s)
    out['TGT'] = {'id': m['id']}
    # Control: sent 49 hours ago, so reminder48 is due and stays enabled.
    st, _, m = req('POST', '/api/messages', {'subject': 'Settings gate control', 'recipients': ['gate-control@example.com']})
    assert st in (200, 201) and m and m.get('id'), (st, m)
    st2, _, s = req('POST', '/api/messages/%s/sent' % m['id'], {'scheduledAt': past49})
    assert st2 == 200 and s, (st2, s)
    out['CTL'] = {'id': m['id']}
    # Disable only the 24 hour reminder, after both send markers.
    st, _, s = req('PUT', '/api/settings', {'reminder24Enabled': False})
    assert st == 200 and s and s.get('settings', {}).get('reminder24Enabled') is False, (st, s)
    print(json.dumps(out))
elif phase == 'check':
    rows = json.loads(sys.stdin.read())[0]['results']
    target = [r for r in rows if r['message_id'] == sys.argv[2] and r['kind'] == 'reminder24'][0]
    control = [r for r in rows if r['message_id'] == sys.argv[3] and r['kind'] == 'reminder48'][0]
    fails = []
    if target['status'] != 'cancelled': fails.append('target reminder24 status=%s' % target['status'])
    if target['attempts'] != 1: fails.append('target attempts=%s' % target['attempts'])
    if control['status'] != 'pending': fails.append('control reminder48 status=%s' % control['status'])
    if control['attempts'] != 1: fails.append('control attempts=%s' % control['attempts'])
    if fails:
        print('REMINDER SETTINGS GATE FAIL')
        for f in fails: print(' -', f)
        sys.exit(1)
    print('REMINDER SETTINGS GATE PASS target=cancelled attempts=%s control=pending attempts=%s' % (target['attempts'], control['attempts']))
elif phase == 'setup-global':
    # Runs after the first cron pass. Re-enable reminder24 so the kind
    # gate passes, create and send a fresh message (reminder24 due),
    # then turn global tracking off before the next cron pass. Only the
    # global gate can cancel this job.
    now = time.time()
    past25 = time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(now - 25 * 3600))
    st, _, s = req('PUT', '/api/settings', {'reminder24Enabled': True})
    assert st == 200 and s and s.get('settings', {}).get('reminder24Enabled') is True, (st, s)
    st, _, m = req('POST', '/api/messages', {'subject': 'Settings gate global target', 'recipients': ['gate-global@example.com']})
    assert st in (200, 201) and m and m.get('id'), (st, m)
    st2, _, s = req('POST', '/api/messages/%s/sent' % m['id'], {'scheduledAt': past25})
    assert st2 == 200 and s, (st2, s)
    st, _, s = req('PUT', '/api/settings', {'globalTrackingEnabled': False})
    assert st == 200 and s and s.get('settings', {}).get('globalTrackingEnabled') is False, (st, s)
    print(json.dumps({'GTGT': {'id': m['id']}}))
elif phase == 'check-global':
    rows = json.loads(sys.stdin.read())[0]['results']
    target = [r for r in rows if r['message_id'] == sys.argv[2] and r['kind'] == 'reminder24'][0]
    fails = []
    if target['status'] != 'cancelled': fails.append('global target reminder24 status=%s' % target['status'])
    if target['attempts'] != 1: fails.append('global target attempts=%s' % target['attempts'])
    if fails:
        print('REMINDER GLOBAL GATE FAIL')
        for f in fails: print(' -', f)
        sys.exit(1)
    print('REMINDER GLOBAL GATE PASS target=cancelled attempts=%s' % target['attempts'])
else:
    raise SystemExit('bad phase')
