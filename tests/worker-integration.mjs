// Local Worker integration checks (not a unit test, needs a local server).
// Run from worker/ after applying local migrations. Clear every table, not
// just settings: the idempotency checks reuse fixed clientRequestId keys and
// the calendar checks use fixed sent dates, so rows from an earlier run make
// those checks fail on replayed records and doubled bucket counts.
//   npx wrangler d1 execute mail-tracker --local --config wrangler.jsonc --command "DELETE FROM clicks; DELETE FROM open_events; DELETE FROM notification_jobs; DELETE FROM links; DELETE FROM messages; DELETE FROM settings;"
//   npx wrangler dev --local --port 8799 --var API_TOKEN:test-token-local --var ALERT_TO:owner@example.com
// Then, in another shell: node tests/worker-integration.mjs
// Uses only the fake local token above. Reminder DST, late-open cancellation,
// and concurrency readbacks additionally need local D1 queries; see
// docs/active-fixes-checklist.md status log for the recorded run.

const BASE = 'http://127.0.0.1:8799';
const TOKEN = 'test-token-local';
let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + String(extra).slice(0, 400) : '')); }
}
async function api(path, opts = {}) {
  const headers = { 'content-type': 'application/json', ...(opts.headers || {}) };
  if (opts.auth !== false) headers.authorization = 'Bearer ' + (opts.token || TOKEN);
  const res = await fetch(BASE + path, { method: opts.method || 'GET', headers, body: opts.body ? JSON.stringify(opts.body) : undefined, redirect: 'manual' });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, json, text };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function detail(id) { const r = await api('/api/messages/' + id); return r.json; }
async function waitFor(name, fn, tries = 20) {
  for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await sleep(250); }
  console.log('TIMEOUT waiting: ' + name); return null;
}
const ORIG1 = 'https://example.com/path/page?x=1&y=two%20words#frag-ment';
const ORIG2 = 'http://sub.example.org/other?q=3';

async function main() {
  // Auth
  let r = await api('/api/settings', { auth: false });
  check('no token 401', r.status === 401, r.status);
  r = await api('/api/settings', { token: 'wrong-token' });
  check('bad token 401', r.status === 401, r.status);
  r = await api('/api/settings');
  check('good token 200', r.status === 200, r.status);
  check('defaults autoTrack true', r.json && r.json.settings && r.json.settings.autoTrackEnabled === true, JSON.stringify(r.json && r.json.settings));
  check('defaults timezone empty', r.json.settings.timezone === '', JSON.stringify(r.json.settings.timezone));
  // Settings timezone/locale
  r = await api('/api/settings', { method: 'PUT', body: { timezone: 'America/New_York', locale: 'en-US' } });
  check('put tz/locale 200', r.status === 200 && r.json.settings.timezone === 'America/New_York' && r.json.settings.locale === 'en-US', JSON.stringify(r.json));
  r = await api('/api/settings', { method: 'PUT', body: { timezone: 'Not/AZone' } });
  check('invalid timezone 400', r.status === 400, r.status);
  r = await api('/api/settings', { method: 'PUT', body: { locale: 'en US!!' } });
  check('invalid locale 400', r.status === 400, r.status);
  r = await api('/api/settings', { method: 'PUT', body: { reminder24Enabled: 'false' } });
  check('string boolean setting 400', r.status === 400, r.status);
  r = await api('/api/settings', { method: 'PUT', body: { unknownSetting: true } });
  check('unknown setting only 400', r.status === 400, r.status);
  r = await api('/api/settings', { method: 'PUT', body: { timezone: 123 } });
  check('numeric timezone 400', r.status === 400, r.status);
  r = await api('/api/settings', { method: 'PUT', body: { locale: 123 } });
  check('numeric locale 400', r.status === 400, r.status);
  r = await api('/api/settings', { method: 'PUT', body: { timezone: ' America/New_York ' } });
  check('padded timezone trimmed 200', r.status === 200 && r.json.settings.timezone === 'America/New_York', JSON.stringify(r.json));
  r = await api('/api/settings', { method: 'PUT', body: { reminder24Enabled: false } });
  check('boolean setting still works', r.status === 200 && r.json.settings.reminder24Enabled === false, JSON.stringify(r.json));
  r = await api('/api/settings', { method: 'PUT', body: { reminder24Enabled: true } });

  // Create message with blank subject and 2 links
  r = await api('/api/messages', { method: 'POST', body: { subject: '', recipients: ['person@example.com'], links: [ORIG1, ORIG2] } });
  check('create 201', r.status === 201, JSON.stringify(r.json));
  const msg = r.json;
  check('two links created', msg.links && msg.links.length === 2, JSON.stringify(msg.links));
  const link1 = msg.links[0], link2 = msg.links[1];

  // Create idempotency: same clientRequestId replays the same record
  const idemBody = { subject: 'Idem test', recipients: ['idem@example.com'], links: [ORIG1] };
  r = await api('/api/messages', { method: 'POST', body: { ...idemBody, clientRequestId: 'idem-test-key-0001' } });
  check('idem create 201', r.status === 201 && !!r.json.id, JSON.stringify(r.json));
  const idemFirst = r.json;
  r = await api('/api/messages', { method: 'POST', body: { ...idemBody, clientRequestId: 'idem-test-key-0001' } });
  check('idem replay 200 same id', r.status === 200 && r.json.id === idemFirst.id, r.status + ' ' + JSON.stringify(r.json));
  check('idem replay same links', r.json.links && r.json.links.length === 1 &&
    r.json.links[0].id === idemFirst.links[0].id &&
    r.json.links[0].redirectUrl === idemFirst.links[0].redirectUrl, JSON.stringify(r.json.links));
  check('idem replay same pixel', r.json.pixelUrl === idemFirst.pixelUrl, r.json.pixelUrl);
  r = await api('/api/messages', { method: 'POST', body: { ...idemBody, subject: 'Different', clientRequestId: 'idem-test-key-0001' } });
  check('idem key reuse different content 409', r.status === 409, r.status);
  r = await api('/api/messages', { method: 'POST', body: { ...idemBody, clientRequestId: 'idem-test-key-0002' } });
  check('idem new key new record', r.status === 201 && r.json.id !== idemFirst.id, r.status + ' ' + JSON.stringify(r.json));
  r = await api('/api/messages', { method: 'POST', body: { ...idemBody, clientRequestId: 12345 } });
  check('idem numeric key 400', r.status === 400, r.status);
  r = await api('/api/messages', { method: 'POST', body: { ...idemBody, clientRequestId: 'bad key!' } });
  check('idem bad-charset key 400', r.status === 400, r.status);
  r = await api('/api/messages', { method: 'POST', body: { ...idemBody, clientRequestId: 'short' } });
  check('idem too-short key 400', r.status === 400, r.status);
  r = await api('/api/messages', { method: 'POST', body: { ...idemBody } });
  const idemNoKey1 = r.json.id;
  r = await api('/api/messages', { method: 'POST', body: { ...idemBody } });
  check('no key still creates fresh records', r.status === 201 && r.json.id !== idemNoKey1, r.status);
  // Replay after the record was sent still returns the same record
  r = await api('/api/messages/' + idemFirst.id + '/sent', { method: 'POST', body: {} });
  check('idem record marks sent', r.status === 200, r.status);
  r = await api('/api/messages', { method: 'POST', body: { ...idemBody, clientRequestId: 'idem-test-key-0001' } });
  check('idem replay after sent returns same record', r.status === 200 && r.json.id === idemFirst.id, r.status + ' ' + JSON.stringify(r.json));
  // Concurrent creates with the same key resolve to one record, no errors
  const raceBody = { subject: 'Race test', recipients: ['race@example.com'], links: [ORIG2], clientRequestId: 'idem-race-key-0001' };
  const raceResults = await Promise.all(Array.from({ length: 6 }, () =>
    api('/api/messages', { method: 'POST', body: raceBody })));
  const raceIds = new Set(raceResults.map(x => x.json && x.json.id));
  check('concurrent same-key creates share one id', raceIds.size === 1 &&
    raceResults.every(x => x.status === 200 || x.status === 201),
    JSON.stringify(raceResults.map(x => x.status)));
  check('concurrent same-key creates have no 500', raceResults.every(x => x.status !== 500),
    JSON.stringify(raceResults.map(x => x.status)));

  // Redirect before sent: exact URL, no click recorded
  let red = await fetch(BASE + '/r/' + link1.id, { redirect: 'manual' });
  check('pre-send redirect 302 exact', red.status === 302 && red.headers.get('location') === ORIG1, red.status + ' ' + red.headers.get('location'));
  await sleep(600);
  let d = await detail(msg.id);
  check('pre-send click count 0', d.clickCount === 0, d.clickCount);
  // Pixel before sent: no open
  let pix = await fetch(BASE + '/p/' + msg.id + '.gif', { headers: { 'user-agent': 'test-agent' } });
  check('pre-send pixel 200 gif', pix.status === 200 && (pix.headers.get('content-type') || '').includes('image/gif'), pix.status);
  await sleep(400);
  d = await detail(msg.id);
  check('pre-send open count 0', Number(d.openCount) === 0, d.openCount);
  check('sentAt null before send', !d.sentAt, d.sentAt);

  // Mark sent with RFC id
  r = await api('/api/messages/' + msg.id + '/sent', { method: 'POST', body: { subject: '', rfcMessageId: '<abc123@example.com>' } });
  check('sent 200 with rfc bracketed', r.status === 200 && r.json.rfcMessageId === '<abc123@example.com>' && !!r.json.sentAt, JSON.stringify(r.json));
  const firstSentAt = r.json.sentAt;
  // Idempotent retry with a future scheduledAt must not move sentAt
  const futureRetry = new Date(Date.now() + 3600e3).toISOString();
  r = await api('/api/messages/' + msg.id + '/sent', { method: 'POST', body: { scheduledAt: futureRetry } });
  check('idempotent retry preserves sentAt', r.json && r.json.sentAt === firstSentAt, JSON.stringify(r.json));
  // Retry backfills a still-blank subject but never clears a filled one
  r = await api('/api/messages/' + msg.id + '/sent', { method: 'POST', body: { subject: 'Backfilled subject' } });
  d = await detail(msg.id);
  check('retry backfills blank subject', d.subject === 'Backfilled subject', d.subject);
  r = await api('/api/messages/' + msg.id + '/sent', { method: 'POST', body: { subject: '' } });
  d = await detail(msg.id);
  check('empty retry subject does not clear stored subject', d.subject === 'Backfilled subject', d.subject);
  // RFC id backfills when missing and never overwrites once set
  r = await api('/api/messages', { method: 'POST', body: { subject: 'RFC backfill test', recipients: ['rfc@example.com'] } });
  const rfcMsg = r.json;
  await api('/api/messages/' + rfcMsg.id + '/sent', { method: 'POST', body: {} });
  r = await api('/api/messages/' + rfcMsg.id + '/sent', { method: 'POST', body: { rfcMessageId: '<retry@example.com>' } });
  check('retry backfills rfc id', r.json && r.json.rfcMessageId === '<retry@example.com>', JSON.stringify(r.json));
  r = await api('/api/messages/' + rfcMsg.id + '/sent', { method: 'POST', body: { rfcMessageId: '<other@example.com>' } });
  check('second rfc retry keeps first id', r.json && r.json.rfcMessageId === '<retry@example.com>', JSON.stringify(r.json));

  // Redirect after sent: exact URL incl query/fragment, click persisted
  red = await fetch(BASE + '/r/' + link1.id, { redirect: 'manual' });
  check('post-send redirect 302 exact', red.status === 302 && red.headers.get('location') === ORIG1, red.headers.get('location'));
  d = await waitFor('click count 1', async () => { const x = await detail(msg.id); return x.clickCount === 1 ? x : null; });
  check('click persisted count 1', !!d && d.clickCount === 1, d && d.clickCount);
  check('detail rfc exposed', d && d.rfcMessageId === '<abc123@example.com>', d && d.rfcMessageId);
  check('link1 clickCount 1', d && d.links.find(l => l.id === link1.id).clickCount === 1, JSON.stringify(d && d.links));
  check('timeline has clicked', d && d.timeline.some(t => t.type === 'clicked' && t.url === ORIG1), JSON.stringify(d && d.timeline));
  red = await fetch(BASE + '/r/' + link1.id, { redirect: 'manual' });
  d = await waitFor('click count 2', async () => { const x = await detail(msg.id); return x.clickCount === 2 ? x : null; });
  check('second click count 2', !!d && d.clickCount === 2, d && d.clickCount);

  // Self-addressed message: clicks redirect but do not record, mirroring
  // self-open suppression at the pixel route (owner is the only recipient).
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Self click test', recipients: ['owner@example.com'], links: [ORIG1] } });
  const selfClick = r.json;
  await api('/api/messages/' + selfClick.id + '/sent', { method: 'POST', body: {} });
  red = await fetch(BASE + '/r/' + selfClick.links[0].id, { redirect: 'manual' });
  check('self-addressed click still redirects exact', red.status === 302 && red.headers.get('location') === ORIG1, red.headers.get('location'));
  await sleep(600);
  d = await detail(selfClick.id);
  check('self-addressed click count 0', d.clickCount === 0, d.clickCount);
  // A normal recipient message clicked with a Gmail web Referer still
  // counts: the pixel route's Referer guard must not be mirrored to clicks.
  red = await fetch(BASE + '/r/' + link1.id, { redirect: 'manual', headers: { referer: 'https://mail.google.com/mail/u/0/#inbox' } });
  check('gmail-referer click still redirects exact', red.status === 302 && red.headers.get('location') === ORIG1, red.headers.get('location'));
  d = await waitFor('click count 3', async () => { const x = await detail(msg.id); return x.clickCount === 3 ? x : null; });
  check('gmail-referer click counted', !!d && d.clickCount === 3, d && d.clickCount);

  // Scheduled message: future sent_at blocks pixel and click until time arrives.
  // Arrival is simulated later by moving sent_at in local D1 only (labeled simulation).
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Sched test', recipients: ['sched@example.com'], links: [ORIG2] } });
  const sched = r.json;
  const schedAt = new Date(Date.now() + 3600e3).toISOString();
  r = await api('/api/messages/' + sched.id + '/sent', { method: 'POST', body: { scheduledAt: schedAt } });
  check('scheduled sentAt is future stamp', r.json && Math.abs(Date.parse(r.json.sentAt) - Date.parse(schedAt)) < 2000, JSON.stringify(r.json));
  red = await fetch(BASE + '/r/' + sched.links[0].id, { redirect: 'manual' });
  check('scheduled pre-time redirect still exact', red.status === 302 && red.headers.get('location') === ORIG2, red.headers.get('location'));
  await sleep(600);
  d = await detail(sched.id);
  check('scheduled pre-time click 0', d.clickCount === 0, d.clickCount);
  pix = await fetch(BASE + '/p/' + sched.id + '.gif', { headers: { 'user-agent': 'test-agent' } });
  await sleep(400);
  d = await detail(sched.id);
  check('scheduled pre-time open 0', Number(d.openCount) === 0, d.openCount);
  console.log('SCHED_ID ' + sched.id);
  console.log('SCHED_LINK ' + sched.links[0].id);

  // Reminder timing: sent 25h ago via scheduledAt in the past; reminder24 due at sent+24h = about 1h ago.
  const pastSent = new Date(Date.now() - 25 * 3600e3).toISOString();
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Reminder test', recipients: ['rem@example.com'] } });
  const rem = r.json;
  r = await api('/api/messages/' + rem.id + '/sent', { method: 'POST', body: { scheduledAt: pastSent } });
  check('past scheduledAt accepted as sentAt', r.json && Math.abs(Date.parse(r.json.sentAt) - Date.parse(pastSent)) < 2000, JSON.stringify(r.json));
  console.log('REM_ID ' + rem.id);
  console.log('REM_SENT ' + r.json.sentAt);

  // Per-kind reminder gating: with only reminder48 disabled at send time,
  // the sent marker must insert reminder24 and reminder72 jobs but no
  // reminder48 job. Job rows are read back from local D1 by the driver
  // using the printed id, same pattern as the DST readbacks below.
  r = await api('/api/settings', { method: 'PUT', body: { reminder48Enabled: false } });
  check('reminder48 disabled before send', r.status === 200 && r.json.settings.reminder48Enabled === false, JSON.stringify(r.json && r.json.settings));
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Per-kind reminder', recipients: ['perkind@example.com'] } });
  const perkind = r.json;
  r = await api('/api/messages/' + perkind.id + '/sent', { method: 'POST', body: { scheduledAt: pastSent } });
  check('per-kind message sent', r.status === 200 && !!r.json.sentAt, JSON.stringify(r.json));
  r = await api('/api/settings', { method: 'PUT', body: { reminder48Enabled: true } });
  check('reminder48 restored after send', r.status === 200 && r.json.settings.reminder48Enabled === true, JSON.stringify(r.json && r.json.settings));
  console.log('PERKIND_ID ' + perkind.id);

  // Self-addressed suppression vs control
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Self test', recipients: ['owner@example.com'] } });
  const selfMsg = r.json;
  await api('/api/messages/' + selfMsg.id + '/sent', { method: 'POST', body: {} });
  pix = await fetch(BASE + '/p/' + selfMsg.id + '.gif', { headers: { 'user-agent': 'test-agent' } });
  await sleep(600);
  d = await detail(selfMsg.id);
  check('self-addressed pixel suppressed', Number(d.openCount) === 0, d.openCount);
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Other test', recipients: ['other@example.com'] } });
  const otherMsg = r.json;
  await api('/api/messages/' + otherMsg.id + '/sent', { method: 'POST', body: {} });
  pix = await fetch(BASE + '/p/' + otherMsg.id + '.gif', { headers: { 'user-agent': 'test-agent' } });
  d = await waitFor('control open 1', async () => { const x = await detail(otherMsg.id); return Number(x.openCount) === 1 ? x : null; });
  check('other recipient pixel counted', !!d && Number(d.openCount) === 1, d && d.openCount);

  // Sender's own Gmail view carries a mail.google.com Referer and must not
  // count as a recipient open, while a referer-free fetch of the same
  // pixel does count. This is separate from self-addressed suppression.
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Referer test', recipients: ['referer@example.com'] } });
  const refMsg = r.json;
  await api('/api/messages/' + refMsg.id + '/sent', { method: 'POST', body: {} });
  pix = await fetch(BASE + '/p/' + refMsg.id + '.gif', { headers: { 'user-agent': 'test-agent', referer: 'https://mail.google.com/mail/u/0/#sent' } });
  await sleep(800);
  d = await detail(refMsg.id);
  check('gmail-referer pixel suppressed', Number(d.openCount) === 0, d.openCount);
  pix = await fetch(BASE + '/p/' + refMsg.id + '.gif', { headers: { 'user-agent': 'test-agent' } });
  d = await waitFor('referer control open 1', async () => { const x = await detail(refMsg.id); return Number(x.openCount) === 1 ? x : null; });
  check('referer-free pixel counted after suppression', !!d && Number(d.openCount) === 1, d && d.openCount);

  // Pagination beyond the first page (background follows these pages)
  const p1 = await api('/api/messages?limit=2&offset=0');
  check('list page1 limit2 hasMore', !!(p1.json && p1.json.rows.length === 2 && p1.json.hasMore === true && p1.json.limit === 2 && p1.json.offset === 0), JSON.stringify(p1.json && {n: p1.json.rows.length, hasMore: p1.json.hasMore, limit: p1.json.limit, offset: p1.json.offset}));
  const p2 = await api('/api/messages?limit=2&offset=2');
  const ids1 = (p1.json.rows || []).map(x => x.id); const ids2 = (p2.json.rows || []).map(x => x.id);
  check('list page2 disjoint from page1', ids2.length === 2 && ids2.every(id => !ids1.includes(id)), ids1.join(',') + ' | ' + ids2.join(','));
  const pFar = await api('/api/messages?limit=2&offset=100000');
  check('list beyond end empty no hasMore', !!(pFar.json && pFar.json.rows.length === 0 && pFar.json.hasMore === false), JSON.stringify(pFar.json));
  const pAll = await api('/api/messages');
  check('list default limit 1000', !!(pAll.json && pAll.json.limit === 1000), pAll.json && pAll.json.limit);
  // Pagination parameters clamp instead of trusting raw input: garbage
  // falls back to defaults, zero and negative limits become 1, oversized
  // limits cap at 1000, and fractional limits truncate.
  let pp = await api('/api/messages?limit=abc&offset=xyz');
  check('list garbage limit offset defaults', !!(pp.json && pp.json.limit === 1000 && pp.json.offset === 0), JSON.stringify(pp.json && {limit: pp.json.limit, offset: pp.json.offset}));
  pp = await api('/api/messages?limit=0');
  check('list zero limit clamps to 1', !!(pp.json && pp.json.limit === 1 && pp.json.rows.length === 1), JSON.stringify(pp.json && {limit: pp.json.limit, n: pp.json.rows.length}));
  pp = await api('/api/messages?limit=99999');
  check('list oversized limit caps at 1000', !!(pp.json && pp.json.limit === 1000), pp.json && pp.json.limit);
  pp = await api('/api/messages?limit=2.9&offset=-3');
  check('list fractional limit truncates and negative offset floors', !!(pp.json && pp.json.limit === 2 && pp.json.offset === 0), JSON.stringify(pp.json && {limit: pp.json.limit, offset: pp.json.offset}));

  // Reminder DST exactness: due_at values are read back from local D1 by the driver.
  const dstCases = [
    ['DST_SPRING', '2026-03-08T06:30:00.000Z'],
    ['DST_FALL', '2026-11-01T05:30:00.000Z']
  ];
  for (const [tag, sentAt] of dstCases) {
    r = await api('/api/messages', { method: 'POST', body: { subject: 'DST ' + tag, recipients: ['dst@example.com'] } });
    const dstMsg = r.json;
    r = await api('/api/messages/' + dstMsg.id + '/sent', { method: 'POST', body: { scheduledAt: sentAt } });
    check(tag + ' sentAt exact', r.json && r.json.sentAt === sentAt, JSON.stringify(r.json));
    const baseMs = Date.parse(sentAt);
    for (const hours of [24, 48, 72]) {
      console.log(tag + '_EXPECT_' + hours + ' ' + new Date(baseMs + hours * 3600e3).toISOString());
    }
    console.log(tag + '_ID ' + dstMsg.id);
  }

  // Late open landing before the due reminder is processed must cancel it.
  const lateSent = new Date(Date.now() - 25 * 3600e3).toISOString();
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Late open', recipients: ['late@example.com'] } });
  const lateMsg = r.json;
  await api('/api/messages/' + lateMsg.id + '/sent', { method: 'POST', body: { scheduledAt: lateSent } });
  pix = await fetch(BASE + '/p/' + lateMsg.id + '.gif', { headers: { 'user-agent': 'late-agent' } });
  d = await waitFor('late open counted', async () => { const x = await detail(lateMsg.id); return Number(x.openCount) === 1 ? x : null; });
  check('late open counted before reminder processed', !!d, d && d.openCount);
  console.log('LATEOPEN_ID ' + lateMsg.id);

  // Concurrency target: driver parks every other job, forces this reminder due,
  // fires two scheduled passes at once, and expects exactly one claim.
  const concSent = new Date(Date.now() - 30 * 3600e3).toISOString();
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Concurrency', recipients: ['conc@example.com'] } });
  const concMsg = r.json;
  await api('/api/messages/' + concMsg.id + '/sent', { method: 'POST', body: { scheduledAt: concSent } });
  console.log('CONC_ID ' + concMsg.id);

  // Best Time calendar analytics: shape, Monday week start, and no past
  // suggestions for the current week (offset 0 here means UTC days).
  const slotMs = sg => { const parts = sg.date.split('-').map(Number); return Date.UTC(parts[0], parts[1] - 1, parts[2], sg.hour, 0, 0); };
  r = await api('/api/analytics/best-time-calendar?utcOffsetMinutes=0');
  check('calendar current week 200', r.status === 200 && r.json && Array.isArray(r.json.days) && r.json.days.length === 7, JSON.stringify(r.json).slice(0, 300));
  check('calendar current week suggestions future', r.json.suggestions.length > 0 &&
    r.json.suggestions.every(sg => slotMs(sg) > Date.now()), JSON.stringify(r.json.suggestions));
  check('calendar weekStart is monday', r.json.days[0].weekday === 1, r.json.days[0].weekday);
  check('calendar suggestion sources labeled', r.json.suggestions.every(sg => sg.source === 'history' || sg.source === 'fallback'), JSON.stringify(r.json.suggestions));
  r = await api('/api/analytics/best-time-calendar?utcOffsetMinutes=0&date=2026-01-05');
  check('calendar past week 200 with 7 days', r.status === 200 && r.json.days.length === 7 && r.json.weekStart === '2026-01-05', r.json.weekStart);
  r = await api('/api/analytics/best-time-calendar?utcOffsetMinutes=0&date=2026-01-05&tz=America%2FNew_York');
  check('calendar tz param resolves zone', r.status === 200 && r.json.timeZone === 'America/New_York', r.json && r.json.timeZone);
  r = await api('/api/analytics/best-time?utcOffsetMinutes=0');
  check('best-time suggestions future and labeled', r.status === 200 && r.json.suggestions.length === 3 &&
    r.json.suggestions.every(sg => (sg.source === 'history' || sg.source === 'fallback') && slotMs(sg) > Date.now()), JSON.stringify(r.json.suggestions));

  // Offset clamps, malformed date fallback, and IANA zone fallback.
  r = await api('/api/analytics/best-time-calendar?utcOffsetMinutes=99999');
  check('calendar offset clamps to 840', r.status === 200 && r.json.utcOffsetMinutes === 840, r.json && r.json.utcOffsetMinutes);
  r = await api('/api/analytics/best-time-calendar?utcOffsetMinutes=-99999');
  check('calendar offset clamps to -720', r.status === 200 && r.json.utcOffsetMinutes === -720, r.json && r.json.utcOffsetMinutes);
  r = await api('/api/analytics/best-time?utcOffsetMinutes=90.9');
  check('best-time offset truncates fraction', r.status === 200 && r.json.utcOffsetMinutes === 90, r.json && r.json.utcOffsetMinutes);
  r = await api('/api/analytics/best-time-calendar?utcOffsetMinutes=0&date=2026-13-45');
  check('calendar malformed date falls back to a monday week', r.status === 200 && r.json.days.length === 7 && r.json.days[0].weekday === 1 && r.json.weekStart === r.json.days[0].date, r.json && r.json.weekStart);
  r = await api('/api/analytics/best-time-calendar?utcOffsetMinutes=0&tz=Not%2FAZone');
  check('calendar invalid tz param falls back to stored zone', r.status === 200 && r.json.timeZone === 'America/New_York', r.json && r.json.timeZone);

  // DST bucketing: winter 14:00Z is 9:00 EST, summer 13:00Z is 9:00 EDT.
  r = await api('/api/messages', { method: 'POST', body: { subject: 'DST winter', recipients: ['dst-winter@example.com'] } });
  const dstWinter = r.json;
  r = await api('/api/messages/' + dstWinter.id + '/sent', { method: 'POST', body: { scheduledAt: '2026-01-05T14:00:00Z' } });
  check('dst winter sent mark accepted', r.status === 200, r.status);
  r = await api('/api/messages', { method: 'POST', body: { subject: 'DST summer', recipients: ['dst-summer@example.com'] } });
  const dstSummer = r.json;
  r = await api('/api/messages/' + dstSummer.id + '/sent', { method: 'POST', body: { scheduledAt: '2026-07-06T13:00:00Z' } });
  check('dst summer sent mark accepted', r.status === 200, r.status);
  const calDayOf = (payload, ds) => payload.days.find(x => x.date === ds);
  r = await api('/api/analytics/best-time-calendar?date=2026-01-05&tz=America%2FNew_York');
  check('calendar buckets winter send at 9 EST', r.status === 200 && calDayOf(r.json, '2026-01-05') && calDayOf(r.json, '2026-01-05').sentCount === 1 && calDayOf(r.json, '2026-01-05').sentByHour[9] === 1 && calDayOf(r.json, '2026-01-05').sentByHour[14] === 0, JSON.stringify(calDayOf(r.json, '2026-01-05')));
  r = await api('/api/analytics/best-time-calendar?date=2026-07-06&tz=America%2FNew_York');
  check('calendar buckets summer send at 9 EDT', r.status === 200 && calDayOf(r.json, '2026-07-06') && calDayOf(r.json, '2026-07-06').sentCount === 1 && calDayOf(r.json, '2026-07-06').sentByHour[9] === 1 && calDayOf(r.json, '2026-07-06').sentByHour[13] === 0, JSON.stringify(calDayOf(r.json, '2026-07-06')));

  // Fixed-offset path: with no stored zone, a fixed -300 offset puts the
  // summer send at hour 8, which proves the zone path above is DST aware.
  r = await api('/api/settings', { method: 'PUT', body: { timezone: '' } });
  check('clear stored timezone accepted', r.status === 200 && r.json.settings.timezone === '', r.status);
  r = await api('/api/analytics/best-time-calendar?date=2026-07-06&utcOffsetMinutes=-300');
  check('calendar fixed offset buckets summer at 8', r.status === 200 && r.json.timeZone === null && calDayOf(r.json, '2026-07-06').sentByHour[8] === 1 && calDayOf(r.json, '2026-07-06').sentByHour[9] === 0, JSON.stringify(calDayOf(r.json, '2026-07-06')));
  r = await api('/api/analytics/best-time-calendar?date=2026-01-05&utcOffsetMinutes=0');
  check('calendar zero offset buckets winter at UTC hour', r.status === 200 && r.json.timeZone === null && calDayOf(r.json, '2026-01-05').sentByHour[14] === 1, JSON.stringify(calDayOf(r.json, '2026-01-05')));
  r = await api('/api/settings', { method: 'PUT', body: { timezone: 'America/New_York' } });
  check('restore stored timezone', r.status === 200 && r.json.settings.timezone === 'America/New_York', r.status);

  // Input validation: link schemes, credential URLs, scheduledAt bounds,
  // and detail payload must not expose ip_hash or user_agent.
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Bad scheme', recipients: ['bad@example.com'], links: ['javascript:alert(1)'] } });
  check('javascript link rejected 400', r.status === 400, r.status);
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Cred url', recipients: ['bad@example.com'], links: ['https://user:pass@example.com/x'] } });
  check('credential url rejected 400', r.status === 400, r.status);
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Oversized', recipients: ['big@example.com'], links: ['https://example.com/' + 'a'.repeat(300000)] } });
  check('oversized body rejected 400', r.status === 400, r.status);
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Ftp link', recipients: ['bad@example.com'], links: ['ftp://example.com/file'] } });
  check('ftp link rejected 400', r.status === 400, r.status);
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Bounds test', recipients: ['bounds@example.com'] } });
  const boundsMsg = r.json;
  r = await api('/api/messages/' + boundsMsg.id + '/sent', { method: 'POST', body: { scheduledAt: new Date(Date.now() + 400 * 24 * 3600e3).toISOString() } });
  check('scheduledAt beyond 366 days rejected 400', r.status === 400, r.status);
  r = await api('/api/messages/' + boundsMsg.id + '/sent', { method: 'POST', body: { scheduledAt: 'not-a-date' } });
  check('garbage scheduledAt rejected 400', r.status === 400, r.status);
  // Structural validation on create and the sent marker, plus unknown
  // message lookups. The bounds message above was never marked sent (both
  // scheduledAt posts were rejected), so reuse it for the sent checks.
  r = await api('/api/messages', { method: 'POST', body: { subject: 'No recipients', recipients: [] } });
  check('empty recipients rejected 400', r.status === 400, r.status);
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Blank recipient', recipients: ['   '] } });
  check('blank recipient rejected 400', r.status === 400, r.status);
  r = await api('/api/messages', { method: 'POST', body: { subject: 123, recipients: ['num@example.com'] } });
  check('numeric subject rejected 400', r.status === 400, r.status);
  r = await api('/api/messages', { method: 'POST', body: { subject: 's'.repeat(999), recipients: ['long@example.com'] } });
  check('oversized subject rejected 400', r.status === 400, r.status);
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Links not array', recipients: ['links@example.com'], links: 'https://example.com/x' } });
  check('non-array links rejected 400', r.status === 400, r.status);
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Too many links', recipients: ['links@example.com'], links: Array.from({ length: 51 }, (_, i) => 'https://example.com/' + i) } });
  check('51 links rejected 400', r.status === 400, r.status);
  r = await api('/api/messages/' + boundsMsg.id + '/sent', { method: 'POST', body: { scheduledAt: 123 } });
  check('numeric scheduledAt rejected 400', r.status === 400, r.status);
  r = await api('/api/messages/' + boundsMsg.id + '/sent', { method: 'POST', body: { rfcMessageId: 123 } });
  check('numeric rfcMessageId rejected 400', r.status === 400, r.status);
  r = await api('/api/messages/' + boundsMsg.id + '/sent', { method: 'POST', body: { rfcMessageId: 'a b@example.com' } });
  check('space rfcMessageId rejected 400', r.status === 400, r.status);
  r = await api('/api/messages/abc/sent', { method: 'POST', body: {} });
  check('malformed sent id 404', r.status === 404, r.status);
  r = await api('/api/messages/11111111-2222-4333-8444-555555555555');
  check('unknown detail id 404', r.status === 404, r.status);
  r = await api('/api/messages/11111111-2222-4333-8444-555555555555/links');
  check('unknown links id 404', r.status === 404, r.status);

  // Server-backed tracking toggles gate creation: global tracking off
  // rejects new records, and link tracking off creates the record with
  // no tracked links. Restore both afterwards for later runs in-process.
  r = await api('/api/settings', { method: 'PUT', body: { globalTrackingEnabled: false } });
  check('global tracking can be disabled', r.status === 200 && r.json.settings.globalTrackingEnabled === false, JSON.stringify(r.json && r.json.settings));
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Gate test', recipients: ['gate@example.com'] } });
  check('create rejected 403 while global tracking off', r.status === 403, r.status);
  r = await api('/api/settings', { method: 'PUT', body: { globalTrackingEnabled: true } });
  check('global tracking restored', r.status === 200 && r.json.settings.globalTrackingEnabled === true, JSON.stringify(r.json && r.json.settings));
  r = await api('/api/settings', { method: 'PUT', body: { linkTrackingEnabled: false } });
  check('link tracking can be disabled', r.status === 200 && r.json.settings.linkTrackingEnabled === false, JSON.stringify(r.json && r.json.settings));
  r = await api('/api/messages', { method: 'POST', body: { subject: 'No links gate', recipients: ['gate@example.com'], links: [ORIG1] } });
  check('create with link tracking off drops links', r.status === 201 && Array.isArray(r.json.links) && r.json.links.length === 0, JSON.stringify(r.json));
  const gateDetail = await detail(r.json && r.json.id);
  check('stored detail confirms no links', !!gateDetail && Array.isArray(gateDetail.links) && gateDetail.links.length === 0, JSON.stringify(gateDetail && gateDetail.links));
  r = await api('/api/settings', { method: 'PUT', body: { linkTrackingEnabled: true } });
  check('link tracking restored', r.status === 200 && r.json.settings.linkTrackingEnabled === true, JSON.stringify(r.json && r.json.settings));
  const dr = await api('/api/messages/' + msg.id);
  const firstClick = dr.json && dr.json.clicks && dr.json.clicks[0];
  check('detail payload excludes ip_hash and user_agent', !!firstClick && !dr.text.includes('ip_hash') && !dr.text.includes('user_agent') && !('ipHash' in firstClick) && !('userAgent' in firstClick), JSON.stringify(firstClick));

  // Detail links keep insertion order for same-timestamp batches.
  r = await api('/api/messages', { method: 'POST', body: { subject: 'Link order', recipients: ['order@example.com'], links: [ORIG1, ORIG2, 'https://example.com/third'] } });
  const orderMsg = r.json;
  const od = await detail(orderMsg.id);
  check('detail links insertion order', !!od && Array.isArray(od.links) && od.links.length === 3 &&
    od.links[0].url === ORIG1 && od.links[1].url === ORIG2 && od.links[2].url === 'https://example.com/third', JSON.stringify(od && od.links));
  // Standalone links endpoint mirrors the detail link list, and bad
  // lookups fail closed with 404 instead of a platform error.
  r = await api('/api/messages/' + orderMsg.id + '/links');
  check('links endpoint lists stored links with counts', r.status === 200 && Array.isArray(r.json.links) && r.json.links.length === 3 &&
    r.json.links[0].url === ORIG1 && r.json.links.every(l => l.clickCount === 0 && l.lastClickedAt === null), JSON.stringify(r.json));
  r = await api('/api/messages/abc');
  check('malformed detail id 404', r.status === 404, r.status);
  r = await api('/api/nope');
  check('unknown api route 404', r.status === 404, r.status);
  r = await api('/nope');
  check('non-api path 404', r.status === 404, r.status);

  // Templates removed
  r = await api('/api/templates');
  check('templates GET 404', r.status === 404, r.status);
  r = await api('/api/templates', { method: 'POST', body: { name: 'x' } });
  check('templates POST 404', r.status === 404, r.status);

  // Oversized raw body: the bounded read returns null past 256 KiB, so
  // create and settings reject with 400 and the sent marker names the cause.
  r = await api('/api/messages', { method: 'POST', body: { subject: 'x'.repeat(300000), recipients: ['a@example.com'] } });
  check('oversized create body rejected 400', r.status === 400, r.status);
  r = await api('/api/messages/123e4567-e89b-42d3-a456-426614174000/sent', { method: 'POST', body: { subject: 'x'.repeat(300000) } });
  check('oversized sent body rejected 400', r.status === 400 && r.json && r.json.error === 'Request body too large', JSON.stringify(r.json));
  r = await api('/api/settings', { method: 'PUT', body: { timezone: 'x'.repeat(300000) } });
  check('oversized settings body rejected 400', r.status === 400, r.status);

  // Unknown engagement and sent lookups fail closed without redirecting,
  // while an unknown pixel still returns the transparent gif so a broken
  // or stale image tag never renders as a broken image.
  const unknownId = '22222222-2222-4222-8222-222222222222';
  red = await fetch(BASE + '/r/' + unknownId, { redirect: 'manual' });
  check('unknown click redirect 404', red.status === 404, red.status);
  pix = await fetch(BASE + '/p/' + unknownId + '.gif', { headers: { 'user-agent': 'test-agent' } });
  check('unknown pixel still 200 gif', pix.status === 200 && (pix.headers.get('content-type') || '').includes('image/gif'), pix.status);
  r = await api('/api/messages/' + unknownId + '/sent', { method: 'POST', body: {} });
  check('unknown sent id 404', r.status === 404, r.status);

  // Settings patches: unknown keys are ignored when a valid key is present,
  // and over-length timezone or locale strings are rejected before storage.
  r = await api('/api/settings', { method: 'PUT', body: { unknownSetting: true, reminder24Enabled: false } });
  check('mixed unknown and valid settings patch applies valid key', r.status === 200 && r.json.settings.reminder24Enabled === false, JSON.stringify(r.json && r.json.settings));
  r = await api('/api/settings', { method: 'PUT', body: { reminder24Enabled: true } });
  check('reminder24 restored after mixed patch', r.status === 200 && r.json.settings.reminder24Enabled === true, r.status);
  r = await api('/api/settings', { method: 'PUT', body: { timezone: 'A'.repeat(65) } });
  check('over-length timezone rejected 400', r.status === 400, r.status);
  r = await api('/api/settings', { method: 'PUT', body: { locale: 'a'.repeat(36) } });
  check('over-length locale rejected 400', r.status === 400, r.status);

  console.log('INTEGRATION RESULT pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error('ERROR', e); process.exit(2); });
