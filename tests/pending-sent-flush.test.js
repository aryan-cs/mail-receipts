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
const storageControls = { failNextSet: false };
const alarms = { created: [], cleared: [] };
const sentMessages = [];
const sandbox = {
  console,
  PENDING_SENT_KEY: 'pendingSentMarks',
  SENT_ALARM_NAME: 'mail-view-pending-sent',
  chrome: {
    storage: { local: {
      get: async (key) => ({ [key]: store[key] }),
      set: async (obj) => { if (storageControls.failNextSet) { storageControls.failNextSet = false; throw new Error('storage write failed'); } Object.assign(store, obj); }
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
vm.runInContext(extract(src, 'async function queueSentMark(message) {'), sandbox);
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

  // Queue sanitization: the stored mark is capped to Worker limits and
  // carries only valid optional fields before any flush attempt.
  store.pendingSentMarks = {};
  sandbox.__currentConfig = { serviceUrl: MARK_URL, apiToken: 'tok' };
  const bodies = [];
  sandbox.__handler = async (url, options) => { bodies.push(options.body); const e = new Error('offline'); e.status = 503; throw e; };
  const longRecipients = ['ok@example.com', 42, null, 'x'.repeat(400), ...Array.from({ length: 105 }, (_, i) => 'r' + i + '@example.com')];
  const queued = await sandbox.queueSentMark({ id: 'msg-2', subject: 's'.repeat(1200), recipients: longRecipients, scheduledAt: 'not-a-date', rfcMessageId: '  <a@example.com>  ' });
  const storedMark1 = marksLeft()[MARK_URL + '\nmsg-2'];
  check('queued mark returned while flush is transient', !!queued && queued.queued === true && queued.sentAt === null, JSON.stringify(queued));
  check('queue sanitizes subject to 998', !!storedMark1 && storedMark1.subject.length === 998, storedMark1 && storedMark1.subject.length);
  check('queue filters and caps recipients', !!storedMark1 && storedMark1.recipients.length === 100 && storedMark1.recipients[0] === 'ok@example.com' && storedMark1.recipients[1].length === 320 && storedMark1.recipients.every(v => typeof v === 'string'), storedMark1 && storedMark1.recipients.length + '/' + (storedMark1.recipients[1] || '').length);
  check('queue drops invalid scheduledAt and trims rfc id', !!storedMark1 && !('scheduledAt' in storedMark1) && storedMark1.rfcMessageId === '<a@example.com>', storedMark1 && storedMark1.rfcMessageId);
  store.pendingSentMarks = {};
  bodies.length = 0;
  sandbox.__handler = async (url, options) => { bodies.push(options.body); return { id: 'msg-3', sentAt: '2026-12-20T15:00:00.000Z' }; };
  const sent = await sandbox.queueSentMark({ id: 'msg-3', subject: 'Later', recipients: ['later@example.com'], scheduledAt: '2026-12-20T15:00:00Z' });
  const sentBody = JSON.parse(bodies[0] || '{}');
  check('queue normalizes valid scheduledAt into flush body', sentBody.scheduledAt === '2026-12-20T15:00:00.000Z', bodies[0]);
  check('queued send returns confirmed sentAt', !!sent && sent.sentAt === '2026-12-20T15:00:00.000Z', JSON.stringify(sent));

  // RFC ID and scheduledAt preservation: a later queueSentMark without
  // these fields must not overwrite an earlier queued mark that had them.
  store.pendingSentMarks = {};
  sandbox.__currentConfig = { serviceUrl: MARK_URL, apiToken: 'tok' };
  const bodiesRfc = [];
  sandbox.__handler = async (url, options) => {
    bodiesRfc.push(options.body);
    const e = new Error('offline');
    e.status = 503;
    throw e;
  };
  // First queue WITH rfcMessageId and scheduledAt
  await sandbox.queueSentMark({
    id: 'msg-4',
    subject: 'Has RFC',
    recipients: ['a@example.com'],
    scheduledAt: '2026-12-20T15:00:00Z',
    rfcMessageId: '<original-rfc@example.com>'
  });
  let storedMarkRfc = marksLeft()[MARK_URL + '\nmsg-4'];
  check('first queue stores RFC and scheduledAt',
    !!storedMarkRfc && storedMarkRfc.rfcMessageId === '<original-rfc@example.com>' && storedMarkRfc.scheduledAt === '2026-12-20T15:00:00.000Z',
    JSON.stringify(storedMarkRfc));
  
  // Second queue WITHOUT rfcMessageId and scheduledAt - should preserve the first ones
  await sandbox.queueSentMark({
    id: 'msg-4',
    subject: 'Has RFC updated',
    recipients: ['a@example.com']
  });
  storedMarkRfc = marksLeft()[MARK_URL + '\nmsg-4'];
  check('second queue preserves RFC and scheduledAt',
    !!storedMarkRfc && storedMarkRfc.rfcMessageId === '<original-rfc@example.com>' && storedMarkRfc.scheduledAt === '2026-12-20T15:00:00.000Z',
    JSON.stringify(storedMarkRfc));
  check('second queue body preserves RFC and scheduledAt in flush',
    bodiesRfc[1] && JSON.parse(bodiesRfc[1]).rfcMessageId === '<original-rfc@example.com>' && JSON.parse(bodiesRfc[1]).scheduledAt === '2026-12-20T15:00:00.000Z',
    bodiesRfc[1]);

  // flushSentMarks must report only what the server confirmed, not fall back to queued mark
  store.pendingSentMarks = {};
  sandbox.__currentConfig = { serviceUrl: MARK_URL, apiToken: 'tok' };
  const serverReturned = { id: 'msg-5', sentAt: '2026-12-15T18:20:00.000Z', rfcMessageId: '<server-rfc@example.com>' };
  sandbox.__handler = async () => serverReturned;
  seedMark({ serviceUrl: MARK_URL, apiToken: 'old-token' });
  // Overwrite the stored mark with a DIFFERENT rfcMessageId to test that flush reports server's value
  const key5 = MARK_URL + '\nmsg-1';
  marksLeft()[key5].rfcMessageId = '<queued-rfc@example.com>';
  results = await sandbox.flushSentMarks();
  check('flush reports server rfcMessageId, not queued fallback',
    results[key5] && results[key5].rfcMessageId === '<server-rfc@example.com>',
    JSON.stringify(results[key5]));

  // Server returns NO rfcMessageId - flush should not fall back to queued one
  store.pendingSentMarks = {};
  sandbox.__currentConfig = { serviceUrl: MARK_URL, apiToken: 'tok' };
  sandbox.__handler = async () => ({ id: 'msg-6', sentAt: '2026-12-15T18:25:00.000Z' }); // no rfcMessageId
  seedMark({ serviceUrl: MARK_URL, apiToken: 'old-token' });
  marksLeft()[key5].rfcMessageId = '<queued-rfc@example.com>';
  results = await sandbox.flushSentMarks();
  check('flush reports null when server returns no rfcMessageId (no fallback)',
    results[key5] && (results[key5].rfcMessageId === null || results[key5].rfcMessageId === undefined),
    JSON.stringify(results[key5]));

  // A storage write that fails after the POST succeeds must not clear
  // the retry alarm while storage still holds the mark. The in-memory
  // delete has to happen only after the write lands.
  const flushQuietly = async () => { try { await sandbox.flushSentMarks(); } catch (_) {} };
  seedMark({ serviceUrl: MARK_URL, apiToken: 'old-token' });
  sandbox.__currentConfig = { serviceUrl: MARK_URL, apiToken: 'tok' };
  sandbox.__handler = async () => ({ id: 'msg-1', sentAt: '2026-12-15T18:10:00.000Z' });
  alarms.created.length = 0; alarms.cleared.length = 0; sentMessages.length = 0;
  storageControls.failNextSet = true;
  await flushQuietly();
  check('failed storage write keeps the mark stored', Object.keys(marksLeft()).length === 1, JSON.stringify(marksLeft()));
  check('failed storage write keeps the retry alarm', alarms.created.includes('mail-view-pending-sent') && !alarms.cleared.includes('mail-view-pending-sent'), JSON.stringify({ created: alarms.created, cleared: alarms.cleared }));
  check('failed storage write does not publish confirmation', sentMessages.length === 0, JSON.stringify(sentMessages));
  await sandbox.flushSentMarks();
  check('recovery flush drops the mark and confirms', Object.keys(marksLeft()).length === 0 && sentMessages.some(m => m.type === 'SERVICE_SENT_CONFIRMED' && m.sentAt === '2026-12-15T18:10:00.000Z'), JSON.stringify(marksLeft()) + ' ' + JSON.stringify(sentMessages));

  // Same ordering guard on the definitive-rejection branch: a failed
  // write keeps the mark queued and the alarm set for the next retry.
  seedMark({ serviceUrl: MARK_URL, apiToken: 'old-token' });
  sandbox.__handler = async () => { const e = new Error('bad'); e.status = 400; throw e; };
  alarms.created.length = 0; alarms.cleared.length = 0;
  storageControls.failNextSet = true;
  await flushQuietly();
  check('failed storage write keeps definitively rejected mark stored', Object.keys(marksLeft()).length === 1, JSON.stringify(marksLeft()));
  check('failed storage write keeps alarm after definitive rejection', alarms.created.includes('mail-view-pending-sent') && !alarms.cleared.includes('mail-view-pending-sent'), JSON.stringify({ created: alarms.created, cleared: alarms.cleared }));
  await sandbox.flushSentMarks();
  check('recovery flush drops definitively rejected mark', Object.keys(marksLeft()).length === 0, JSON.stringify(marksLeft()));

  console.log('PENDING SENT FLUSH RESULT pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(error => { console.error('ERROR', error); process.exit(2); });
