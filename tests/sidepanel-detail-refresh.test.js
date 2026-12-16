// Fixture regression: side panel Details must not serve a stale cached
// detail after a live open/click refresh. The list row updates from the
// fresh SERVICE_LIST result, so the detail view must refetch too.
// Fixture evidence only, not a real Gmail or live service check.
const path = require('path');
let chromium;
try { ({ chromium } = require('playwright')); }
catch (_) { ({ chromium } = require('/Users/aryan/.npm/_npx/31e32ef8478fbf80/node_modules/playwright')); }

const ROOT = path.resolve(__dirname, '..');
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
  const browser = await launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, colorScheme: 'light', timezoneId: 'America/New_York' });
    await ctx.addInitScript(() => {
      window.__rows = [{
        id: 'msg1', subject: 'Detail refresh test', recipients: ['lee@example.com'],
        createdAt: '2026-12-15T13:00:00Z', sentAt: '2026-12-15T13:01:00Z',
        firstOpenAt: null, lastOpenAt: null, openCount: 0, clickCount: 0
      }];
      window.__detail = {
        id: 'msg1', subject: 'Detail refresh test', recipients: ['lee@example.com'],
        createdAt: '2026-12-15T13:00:00Z', sentAt: '2026-12-15T13:01:00Z',
        firstOpenAt: null, lastOpenAt: null, openCount: 0, clickCount: 0,
        clicks: [], links: [],
        timeline: [{ type: 'created', at: '2026-12-15T13:00:00Z' }, { type: 'sent', at: '2026-12-15T13:01:00Z' }]
      };
      window.__detailCalls = 0;
      window.__listError = null;
      window.__mvListeners = [];
      const settings = { globalTrackingEnabled: true, linkTrackingEnabled: true, reminder24Enabled: true, reminder48Enabled: true, reminder72Enabled: true, autoTrackEnabled: true, timezone: 'America/New_York', locale: 'en-US' };
      window.chrome = {
        runtime: {
          id: 'fixture-ext-id',
          sendMessage: async (msg) => {
            const type = msg && msg.type;
            if (type === 'SERVICE_GET_CONFIG') return { ok: true, data: { serviceUrl: 'https://mail-tracker.example.com', hasApiToken: true, permissionGranted: true, connected: true, deliverySupported: true } };
            if (type === 'SERVICE_LIST') {
              if (window.__listError) return window.__listError;
              return { ok: true, data: { rows: window.__rows } };
            }
            if (type === 'SERVICE_DETAIL') { window.__detailCalls += 1; return { ok: true, data: JSON.parse(JSON.stringify(window.__detail)) }; }
            if (type === 'SERVICE_GET_SETTINGS') return { ok: true, data: { ...settings } };
            if (type === 'SERVICE_UPDATE_SETTINGS') return { ok: true, data: { ...settings, ...(msg.settings || {}) } };
            return { ok: true, data: {} };
          },
          onMessage: { addListener: (fn) => { window.__mvListeners.push(fn); } }
        },
        tabs: {
          query: async () => [],
          sendMessage: async () => undefined,
          onActivated: { addListener: () => {} },
          onUpdated: { addListener: () => {} }
        }
      };
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('file://' + path.join(ROOT, 'extension', 'sidepanel.html'), { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.service-detail-button', { timeout: 8000 });
    await page.waitForTimeout(300);

    await page.click('.service-detail-button');
    await page.waitForFunction(() => document.querySelector('.service-detail-body')?.textContent.includes('0 opens'), null, { timeout: 5000 });
    check('first Details view shows 0 opens', true);

    // Recipient opens the message. The service list and detail both move
    // to 1 open, and the live event listener schedules a panel refresh.
    await page.evaluate(() => {
      const stamp = '2026-12-15T15:30:00Z';
      window.__rows = [{ ...window.__rows[0], firstOpenAt: stamp, lastOpenAt: stamp, openCount: 1 }];
      window.__detail = { ...window.__detail, firstOpenAt: stamp, lastOpenAt: stamp, openCount: 1,
        timeline: [...window.__detail.timeline, { type: 'opened', at: stamp }] };
      for (const fn of window.__mvListeners) fn({ type: 'SERVICE_OPEN_EVENT', event: { id: 'msg1', openCount: 1 } }, {}, () => {});
    });
    await page.waitForFunction(() => document.querySelector('.service-status-row')?.textContent.includes('Opened'), null, { timeout: 5000 });
    await page.waitForTimeout(300);

    await page.click('.service-detail-button');
    await page.waitForFunction(() => {
      const body = document.querySelector('.service-detail-body');
      return body && !body.hidden && body.textContent.length > 0;
    }, null, { timeout: 5000 });
    const detailText = await page.evaluate(() => document.querySelector('.service-detail-body')?.textContent || '');
    const calls = await page.evaluate(() => window.__detailCalls);
    check('Details refetch after live refresh shows 1 open, not stale cache',
      detailText.includes('1 opens') && detailText.includes('Opened'),
      'calls=' + calls + ' :: ' + detailText.slice(0, 200));
    check('detail was fetched again after refresh', calls >= 2, 'calls=' + calls);

    // Transient refresh failure (network blip) keeps the last good list
    // on screen instead of blanking it, and says the list is stale.
    await page.evaluate(() => { window.__listError = { ok: false, error: 'Could not reach the configured tracking service.', status: 503 }; });
    await page.click('#serviceRefreshButton');
    await page.waitForFunction(() => document.querySelector('#serviceListDescription')?.textContent.includes('last loaded'), null, { timeout: 5000 });
    const keptRows = await page.evaluate(() => !!document.querySelector('.service-detail-button'));
    check('transient refresh failure keeps last loaded rows', keptRows);

    // An auth failure still clears the list, since the saved credentials
    // may be wrong and stale rows would be misleading.
    await page.evaluate(() => { window.__listError = { ok: false, error: 'Unauthorized', status: 401 }; });
    await page.click('#serviceRefreshButton');
    await page.waitForFunction(() => document.querySelector('#serviceEmptyState')?.textContent.includes('Could not load service messages'), null, { timeout: 5000 });
    const clearedRows = await page.evaluate(() => !document.querySelector('.service-detail-button'));
    check('auth refresh failure clears rows', clearedRows);

    check('no page errors', errors.length === 0, errors.join('; '));
    await page.screenshot({ path: '/private/tmp/mailview-sidepanel-detail-refresh.png', fullPage: true });
    await ctx.close();
  } finally {
    await browser.close();
  }
  console.log('SIDEPANEL DETAIL RESULT failures=' + failures);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('ERROR', e); process.exit(2); });
