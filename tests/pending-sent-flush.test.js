// Guard: pending sent marks are the offline retry path for send
// confirmation. A transient failure must keep the mark for the next
// alarm, a definitive 400 or 404 must drop it, success must publish the
// confirmation, and a rotated token for the same service URL must be
// preferred over the stale snapshot stored with the mark. The real
// background functions are extracted and run in a vm context with
// chrome storage, alarms, and the service request stubbed.
// Run: node tests/pending-sent-flush.test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + String(extra).slice(0, 300) : '')); }
}
function extract(src, marker) {
  const start = src.indexOf(marker);
  if (start < 0) throw new Error('marker missing: ' + marker);
  const end = src.indexOf('\n}\n', start);
  if (end < 0) throw new Error('end missing: ' + marker);
  return src.slice(start, end + 3);
}
const src = fs.readFileSync(path.join(ROOT, 'extension', 'background.js'), 'utf8');

const store = {};
const alarms = { created: [], cleared: [] };
const sentMessages = [];
const sandbox = {
  console,
  PENDING_SENT_KEY: 'pendingSentMarks',
  SENT_ALARM_NAME: 'mail-view-pending-sent',
  chrome: {
    storage: { local: {
      get: async (key) => ({ [key]: store[key] }),
      set: async (obj) => { Object.assign(store, obj); }
    } },
    alarms: {
      create: async (name) => { alarms.created.push(name); },
      clear: async (name) => { alarms.cleared.push(name); }
    },
    runtime: { sendMessage: (msg) => { sentMessages.push(msg); return Promise.resolve(); } }
  },
  __currentConfig: null,
  __handler: null,
  readServiceConfig: async () => sandbox.__currentConfig,
  serviceRequest: async (url, options, config) => sandbox.__handler(url, options, config)
};
vm.createContext(sandbox);
const harness = 'var sentQueue = Promise.resolve();\n' +
  extract(src, 'function serializeSentQueue(task) {') +
  extract(src, 'async function pendingSentMarks() {') +
  extract(src, 'async function setSentAlarm(hasPending) {') +
  extract(src, 'function publishSentConfirmation(id, sentAt, rfcMessageId) {') +
  extract(src, 'async function flushSentMarks() {');
vm.runInContext(harness, sandbox);

const MARK_URL = 'https://tracker.example.dev';
function seedMark(config) {
  const key = MARK_URL + '\nmsg-1';
  store.pendingSentMarks = { [key]: { id: 'msg-1', subject: 'Hello', recipients: ['sam@example.com'], config } };
  return key;
}
function marksLeft() { return store.pendingSentMarks || {}; }

(async () => {
  // Transient failure: the mark stays queued and the retry alarm is set.
  const seenConfigs = [];
  seedMark({ serviceUrl: MARK_URL, apiToken: 'old-token' });
  sandbox.__currentConfig = { serviceUrl: MARK_URL, apiToken: 'new-token' };
  sandbox.__handler = async (url, options, config) => { seenConfigs.push(config); const e = new Error('offline'); e.status = 503; throw e; };
  let results = await sandbox.flushSentMarks();
  check('transient failure keeps the mark', Object.keys(marksLeft()).length === 1, JSON.stringify(marksLeft()));
  check('transient failure sets the retry alarm', alarms.created.includes('mail-view-pending-sent'));
  check('no confirmation on transient failure', sentMessages.length === 0);
  check('current token preferred for same URL', seenConfigs[0] && seenConfigs[0].apiToken === 'new-token', JSON.stringify(seenConfigs[0]));

  // Definitive rejection: the mark is dropped instead of retrying forever.
  sandbox.__handler = async () => { const e = new Error('bad'); e.status = 400; throw e; };
  results = await sandbox.flushSentMarks();
  check('definitive 400 drops the mark', Object.keys(marksLeft()).length === 0, JSON.stringify(marksLeft()));
  check('empty queue clears the alarm', alarms.cleared.includes('mail-view-pending-sent'));

  // Success: mark dropped, result returned, confirmation published.
  seedMark({ serviceUrl: MARK_URL, apiToken: 'old-token' });
  sandbox.__handler = async () => ({ id: 'msg-1', sentAt: '2026-12-15T18:00:00.000Z', rfcMessageId: '<msg-1@example.com>' });
  results = await sandbox.flushSentMarks();
  const key = MARK_URL + '\nmsg-1';
  check('success drops the mark', Object.keys(marksLeft()).length === 0, JSON.stringify(marksLeft()));
  check('success returns the confirmed result', results[key] && results[key].sentAt === '2026-12-15T18:00:00.000Z' && results[key].rfcMessageId === '<msg-1@example.com>', JSON.stringify(results));
  check('success publishes SERVICE_SENT_CONFIRMED', sentMessages.some(m => m.type === 'SERVICE_SENT_CONFIRMED' && m.id === 'msg-1' && m.sentAt === '2026-12-15T18:00:00.000Z' && m.rfcMessageId === '<msg-1@example.com>'), JSON.stringify(sentMessages));

  // A different current URL falls back to the snapshot stored with the mark.
  const seen2 = [];
  seedMark({ serviceUrl: MARK_URL, apiToken: 'snapshot-token' });
  sandbox.__currentConfig = { serviceUrl: 'https://other.example.dev', apiToken: 'other-token' };
  sandbox.__handler = async (url, options, config) => { seen2.push(config); return { id: 'msg-1', sentAt: '2026-12-15T18:05:00.000Z' }; };
  await sandbox.flushSentMarks();
  check('different current URL uses stored snapshot', seen2[0] && seen2[0].apiToken === 'snapshot-token', JSON.stringify(seen2[0]));

  console.log('PENDING SENT FLUSH RESULT pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(error => { console.error('ERROR', error); process.exit(2); });
