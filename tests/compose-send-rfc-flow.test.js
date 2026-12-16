const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'extension', 'compose.js'), 'utf8');
const start = src.indexOf('function extractRfcMessageId(text)');
const end = src.indexOf('function visible(element)', start);
if (start < 0 || end < 0) {
  console.log('FAIL could not extract compose RFC flow helpers');
  process.exit(1);
}
const fnSrc = src.slice(start, end);

function makeDoc() {
  const attrs = new Map();
  return {
    documentElement: {
      setAttribute(name, value) { attrs.set(name, String(value)); },
      getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
      removeAttribute(name) { attrs.delete(name); }
    },
    _attrs: attrs
  };
}

const sentCalls = [];
const fetchCalls = [];
const doc = makeDoc();
const helpers = new Function(
  'window',
  'document',
  'fetch',
  'messageRuntime',
  'SENT_MESSAGE',
  `const pendingRfcCaptures = [];\nconst performance = window.performance;\n${fnSrc}\nreturn { extractRfcMessageId, extractPermMsgId, extractGmailIkFromUrl, prunePendingRfcCaptures, queuePendingRfcCapture, cancelPendingRfcCapture, nextPendingRfcCapture, fetchRfcMessageIdFromPermMsgId, applyGmailSendMetadata, pendingRfcCaptures };`
)(
  { location: { href: 'https://mail.google.com/mail/u/0/#inbox' }, performance: { getEntriesByType: () => [{ name: 'https://mail.google.com/mail/u/0/data?token=%5B%22cftp%22,%22680d87edf6%22,%22gmail.build%22%5D' }] } },
  doc,
  async (url) => {
    fetchCalls.push(String(url));
    return {
      ok: true,
      async text() {
        return 'Message-ID: <from-original-view@example.com>\nSubject: test\n';
      }
    };
  },
  async (type, payload) => {
    sentCalls.push({ type, payload });
    return { ok: true };
  },
  'SERVICE_SENT'
);

let pass = 0, fail = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''));
  if (cond) pass += 1; else fail += 1;
}

helpers.queuePendingRfcCapture({ id: 'm1', subject: 'Hello', recipients: ['a@example.com'] });
check('queue sets watcher deadline', !!doc.documentElement.getAttribute('data-mail-view-expect-send-meta-until'));

(async () => {
  await helpers.applyGmailSendMetadata({ text: 'rfc822msgid:"<direct@example.com>"' });
  check('direct RFC metadata sends sent mark', sentCalls.length === 1 && sentCalls[0].payload.rfcMessageId === '<direct@example.com>', sentCalls);
  check('resolved capture pruned after direct RFC', helpers.pendingRfcCaptures.length === 0, helpers.pendingRfcCaptures.length);

  helpers.queuePendingRfcCapture({ id: 'm2', subject: 'World', recipients: ['b@example.com'] });
  await helpers.applyGmailSendMetadata({ text: 'permmsgid=msg-f:12345' });
  check('permmsgid fetches original view with ik', fetchCalls.length === 1 && /view=om/.test(fetchCalls[0]) && /permmsgid=msg-f%3A12345|permmsgid=msg-f:12345/.test(fetchCalls[0]) && /ik=680d87edf6/.test(fetchCalls[0]), fetchCalls);
  check('fetched RFC metadata sends sent mark', sentCalls.length === 2 && sentCalls[1].payload.rfcMessageId === '<from-original-view@example.com>', sentCalls[1]);

  helpers.queuePendingRfcCapture({ id: 'm3', subject: 'Undo', recipients: ['c@example.com'] });
  helpers.cancelPendingRfcCapture('m3');
  check('cancel keeps capture from being selected', helpers.nextPendingRfcCapture() === null, helpers.pendingRfcCaptures);

  console.log(`RESULT pass=${pass} fail=${fail}`);
  process.exit(fail ? 1 : 0);
})().catch(error => {
  console.log('FAIL runtime error :: ' + String(error && error.stack || error));
  process.exit(1);
});
