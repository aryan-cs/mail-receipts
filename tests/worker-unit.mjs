// Worker unit checks for timestamps, validation, and alert email wording.
// Run from anywhere: node tests/worker-unit.mjs
// Covers formatLocalTime (locale + IANA zone), RFC Message-ID normalization,
// and threaded versus isolated alert subjects for open, click, and reminder mail.

import { formatLocalTime, normalizeRfcMessageId, isValidTimeZoneName, isValidLocaleTag, emailFor, resendFromAddress, getCalendar, getBestTime, tokenEquals, isSelfViewRequest, getSettings } from '../worker/src/index.js';
let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}
// Winter EST: 2026-01-15T15:04Z = 10:04 AM EST
const winter = formatLocalTime('2026-01-15T15:04:00.000Z', { locale: 'en-US', timezone: 'America/New_York' });
check('winter EST label', /EST/.test(winter) && /Jan 15, 2026/.test(winter) && /10:04 AM/.test(winter), winter);
// Summer EDT: 2026-07-15T15:04Z = 11:04 AM EDT
const summer = formatLocalTime('2026-07-15T15:04:00.000Z', { locale: 'en-US', timezone: 'America/New_York' });
check('summer EDT label', /EDT/.test(summer) && /11:04 AM/.test(summer), summer);
// London summer BST
const london = formatLocalTime('2026-07-15T15:04:00.000Z', { locale: 'en-GB', timezone: 'Europe/London' });
check('london BST', /BST/.test(london), london);
// Missing zone falls back to UTC, still human readable with year
const utc = formatLocalTime('2026-01-15T15:04:00.000Z', {});
check('missing zone UTC fallback', /UTC/.test(utc) && /2026/.test(utc), utc);
// Invalid zone falls back instead of throwing
const bad = formatLocalTime('2026-01-15T15:04:00.000Z', { timezone: 'Not/AZone', locale: 'en-US' });
check('invalid zone fallback', /UTC/.test(bad), bad);
// Empty iso returns empty string, unparsable returns input unchanged
check('empty time empty', formatLocalTime('', { timezone: 'America/New_York' }) === '');
check('unparsable passthrough', formatLocalTime('not-a-date', {}) === 'not-a-date');
// Validators
check('valid tz', isValidTimeZoneName('America/New_York') === true);
check('invalid tz', isValidTimeZoneName('Not/AZone') === false);
check('valid locale', isValidLocaleTag('en-US') === true);
check('invalid locale', isValidLocaleTag('en US!!') === false);
// RFC normalization
check('rfc bracket kept', normalizeRfcMessageId('<abc@x.com>') === '<abc@x.com>');
check('rfc bare bracketed', normalizeRfcMessageId('abc@x.com') === '<abc@x.com>');
check('rfc spaces rejected', normalizeRfcMessageId('a b@x.com') === null);
check('rfc angle inside rejected', normalizeRfcMessageId('<a<b>@x.com') === null);
check('rfc empty rejected', normalizeRfcMessageId('') === null);
check('default resend from branding', resendFromAddress({}) === 'Gmail Receipts <onboarding@resend.dev>');
check('custom resend from override kept', resendFromAddress({ RESEND_FROM: 'Custom Name <custom@example.com>' }) === 'Custom Name <custom@example.com>');

// Threaded open email
const threaded = emailFor({ kind: 'open', subject: 'Hello', recipients: '["bob@example.com"]', first_open_at: '2026-07-15T15:04:00.000Z', opened_at_list: ['2026-07-15T15:04:00.000Z', '2026-07-15T16:10:00.000Z'], rfc_message_id: '<orig@mail.example.com>', message_id: '11111111-2222-4333-8444-555555555555' }, { locale: 'en-US', timezone: 'America/New_York' });
check('threaded subject Re', threaded.subject === 'Re: Hello', threaded.subject);
check('threaded headers', threaded.headers && threaded.headers['In-Reply-To'] === '<orig@mail.example.com>' && threaded.headers.References === '<orig@mail.example.com>', JSON.stringify(threaded.headers));
check('threaded body heading updated', threaded.text.startsWith(`Your email was read!

Subject: Hello
To: bob@example.com
Opened:
- `), threaded.text);
check('threaded opens listed oldest to latest in local time', threaded.text.includes(`- Jul 15, 2026, 11:04 AM EDT\n- Jul 15, 2026, 12:10 PM EDT`), threaded.text);
check('threaded no raw UTC in body', !/2026-07-15T15:04/.test(threaded.text), threaded.text);
// Blank subject, no RFC: isolated subject with recipient + short id, no headers key
const blank = emailFor({ kind: 'open', subject: '', recipients: '["sam@example.com"]', first_open_at: '2026-01-15T15:04:00.000Z', message_id: 'abcd1234-0000-4000-8000-000000000000' }, { locale: 'en-US', timezone: 'America/New_York' });
check('blank subject isolated', blank.subject.startsWith('Opened: (No subject) to sam@example.com [abcd1234]'), blank.subject);
check('blank open body uses bullet list', blank.text.includes(`Opened:
- Jan 15, 2026, 10:04 AM EST`), blank.text);
check('blank no fabricated headers', !('headers' in blank), JSON.stringify(Object.keys(blank)));
// Click email includes formatted local time and URL
const click = emailFor({ kind: 'click', subject: 'Hi', recipients: '["bob@example.com"]', clicked_at: '2026-01-15T15:04:00.000Z', click_url: 'https://example.com/a?x=1#frag', message_id: '11111111-2222-4333-8444-555555555555' }, { locale: 'en-US', timezone: 'America/New_York' });
check('click subject', click.subject === 'Link clicked: Hi', click.subject);
check('click body url + EST', click.text.includes('Link: https://example.com/a?x=1#frag') && /10:04 AM EST/.test(click.text), click.text);
// Reminder email time from sent_at in local zone
const rem = emailFor({ kind: 'reminder24', subject: 'Hi', recipients: '["bob@example.com"]', message_sent_at: '2026-07-15T15:04:00.000Z', message_id: '11111111-2222-4333-8444-555555555555' }, { locale: 'en-US', timezone: 'America/New_York' });
check('reminder subject', rem.subject === 'Still unopened after 24 hours: Hi', rem.subject);
check('reminder time EDT', /11:04 AM EDT/.test(rem.text), rem.text);

// Reminder and click threading parity (same Re:/header rule as open mail)
const remThreaded = emailFor({ kind: 'reminder48', subject: 'Report', recipients: '["bob@example.com"]', message_sent_at: '2026-07-15T15:04:00.000Z', rfc_message_id: '<orig@mail.example.com>', message_id: '11111111-2222-4333-8444-555555555555' }, { locale: 'en-US', timezone: 'America/New_York' });
check('reminder threaded subject Re', remThreaded.subject === 'Re: Report', remThreaded.subject);
check('reminder threaded headers', remThreaded.headers && remThreaded.headers['In-Reply-To'] === '<orig@mail.example.com>' && remThreaded.headers.References === '<orig@mail.example.com>', JSON.stringify(remThreaded.headers));
check('reminder body says 48 hours', remThreaded.text.includes('not been opened after 48 hours'), remThreaded.text);
const remBlank = emailFor({ kind: 'reminder72', subject: '', recipients: '["sam@example.com"]', message_sent_at: '2026-01-15T15:04:00.000Z', message_id: 'abcd1234-0000-4000-8000-000000000000' }, { locale: 'en-US', timezone: 'America/New_York' });
check('blank reminder isolated subject', remBlank.subject.startsWith('Still unopened after 72 hours: (No subject) to sam@example.com [abcd1234]'), remBlank.subject);
check('blank reminder no fabricated headers', !('headers' in remBlank), JSON.stringify(Object.keys(remBlank)));
const clickBlankThreaded = emailFor({ kind: 'click', subject: '', recipients: '["sam@example.com"]', clicked_at: '2026-01-15T15:04:00.000Z', click_url: 'https://example.com/x', rfc_message_id: '<orig@mail.example.com>', message_id: 'abcd1234-0000-4000-8000-000000000000' }, { locale: 'en-US', timezone: 'America/New_York' });
check('blank click threaded subject', clickBlankThreaded.subject === 'Re: (No subject)', clickBlankThreaded.subject);
check('blank click threaded headers', clickBlankThreaded.headers && clickBlankThreaded.headers.References === '<orig@mail.example.com>', JSON.stringify(clickBlankThreaded.headers));

// Best Time bucketing: with an IANA zone, historical opens bucket by the
// zone rules at that instant (EST in January, EDT in July). The legacy
// fixed-offset path keeps the old behavior when no zone is supplied.
const calEnv = (opens, msgs) => ({ DB: { prepare(sql) { return { all: async () => ({ results: sql.includes('open_events') ? opens : msgs }) }; } } });
const janCal = await getCalendar(calEnv([{ opened_at: '2026-01-05T14:30:00.000Z' }], []), 0, '2026-01-05', 'America/New_York');
check('calendar zone buckets winter open at 9am EST', janCal.bestCombos[0] && janCal.bestCombos[0].hour === 9 && janCal.bestCombos[0].weekday === 1, JSON.stringify(janCal.bestCombos[0]));
check('calendar echoes resolved zone', janCal.timeZone === 'America/New_York', janCal.timeZone);
const janLegacy = await getCalendar(calEnv([{ opened_at: '2026-01-05T14:30:00.000Z' }], []), 0, '2026-01-05', null);
check('calendar legacy offset buckets winter open at 14 UTC', janLegacy.bestCombos[0] && janLegacy.bestCombos[0].hour === 14 && janLegacy.timeZone === null, JSON.stringify(janLegacy.bestCombos[0]));
const julCal = await getCalendar(calEnv([{ opened_at: '2026-07-06T14:30:00.000Z' }], []), 0, '2026-07-06', 'America/New_York');
check('calendar zone buckets summer open at 10am EDT', julCal.bestCombos[0] && julCal.bestCombos[0].hour === 10 && julCal.bestCombos[0].weekday === 1, JSON.stringify(julCal.bestCombos[0]));

// Best Time source selection: history requires at least 20 samples with a
// repeated top combo; sparse or all-unique data stays labelled fallback,
// and fallback opens stay null so nothing is presented as recorded history.
const mondayOpens = n => Array.from({ length: n }, (_, i) => ({ opened_at: `2026-01-${String(5 + (i % 4) * 7).padStart(2, '0')}T09:00:00.000Z` }));
const histBest = await getBestTime(calEnv(mondayOpens(25), []), 0, null);
check('best-time dense history reported', histBest.source === 'history' && histBest.sampleSize === 25, JSON.stringify({ source: histBest.source, sampleSize: histBest.sampleSize }));
check('best-time history suggestion is the monday 9am combo', histBest.suggestions[0] && histBest.suggestions[0].source === 'history' && histBest.suggestions[0].weekday === 1 && histBest.suggestions[0].hour === 9 && histBest.suggestions[0].opens === 25, JSON.stringify(histBest.suggestions[0]));
check('best-time history suggestions stay in the future', Date.parse(histBest.suggestions[0].date + 'T09:00:00Z') > Date.now(), histBest.suggestions[0].date);
check('best-time weekday and hour totals match sample', histBest.byWeekday.reduce((a, b) => a + b.count, 0) === 25 && histBest.byHour.reduce((a, b) => a + b.count, 0) === 25 && histBest.byHour[9].count === 25);
const sparseBest = await getBestTime(calEnv(mondayOpens(3), []), 0, null);
check('best-time sparse data stays fallback', sparseBest.source === 'fallback' && sparseBest.sampleSize === 3 && sparseBest.suggestions.length === 3 && sparseBest.suggestions.every(sg => sg.source === 'fallback' && sg.opens === null), JSON.stringify(sparseBest.suggestions));
const uniqueOpens = [...Array.from({ length: 24 }, (_, h) => ({ opened_at: `2026-01-05T${String(h).padStart(2, '0')}:00:00.000Z` })), { opened_at: '2026-01-06T00:00:00.000Z' }];
const uniqueBest = await getBestTime(calEnv(uniqueOpens, []), 0, null);
check('best-time all-unique combos stay fallback', uniqueBest.source === 'fallback' && uniqueBest.sampleSize === 25 && uniqueBest.suggestions.every(sg => sg.source === 'fallback'), uniqueBest.source);
const histCal = await getCalendar(calEnv(mondayOpens(25), []), 0, '2026-01-05', null);
check('calendar dense history suggestion', histCal.source === 'history' && histCal.suggestions[0] && histCal.suggestions[0].date === '2026-01-05' && histCal.suggestions[0].hour === 9 && histCal.suggestions[0].opens === 25 && histCal.suggestions[0].source === 'history', JSON.stringify(histCal.suggestions[0]));
const sparseCal = await getCalendar(calEnv([{ opened_at: '2026-01-05T14:30:00.000Z' }], []), 0, '2026-01-05', null);
check('calendar sparse data stays fallback', sparseCal.source === 'fallback' && sparseCal.suggestions.length > 0 && sparseCal.suggestions.every(sg => sg.source === 'fallback' && sg.opens === null), JSON.stringify(sparseCal.suggestions));

// Database failures degrade to empty fallback data instead of throwing.
const throwEnv = { DB: { prepare() { throw new Error('db down'); } } };
const failedBest = await getBestTime(throwEnv, 0, null);
check('best-time DB failure falls back empty', failedBest.sampleSize === 0 && failedBest.source === 'fallback' && failedBest.suggestions.length === 3 && failedBest.byHour.every(h => h.count === 0), String(failedBest.sampleSize));
const failedCal = await getCalendar(throwEnv, 0, '2026-01-05', null);
check('calendar DB failure returns an empty week', failedCal.days.length === 7 && failedCal.days.every(d => d.sentCount === 0 && d.openCount === 0 && d.scheduledCount === 0), failedCal.weekStart);

// Current-week past-slot checks must use the IANA zone when one is known:
// at 13:30Z on Monday 2026-01-05 it is 8:30 EST, so the 9am zone slot is
// still in the future, while the legacy zero-offset path treats 9am UTC
// as already past and moves on to Tuesday.
const realDateNow = Date.now;
try {
  Date.now = () => Date.parse('2026-01-05T13:30:00.000Z');
  const zoneNowCal = await getCalendar(calEnv([], []), 0, '2026-01-05', 'America/New_York');
  check('calendar zone current-week slot uses zone time', zoneNowCal.suggestions[0] && zoneNowCal.suggestions[0].date === '2026-01-05' && zoneNowCal.suggestions[0].hour === 9 && zoneNowCal.suggestions[0].source === 'fallback', JSON.stringify(zoneNowCal.suggestions[0]));
  const legacyNowCal = await getCalendar(calEnv([], []), 0, '2026-01-05', null);
  check('calendar legacy current-week slot uses fixed offset', legacyNowCal.suggestions[0] && legacyNowCal.suggestions[0].date === '2026-01-06' && legacyNowCal.suggestions[0].hour === 9, JSON.stringify(legacyNowCal.suggestions[0]));
} finally {
  Date.now = realDateNow;
}

// getBestTime must apply the same zone to its future-slot test that it
// used to bucket opens. At 13:00Z on Monday 2026-01-05 it is 8:00 EST, so
// a dense Monday 9am history still suggests today in zone mode; the old
// fixed-offset future test would have skipped to next Monday.
const mondayZoneOpens = Array.from({ length: 25 }, (_, i) => ({ opened_at: `2026-01-${String(5 + (i % 4) * 7).padStart(2, '0')}T14:00:00.000Z` }));
try {
  Date.now = () => Date.parse('2026-01-05T13:00:00.000Z');
  const zoneBest = await getBestTime(calEnv(mondayZoneOpens, []), 0, 'America/New_York');
  check('best-time zone future slot uses zone time', zoneBest.source === 'history' && zoneBest.suggestions[0] && zoneBest.suggestions[0].date === '2026-01-05' && zoneBest.suggestions[0].weekday === 1 && zoneBest.suggestions[0].hour === 9 && zoneBest.suggestions[0].opens === 25, JSON.stringify(zoneBest.suggestions[0]));
} finally {
  Date.now = realDateNow;
}

// Spring-forward gap: on 2026-03-08 America/New_York jumps from 1:59 AM
// EST straight to 3:00 AM EDT, so a 2:00 AM slot does not exist that day.
// The slot instant must settle on the first valid time after the gap
// (3:00 AM EDT, 07:00Z), not oscillate back to 1:00 AM EST (06:00Z). At
// 06:15Z (1:15 AM EST) the old math treated the slot as already past and
// pushed the suggestion a week out; the fixed math still offers Mar 8.
const sunday2amOpens = Array.from({ length: 25 }, (_, i) => ({ opened_at: `${['2026-01-04', '2026-01-11', '2026-01-18', '2026-01-25', '2026-02-01', '2026-02-08', '2026-02-15', '2026-02-22', '2026-03-01'][i % 9]}T07:00:00.000Z` }));
try {
  Date.now = () => Date.parse('2026-03-08T06:15:00.000Z');
  const gapBest = await getBestTime(calEnv(sunday2amOpens, []), 0, 'America/New_York');
  check('best-time spring-forward gap slot stays today', gapBest.source === 'history' && gapBest.suggestions[0] && gapBest.suggestions[0].date === '2026-03-08' && gapBest.suggestions[0].weekday === 0 && gapBest.suggestions[0].hour === 2 && gapBest.suggestions[0].opens === 25, JSON.stringify(gapBest.suggestions[0]));
  const gapCal = await getCalendar(calEnv(sunday2amOpens, []), 0, '2026-03-08', 'America/New_York');
  check('calendar spring-forward gap slot not past', gapCal.source === 'history' && gapCal.suggestions[0] && gapCal.suggestions[0].date === '2026-03-08' && gapCal.suggestions[0].hour === 2 && gapCal.suggestions[0].source === 'history', JSON.stringify(gapCal.suggestions[0]));
} finally {
  Date.now = realDateNow;
}

// An impossible calendar date such as 2026-02-30 must fall back to the
// current week. Date parsing alone rolls it into March, so the week start
// is validated by round-tripping the year, month, and day components.
try {
  Date.now = () => Date.parse('2026-01-05T13:00:00.000Z');
  const badDateCal = await getCalendar(calEnv([], []), 0, '2026-02-30', 'America/New_York');
  check('calendar impossible date falls back to current week', badDateCal.weekStart === '2026-01-05', badDateCal.weekStart);
} finally {
  Date.now = realDateNow;
}

// When dense history exists but every history slot in the displayed
// current week has already passed, the calendar falls back to weekday
// 9am slots. The reported source must then say fallback, matching
// getBestTime: a fallback suggestion must never be labelled history.
try {
  Date.now = () => Date.parse('2026-01-08T15:00:00.000Z');
  const lateWeekCal = await getCalendar(calEnv(mondayOpens(25), []), 0, '', null);
  check('calendar passed history slots fall back honestly', lateWeekCal.source === 'fallback' && lateWeekCal.suggestions.length > 0 && lateWeekCal.suggestions.every(sg => sg.source === 'fallback' && sg.opens === null), JSON.stringify({ source: lateWeekCal.source, suggestions: lateWeekCal.suggestions }));
} finally {
  Date.now = realDateNow;
}

// Token comparison: exact matches pass, everything else fails closed.
check('token equal', tokenEquals('test-token-local', 'test-token-local') === true);
check('token different same length', tokenEquals('test-token-locam', 'test-token-local') === false);
check('token different length', tokenEquals('short', 'shorter-token') === false);
check('token missing env value', tokenEquals('anything', undefined) === false);
check('token non-string input', tokenEquals(123, '123') === false);

// Self-view detection: only an exact mail.google.com Referer hostname
// counts as the sender's own Gmail view; lookalike hosts do not.
const refReq = ref => ({ headers: { get: name => (name === 'referer' ? ref : null) } });
check('self-view gmail referer', isSelfViewRequest(refReq('https://mail.google.com/mail/u/0/#sent')) === true);
check('self-view lookalike host rejected', isSelfViewRequest(refReq('https://mail.google.com.evil.example/')) === false);
check('self-view other referer', isSelfViewRequest(refReq('https://mail.yahoo.com/')) === false);
check('self-view missing referer', isSelfViewRequest(refReq(null)) === false);
check('self-view invalid referer', isSelfViewRequest(refReq('not a url')) === false);

// Settings readback: stored string values map to typed settings, unknown
// keys are ignored, and a failing database read falls back to defaults.
const settingsEnv = rows => ({ DB: { prepare: () => ({ all: async () => ({ results: rows }) }) } });
const stored = await getSettings(settingsEnv([
  { key: 'global_tracking_enabled', value: 'false' },
  { key: 'notify_timezone', value: 'Europe/London' },
  { key: 'unknown_key', value: 'false' }
]));
check('settings string false reads disabled', stored.globalTrackingEnabled === false, JSON.stringify(stored));
check('settings string reads through', stored.timezone === 'Europe/London' && stored.linkTrackingEnabled === true, JSON.stringify(stored));
const fallback = await getSettings({ DB: { prepare: () => { throw new Error('no table'); } } });
check('settings DB failure falls back to defaults', fallback.globalTrackingEnabled === true && fallback.autoTrackEnabled === true && fallback.timezone === '' && fallback.locale === '', JSON.stringify(fallback));

console.log('UNIT RESULT pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
