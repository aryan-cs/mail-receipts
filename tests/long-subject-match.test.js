// Fixture regression: a subject longer than the old 300/500 character
// truncations must still match its tracking record in the Sent list.
// The Worker accepts subjects up to 998 characters, so every extension
// layer that carries a subject must allow the same length. This is
// fixture evidence only, not a real Gmail check.
const fs = require('fs');
const path = require('path');
let chromium;
try { ({ chromium } = require('playwright')); }
catch (_) { ({ chromium } = require('/Users/aryan/.npm/_npx/31e32ef8478fbf80/node_modules/playwright')); }

const ROOT = path.resolve(__dirname, '..');
const LONG_SUBJECT = ('Quarterly planning memo for the whole distributed team '.repeat(14)).slice(0, 600).trim();
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' :: ' + extra : ''));
  if (!cond) failures += 1;
}
async function launch() {
  try { return await chromium.launch({ headless: true }); }
  catch (e) {
    const exe = process.env.HOME + '/Library/Caches/ms-playwright/chromium-1259/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
    return await chromium.launch({ headless: true, executablePath: exe });
  }
}

(async () => {
  check('fixture subject is 600 chars', LONG_SUBJECT.length === 599, LONG_SUBJECT.length);

  // Static layer checks: no subject path may truncate below the Worker
  // limit of 998 characters.
  const background = fs.readFileSync(path.join(ROOT, 'extension', 'background.js'), 'utf8');
  const compose = fs.readFileSync(path.join(ROOT, 'extension', 'compose.js'), 'utf8');
  const content = fs.readFileSync(path.join(ROOT, 'extension', 'content.js'), 'utf8');
  check('background create keeps subjects up to 998 chars', !background.includes('message.subject.slice(0, 500)'));
  check('background sent queue keeps subjects up to 998 chars', (background.match(/subject\.slice\(0, 998\)/g) || []).length >= 2, 'count=' + (background.match(/subject\.slice\(0, 998\)/g) || []).length);
  check('compose subject read allows 998 chars', /cleanText\(subjectInput\?\.value \|\| "", 998\)/.test(compose));
  check('content field cap allows 998 chars', /const MAX_FIELD_LENGTH = 998;/.test(content));

  const browser = await launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 760 }, colorScheme: 'light', timezoneId: 'America/New_York' });
    await ctx.addInitScript((longSubject) => {
      const rows = [{
        id: 'long1', subject: longSubject, recipients: ['lee@example.com'],
        createdAt: '2026-12-15T13:00:00Z', sentAt: '2026-12-15T13:01:00Z',
        firstOpenAt: null, lastOpenAt: null, openCount: 0, clickCount: 0
      }];
      const settings = { globalTrackingEnabled: true, linkTrackingEnabled: true, reminder24Enabled: true, reminder48Enabled: true, reminder72Enabled: true, autoTrackEnabled: true, timezone: 'America/New_York', locale: 'en-US' };
      window.__mvListeners = [];
      window.chrome = {
        runtime: {
          id: 'fixture-ext-id',
          getURL: (p) => 'chrome-extension://fixture/' + (p || ''),
          getManifest: () => ({ version: '0.1.0' }),
          sendMessage: async (msg) => {
            const type = msg && msg.type;
            if (type === 'SERVICE_LIST') return { ok: true, data: { rows } };
            if (type === 'SERVICE_DETAIL') return { ok: true, data: { ...rows[0], clicks: [], links: [], timeline: [] } };
            if (type === 'SERVICE_GET_SETTINGS') return { ok: true, data: { ...settings } };
            return { ok: true, data: {} };
          },
          onMessage: { addListener: (fn) => { window.__mvListeners.push(fn); } }
        },
        storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } }
      };
    }, LONG_SUBJECT);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setContent(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Gmail Sent fixture</title>
<style>body{font-family:Arial,sans-serif;margin:0} table{border-collapse:collapse;width:100%} tr.zA{height:42px} td{padding:6px 10px;font-size:13px;white-space:nowrap} .xW{text-align:right;min-width:210px}</style>
</head><body><div role="main"><table><tbody>
<tr class="zA"><td class="cb"><input type="checkbox"></td><td class="st"><svg width="20" height="20" viewBox="0 0 24 24"><path d="M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8z"/></svg></td><td><span class="bog">${LONG_SUBJECT}</span></td><td><span class="yW" email="lee@example.com">Lee</span></td><td class="xW"><span title="Tue, Dec 15, 2026, 9:00 AM">Dec 15</span></td></tr>
</tbody></table></div></body></html>`, { waitUntil: 'load' });
    await page.evaluate(() => { window.location.hash = 'sent'; });
    await page.addScriptTag({ path: path.join(ROOT, 'extension', 'content.js') });
    await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge').length === 1, null, { timeout: 8000 });
    await page.waitForTimeout(400);
    const badge = await page.evaluate(() => {
      const b = document.querySelector('.mail-view-own-badge');
      return b ? { state: b.dataset.state, checks: b.dataset.checks, text: b.textContent.trim() } : null;
    });
    check('600-char subject row matches its sent record (single-gray, not untracked question)',
      !!badge && badge.checks === 'single-gray' && badge.state === 'unopened',
      JSON.stringify(badge));
    check('no page errors', errors.length === 0, errors.join('; '));
    await page.screenshot({ path: '/private/tmp/mailview-long-subject.png', fullPage: true });
    await ctx.close();
  } finally {
    await browser.close();
  }
  console.log('LONG SUBJECT RESULT pass=' + (5 + 3 - failures) + ' fail=' + failures);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('ERROR', e); process.exit(2); });
