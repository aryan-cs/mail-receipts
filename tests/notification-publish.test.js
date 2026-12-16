// Guard: desktop engagement alerts must stay one alert per message (the
// notification id carries the message id only, never the count), repeat
// events update the same alert text, payloads are sanitized before they
// reach the panel or the notification, and clicking an alert opens the
// side panel with a focused-window fallback. The real background
// functions are extracted and run in a vm context with chrome APIs
// stubbed. Run: node tests/notification-publish.test.js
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
const clickStart = src.indexOf('chrome.notifications.onClicked.addListener');
if (clickStart < 0) throw new Error('onClicked marker missing');
const clickEnd = src.indexOf('\n});', clickStart);
if (clickEnd < 0) throw new Error('onClicked end missing');
const clickHandlerSrc = src.slice(clickStart, clickEnd + 4);

const sentMessages = [];
const created = [];
const cleared = [];
const panelOpens = [];
let clickListener = null;
const sandbox = {
  console,
  URL,
  __tabs: [{ windowId: 7 }],
  __windows: [{ id: 9, focused: true }, { id: 8, focused: false }],
  __tabsError: null,
  chrome: {
    runtime: {
      id: 'test-extension-id',
      lastError: null,
      getURL: (p = '') => 'chrome-extension://test-extension-id/' + p,
      sendMessage: (msg) => { sentMessages.push(msg); return Promise.resolve(); }
    },
    notifications: {
      create: (id, options, callback) => { created.push({ id, options }); if (callback) callback(); },
      clear: (id) => { cleared.push(id); },
      onClicked: { addListener: (fn) => { clickListener = fn; } }
    },
    tabs: { query: async () => { if (sandbox.__tabsError) throw sandbox.__tabsError; return sandbox.__tabs; } },
    windows: { getAll: async () => sandbox.__windows },
    sidePanel: { open: async (opts) => { panelOpens.push(opts); } }
  }
};
vm.createContext(sandbox);
vm.runInContext(
  extract(src, 'function extensionPage(sender) {') +
  extract(src, 'function gmailPage(sender) {') +
  extract(src, 'function eventCount(value) {') +
  extract(src, 'function publishOpenEvent(payload) {') +
  extract(src, 'function publishClickEvent(payload) {') +
  clickHandlerSrc,
  sandbox
);

(async () => {
  // Sender guards: only this extension's own pages and real Gmail pages.
  const base = 'chrome-extension://test-extension-id/';
  check('extensionPage accepts own panel page', sandbox.extensionPage({ id: 'test-extension-id', url: base + 'sidepanel.html' }) === true);
  check('extensionPage rejects foreign sender', sandbox.extensionPage({ id: 'other-id', url: base + 'sidepanel.html' }) === false);
  check('extensionPage rejects non-string url', sandbox.extensionPage({ id: 'test-extension-id', url: 42 }) === false);
  check('gmailPage accepts signed-in Gmail', sandbox.gmailPage({ id: 'test-extension-id', url: 'https://mail.google.com/mail/u/0/#inbox' }) === true);
  check('gmailPage rejects plain http', sandbox.gmailPage({ id: 'test-extension-id', url: 'http://mail.google.com/' }) === false);
  check('gmailPage rejects lookalike host', sandbox.gmailPage({ id: 'test-extension-id', url: 'https://mail.google.com.evil.example/' }) === false);
  check('gmailPage rejects invalid url', sandbox.gmailPage({ id: 'test-extension-id', url: 'not a url' }) === false);

  // Open alerts: one stable id per message, count folded into the text.
  sandbox.publishOpenEvent({ id: 'm1', subject: 'Quarterly report', openCount: 1, first: true });
  sandbox.publishOpenEvent({ id: 'm1', subject: 'Quarterly report', openCount: 2, first: false });
  check('open alerts share one notification id', created.filter(c => c.id === 'mail-view-open-m1').length === 2, JSON.stringify(created.map(c => c.id)));
  check('repeat open puts count in the same alert', (created[1].options.message || '').includes('Quarterly report') && created[1].options.message.includes('2 opens'), created[1].options.message);
  check('open alert shape', created[0].options.type === 'basic' && created[0].options.title === 'Email opened' && created[0].options.iconUrl === 'icons/icon128.png', JSON.stringify(created[0].options));
  const openEventMsg = sentMessages.filter(m => m.type === 'SERVICE_OPEN_EVENT').pop();
  check('panel open event forwarded sanitized', !!openEventMsg && openEventMsg.event.id === 'm1' && openEventMsg.event.openCount === 2 && openEventMsg.event.first === false, JSON.stringify(openEventMsg));

  sandbox.publishOpenEvent({ id: 'm2', subject: '', openCount: 1 });
  check('blank subject first open message', created[created.length - 1].options.message === 'A tracked email was opened.', created[created.length - 1].options.message);
  sandbox.publishOpenEvent({ id: 'm2', subject: '', openCount: 3 });
  check('blank subject repeat open message', created[created.length - 1].options.message === 'Open count: 3', created[created.length - 1].options.message);
  sandbox.publishOpenEvent({ id: 'm3', subject: 's'.repeat(200), openCount: 'x' });
  const lastOpen = sentMessages.filter(m => m.type === 'SERVICE_OPEN_EVENT').pop();
  check('open subject sliced to 120 and bad count defaults to 1', lastOpen.event.subject.length === 120 && lastOpen.event.openCount === 1, lastOpen.event.subject.length + '/' + lastOpen.event.openCount);
  sandbox.publishOpenEvent({ id: 'm3', subject: 'Null count', openCount: null });
  check('open null count defaults to 1', sentMessages.filter(m => m.type === 'SERVICE_OPEN_EVENT').pop().event.openCount === 1);
  sandbox.publishOpenEvent({ id: 'm3', subject: 'Negative count', openCount: -3 });
  check('open negative count defaults to 1', sentMessages.filter(m => m.type === 'SERVICE_OPEN_EVENT').pop().event.openCount === 1);
  sandbox.publishOpenEvent({ id: 'm3', subject: 'Fractional count', openCount: 2.9 });
  check('open fractional count truncates', sentMessages.filter(m => m.type === 'SERVICE_OPEN_EVENT').pop().event.openCount === 2);

  // Click alerts: same one-alert-per-message contract, URL sanitized.
  sandbox.publishClickEvent({ id: 'm1', subject: 'Quarterly report', url: 'https://example.com/a', clickCount: 1 });
  sandbox.publishClickEvent({ id: 'm1', subject: 'Quarterly report', url: 'https://example.com/a', clickCount: 5 });
  check('click alerts share one notification id', created.filter(c => c.id === 'mail-view-click-m1').length === 2, JSON.stringify(created.map(c => c.id)));
  const lastClickNote = created[created.length - 1];
  check('repeat click puts count in the same alert', lastClickNote.options.title === 'Link clicked' && lastClickNote.options.message.includes('Quarterly report') && lastClickNote.options.message.includes('5 clicks'), lastClickNote.options.message);
  sandbox.publishClickEvent({ id: 'm4', subject: '', url: 'https://example.com/' + 'a'.repeat(3000), clickCount: 1, linkId: 42 });
  const clickEventMsg = sentMessages.filter(m => m.type === 'SERVICE_CLICK_EVENT').pop();
  check('click event url sliced and non-string link id dropped', clickEventMsg.event.url.length === 2048 && clickEventMsg.event.linkId === null, clickEventMsg.event.url.length + '/' + clickEventMsg.event.linkId);
  check('blank subject first click message', created[created.length - 1].options.message === 'A tracked link was clicked.', created[created.length - 1].options.message);
  sandbox.publishClickEvent({ id: 'm5', subject: 'Zero count', url: 'https://example.com/', clickCount: 0 });
  check('click zero count defaults to 1', sentMessages.filter(m => m.type === 'SERVICE_CLICK_EVENT').pop().event.clickCount === 1);
  sandbox.publishClickEvent({ id: 'm5', subject: 'Fractional count', url: 'https://example.com/', clickCount: 4.7 });
  check('click fractional count truncates', sentMessages.filter(m => m.type === 'SERVICE_CLICK_EVENT').pop().event.clickCount === 4);

  // Notification click handling: dismiss, then open the panel.
  check('click listener registered', typeof clickListener === 'function');
  await clickListener('some-other-notification');
  check('unrelated notification click ignored', cleared.length === 0 && panelOpens.length === 0, JSON.stringify(panelOpens));
  await clickListener('mail-view-open-m1');
  check('alert click clears and opens panel on active window', cleared.includes('mail-view-open-m1') && panelOpens.length === 1 && panelOpens[0].windowId === 7, JSON.stringify(panelOpens));
  sandbox.__tabsError = new Error('no active tab');
  await clickListener('mail-view-click-m1');
  check('alert click falls back to focused window', panelOpens.length === 2 && panelOpens[1].windowId === 9, JSON.stringify(panelOpens));
  sandbox.__tabsError = null;

  console.log('NOTIFICATION PUBLISH RESULT pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(error => { console.error('ERROR', error); process.exit(2); });
