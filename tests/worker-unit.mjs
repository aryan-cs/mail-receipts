// Worker unit checks for timestamps, validation, and alert email wording.
// Run from anywhere: node tests/worker-unit.mjs
// Covers formatLocalTime (locale + IANA zone), RFC Message-ID normalization,
// and threaded versus isolated alert subjects for open, click, and reminder mail.

import { formatLocalTime, normalizeRfcMessageId, isValidTimeZoneName, isValidLocaleTag, emailFor, resendFromAddress, tokenEquals, isSelfViewRequest, getSettings, parseClientPlatform, parseClientDevice, extractRequestLocation, extractRequestNetwork, formatElapsed } from '../worker/src/index.js';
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
check('reminder body heading and hours', remThreaded.text.startsWith('Your email has still not been opened.\n\n') && remThreaded.text.includes('Sent:\n- 48 hours ago\n  - Jul 15, 2026, 11:04 AM EDT'), remThreaded.text);
const remBlank = emailFor({ kind: 'reminder72', subject: '', recipients: '["sam@example.com"]', message_sent_at: '2026-01-15T15:04:00.000Z', message_id: 'abcd1234-0000-4000-8000-000000000000' }, { locale: 'en-US', timezone: 'America/New_York' });
check('blank reminder isolated subject', remBlank.subject.startsWith('Still unopened after 72 hours: (No subject) to sam@example.com [abcd1234]'), remBlank.subject);
check('blank reminder no fabricated headers', !('headers' in remBlank), JSON.stringify(Object.keys(remBlank)));
const clickBlankThreaded = emailFor({ kind: 'click', subject: '', recipients: '["sam@example.com"]', clicked_at: '2026-01-15T15:04:00.000Z', click_url: 'https://example.com/x', rfc_message_id: '<orig@mail.example.com>', message_id: 'abcd1234-0000-4000-8000-000000000000' }, { locale: 'en-US', timezone: 'America/New_York' });
check('blank click threaded subject', clickBlankThreaded.subject === 'Re:', clickBlankThreaded.subject);
check('blank click threaded headers', clickBlankThreaded.headers && clickBlankThreaded.headers.References === '<orig@mail.example.com>', JSON.stringify(clickBlankThreaded.headers));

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

// Multi-recipient open, click, new-viewer, and re-open wording with location + platform + device + network
check('platform Outlook parsed', parseClientPlatform('Microsoft Office/16.0 (Windows NT 10.0; Microsoft Outlook 16.0.14326; Pro)') === 'Outlook');
check('platform Gmail proxy parsed', parseClientPlatform('Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)') === 'Gmail');
check('device iPhone parsed', parseClientDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Outlook') === 'iPhone');
check('device skips Gmail proxy', parseClientDevice('Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)') === null);
check('location skips Gmail proxy', extractRequestLocation({ cf: { region: 'Iowa', city: 'Council Bluffs', country: 'US' } }, 'GoogleImageProxy', false) === null);
check('location formats City, Region for Outlook', extractRequestLocation({ cf: { region: 'Arizona', city: 'Phoenix', country: 'US' } }, 'Microsoft Outlook 16.0', false) === 'Phoenix, Arizona');
check('location formats City, Region on click', extractRequestLocation({ cf: { region: 'Illinois', city: 'Urbana', country: 'US' } }, 'Chrome/131.0', true) === 'Urbana, Illinois');
check('network reads non-proxy ASN', extractRequestNetwork({ cf: { asOrganization: 'AT&T Mobility' } }, 'Microsoft Outlook 16.0', false) === 'AT&T Mobility');
check('network skips Google ASN on pixel', extractRequestNetwork({ cf: { asOrganization: 'Google LLC' } }, 'Mozilla/5.0', false) === null);
check('elapsed 4 minutes', formatElapsed('2026-07-15T15:00:00.000Z', '2026-07-15T15:04:00.000Z') === '4 minutes after sending');
check('elapsed 1h 37m', formatElapsed('2026-07-15T15:00:00.000Z', '2026-07-15T16:37:00.000Z') === '1 hour 37 minutes after sending');
check('elapsed 2 days', formatElapsed('2026-07-15T15:00:00.000Z', '2026-07-17T15:05:00.000Z') === '2 days after sending');

const multiOpen = emailFor({
  kind: 'open',
  subject: 'Coffee chat next week',
  recipients: '["alex@company.com","jordan@company.com"]',
  message_sent_at: '2026-07-15T15:00:00.000Z',
  first_open_at: '2026-07-15T15:04:00.000Z',
  open_events: [
    { opened_at: '2026-07-15T15:04:00.000Z', location: 'Phoenix, Arizona', user_agent: 'iPhone Outlook', device: 'iPhone', network: 'AT&T Mobility' },
    { opened_at: '2026-07-15T15:10:00.000Z', location: null, user_agent: 'GoogleImageProxy', device: null, network: null }
  ],
  rfc_message_id: '<orig@mail.example.com>',
  message_id: '11111111-2222-4333-8444-555555555555'
}, { locale: 'en-US', timezone: 'America/New_York' });
check('multi-recipient open headline with location + platform + device', multiOpen.text.startsWith('Someone in Phoenix, Arizona opened your email in Outlook on their iPhone!\n\n'), multiOpen.text);
check('multi-recipient open nested bullets', multiOpen.text.includes('- 4 minutes after sending\n  - Jul 15, 2026, 11:04 AM EDT\n  - Phoenix, Arizona\n  - Outlook on iPhone, AT&T Mobility') && multiOpen.text.includes('- 10 minutes after sending\n  - Jul 15, 2026, 11:10 AM EDT\n  - Gmail'), multiOpen.text);

const multiOpenProxy = emailFor({
  kind: 'open',
  subject: 'Coffee chat next week',
  recipients: '["alex@company.com","jordan@company.com"]',
  message_sent_at: '2026-07-15T15:00:00.000Z',
  first_open_at: '2026-07-15T15:04:00.000Z',
  open_events: [{ opened_at: '2026-07-15T15:04:00.000Z', location: null, user_agent: 'GoogleImageProxy' }],
  message_id: '11111111-2222-4333-8444-555555555555'
}, { locale: 'en-US', timezone: 'America/New_York' });
check('multi-recipient open headline platform-only for Gmail proxy', multiOpenProxy.text.startsWith('Someone opened your email in Gmail!\n\n'), multiOpenProxy.text);

const multiClick = emailFor({
  kind: 'click',
  subject: 'Coffee chat next week',
  recipients: '["alex@company.com","jordan@company.com"]',
  message_sent_at: '2026-07-15T14:58:00.000Z',
  clicked_at: '2026-07-15T15:04:00.000Z',
  click_url: 'https://aryan-cs.github.io/availability/',
  click_location: 'Urbana, Illinois',
  click_user_agent: 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Safari/605.1.15',
  click_device: 'Mac',
  click_network: 'University of Illinois',
  message_id: '11111111-2222-4333-8444-555555555555'
}, { locale: 'en-US', timezone: 'America/New_York' });
check('multi-recipient click headline with location + platform + device', multiClick.text.startsWith('Someone in Urbana, Illinois clicked a link in your email in Safari on their Mac!\n\n'), multiClick.text);
check('multi-recipient click nested bullets', multiClick.text.includes('Link: https://aryan-cs.github.io/availability/\nClicked:\n- 6 minutes after sending\n  - Jul 15, 2026, 11:04 AM EDT\n  - Urbana, Illinois\n  - Safari on Mac, University of Illinois'), multiClick.text);

const newViewer = emailFor({
  kind: 'open_new_viewer',
  subject: 'Coffee chat next week',
  recipients: '["alex@company.com","jordan@company.com"]',
  message_sent_at: '2026-07-15T15:00:00.000Z',
  open_events: [
    { opened_at: '2026-07-15T15:04:00.000Z', location: 'Phoenix, Arizona', user_agent: 'iPhone Outlook', device: 'iPhone', network: 'AT&T Mobility' },
    { opened_at: '2026-07-15T16:37:00.000Z', location: 'Chicago, Illinois', user_agent: 'Macintosh AppleMail', device: 'Mac', network: 'RCN' }
  ],
  rfc_message_id: '<orig@mail.example.com>',
  message_id: '11111111-2222-4333-8444-555555555555'
}, { locale: 'en-US', timezone: 'America/New_York' });
check('new-viewer headline', newViewer.text.startsWith('Another person in Chicago, Illinois may have opened your email in Apple Mail on their Mac!\n\n'), newViewer.text);

const reopen = emailFor({
  kind: 'reopen',
  subject: 'Internship follow-up',
  recipients: '["recruiter@company.com"]',
  message_sent_at: '2026-07-15T15:00:00.000Z',
  open_count: 3,
  open_events: [
    { opened_at: '2026-07-15T15:05:00.000Z', location: null, user_agent: 'GoogleImageProxy' },
    { opened_at: '2026-07-15T15:09:00.000Z', location: null, user_agent: 'GoogleImageProxy' },
    { opened_at: '2026-07-17T15:05:00.000Z', location: 'New York, New York', user_agent: 'Macintosh Chrome/131.0', device: 'Mac', network: 'Verizon' }
  ],
  rfc_message_id: '<orig@mail.example.com>',
  message_id: '11111111-2222-4333-8444-555555555555'
}, { locale: 'en-US', timezone: 'America/New_York' });
check('reopen headline 3rd time', reopen.text.startsWith('Your email was re-opened (3rd time)!\n\n'), reopen.text);
check('reopen includes 2 days bullet', reopen.text.includes('- 2 days after sending\n  - Jul 17, 2026, 11:05 AM EDT\n  - New York, New York\n  - Chrome on Mac, Verizon'), reopen.text);

console.log('UNIT RESULT pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
