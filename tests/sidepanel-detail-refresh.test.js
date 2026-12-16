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
      window.__listCalls = 0;
      window.__tabQueries = 0;
      window.__tabActivatedListeners = [];
      window.__tabUpdatedListeners = [];
      window.__settingsUpdates = [];
      window.__settingsError = null;
      window.__configureCalls = [];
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
              window.__listCalls += 1;
              if (window.__listError) return window.__listError;
              return { ok: true, data: { rows: window.__rows } };
            }
            if (type === 'SERVICE_DETAIL') { window.__detailCalls += 1; return { ok: true, data: JSON.parse(JSON.stringify(window.__detail)) }; }
            if (type === 'SERVICE_GET_SETTINGS') return { ok: true, data: { ...settings } };
            if (type === 'SERVICE_UPDATE_SETTINGS') { window.__settingsUpdates.push(msg.settings || {}); if (window.__settingsError) return window.__settingsError; return { ok: true, data: { ...settings, ...(msg.settings || {}) } }; }
            if (type === 'SERVICE_CONFIGURE') { window.__configureCalls.push({ serviceUrl: msg.serviceUrl, hasToken: !!msg.apiToken }); return { ok: true, data: {} }; }
            return { ok: true, data: {} };
          },
          onMessage: { addListener: (fn) => { window.__mvListeners.push(fn); } }
        },
        permissions: { request: async () => true },
        tabs: {
          query: async () => { window.__tabQueries += 1; return [{ id: 4242, url: 'https://mail.google.com/mail/u/0/#sent' }]; },
          sendMessage: async () => ({ type: 'SNAPSHOT', url: 'https://mail.google.com/mail/u/0/#sent', view: 'sent', rows: [], capturedAt: 1700000000000 }),
          onActivated: { addListener: (fn) => { window.__tabActivatedListeners.push(fn); } },
          onUpdated: { addListener: (fn) => { window.__tabUpdatedListeners.push(fn); } }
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

    // Listener wiring: tab activation/update and live service events must
    // refresh the right surface, and unrelated tabs must not.
    await page.evaluate(() => { window.__listError = null; });
    const tabQueryCount = () => page.evaluate(() => window.__tabQueries);
    let q = await tabQueryCount();
    await page.evaluate(() => { for (const fn of window.__tabActivatedListeners) fn({}); });
    await page.waitForFunction((before) => window.__tabQueries > before, q, { timeout: 5000 });
    check('tab activation refreshes the Gmail snapshot query', true);

    q = await tabQueryCount();
    await page.evaluate(() => { for (const fn of window.__tabUpdatedListeners) fn(9999, { status: 'complete' }); });
    await page.waitForTimeout(350);
    check('tab update for a different tab does not refresh', (await tabQueryCount()) === q);

    q = await tabQueryCount();
    await page.evaluate(() => { for (const fn of window.__tabUpdatedListeners) fn(4242, { status: 'loading' }); });
    await page.waitForTimeout(350);
    check('tab update without complete or url does not refresh', (await tabQueryCount()) === q);

    q = await tabQueryCount();
    await page.evaluate(() => { for (const fn of window.__tabUpdatedListeners) fn(4242, { status: 'complete' }); });
    await page.waitForFunction((before) => window.__tabQueries > before, q, { timeout: 5000 });
    check('active tab completion refreshes the Gmail snapshot query', true);

    q = await tabQueryCount();
    await page.evaluate(() => { for (const fn of window.__tabUpdatedListeners) fn(4242, { url: 'https://mail.google.com/mail/u/0/#sent' }); });
    await page.waitForFunction((before) => window.__tabQueries > before, q, { timeout: 5000 });
    check('active tab url change refreshes the Gmail snapshot query', true);

    // A snapshot pushed for the active tab renders counts; the same push
    // from another tab is ignored.
    await page.evaluate(() => {
      const snap = { type: 'SNAPSHOT', url: 'https://mail.google.com/mail/u/0/#sent', view: 'sent', capturedAt: 1700000000000,
        rows: [{ status: 'opened' }, { status: 'tracked' }] };
      for (const fn of window.__mvListeners) fn({ type: 'SNAPSHOT_UPDATED', snapshot: snap }, { tab: { id: 9999 } }, () => {});
    });
    await page.waitForTimeout(350);
    const wrongTabVisible = await page.evaluate(() => document.querySelector('#visibleCount')?.textContent || '');
    check('snapshot update from a different tab is ignored', wrongTabVisible !== '2', 'visible=' + wrongTabVisible);
    await page.evaluate(() => {
      const snap = { type: 'SNAPSHOT', url: 'https://mail.google.com/mail/u/0/#sent', view: 'sent', capturedAt: 1700000000000,
        rows: [{ status: 'opened' }, { status: 'tracked' }] };
      for (const fn of window.__mvListeners) fn({ type: 'SNAPSHOT_UPDATED', snapshot: snap }, { tab: { id: 4242 } }, () => {});
    });
    await page.waitForFunction(() => document.querySelector('#visibleCount')?.textContent === '2' && document.querySelector('#openedCount')?.textContent === '1', null, { timeout: 5000 });
    check('snapshot update from the active tab renders counts', true);

    // Live click and sent-confirmed events queue a service list refresh,
    // and connection status flips the service state line.
    let listCalls = await page.evaluate(() => window.__listCalls);
    await page.evaluate(() => { for (const fn of window.__mvListeners) fn({ type: 'SERVICE_CLICK_EVENT', event: { id: 'msg1', clickCount: 1 } }, {}, () => {}); });
    await page.waitForFunction((before) => window.__listCalls > before, listCalls, { timeout: 5000 });
    check('click event queues a service list refresh', true);

    listCalls = await page.evaluate(() => window.__listCalls);
    await page.evaluate(() => { for (const fn of window.__mvListeners) fn({ type: 'SERVICE_SENT_CONFIRMED', event: { id: 'msg1' } }, {}, () => {}); });
    await page.waitForFunction((before) => window.__listCalls > before, listCalls, { timeout: 5000 });
    check('sent-confirmed event queues a service list refresh', true);

    await page.evaluate(() => { for (const fn of window.__mvListeners) fn({ type: 'SERVICE_CONNECTION_STATUS', connected: false }, {}, () => {}); });
    await page.waitForFunction(() => document.querySelector('#serviceState')?.textContent.includes('offline'), null, { timeout: 5000 });
    check('connection loss marks live updates offline', true);

    listCalls = await page.evaluate(() => window.__listCalls);
    await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForFunction((before) => window.__listCalls > before, listCalls, { timeout: 8000 });
    check('returning to the panel refreshes service rows', true);

    // Settings switches are wired to SERVICE_UPDATE_SETTINGS: a change
    // saves and shows Saved, and a failed save reverts the switch.
    await page.evaluate(() => {
      const t = document.querySelector('#reminder48Toggle');
      t.checked = false;
      t.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(() => document.querySelector('#trackingPrefsMessage')?.textContent.includes('Saved.'), null, { timeout: 5000 });
    const sentUpdate = await page.evaluate(() => window.__settingsUpdates[window.__settingsUpdates.length - 1] || null);
    check('reminder toggle change saves the new value', !!sentUpdate && sentUpdate.reminder48Enabled === false, JSON.stringify(sentUpdate));

    await page.evaluate(() => {
      window.__settingsError = { ok: false, error: 'Could not save preference.', status: 500 };
      const t = document.querySelector('#reminder24Toggle');
      t.checked = false;
      t.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(() => document.querySelector('#trackingPrefsMessage')?.textContent.includes('Could not save preference.'), null, { timeout: 5000 });
    const reverted = await page.evaluate(() => document.querySelector('#reminder24Toggle')?.checked === true);
    check('failed settings save reverts the toggle and shows the error', reverted);
    await page.evaluate(() => { window.__settingsError = null; });

    // Search box and filter buttons are wired to the service list: typing
    // narrows by subject, the unopened filter keeps only tracked rows, and
    // returning to All restores every row with aria-pressed moved.
    await page.evaluate(() => {
      window.__rows = [
        { id: 'alpha', subject: 'Alpha report', recipients: ['lee@example.com'], createdAt: '2026-12-15T13:00:00Z', sentAt: '2026-12-15T13:01:00Z', firstOpenAt: '2026-12-15T15:30:00Z', lastOpenAt: '2026-12-15T15:30:00Z', openCount: 1, clickCount: 0 },
        { id: 'beta', subject: 'Beta invoice', recipients: ['sam@example.com'], createdAt: '2026-12-15T14:00:00Z', sentAt: '2026-12-15T14:01:00Z', firstOpenAt: null, lastOpenAt: null, openCount: 0, clickCount: 0 }
      ];
    });
    await page.click('#serviceRefreshButton');
    await page.waitForFunction(() => document.querySelectorAll('.service-detail-button').length === 2, null, { timeout: 5000 });
    check('fixture loads two service rows for search and filter wiring', true);

    await page.evaluate(() => {
      const s = document.querySelector('#serviceSearch');
      s.value = 'alpha';
      s.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForFunction(() => document.querySelectorAll('.service-detail-button').length === 1, null, { timeout: 5000 });
    const searchText = await page.evaluate(() => document.querySelector('#serviceMessageList')?.textContent || '');
    check('search input narrows service rows by subject', searchText.includes('Alpha report') && !searchText.includes('Beta invoice'));

    await page.evaluate(() => {
      const s = document.querySelector('#serviceSearch');
      s.value = '';
      s.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('button[data-service-filter="unopened"]');
    await page.waitForFunction(() => document.querySelectorAll('.service-detail-button').length === 1, null, { timeout: 5000 });
    const filterText = await page.evaluate(() => document.querySelector('#serviceMessageList')?.textContent || '');
    const pressed = await page.evaluate(() => document.querySelector('button[data-service-filter="unopened"]')?.getAttribute('aria-pressed'));
    check('unopened filter button keeps only tracked rows', filterText.includes('Beta invoice') && !filterText.includes('Alpha report') && pressed === 'true', 'pressed=' + pressed);

    await page.click('button[data-service-filter="all"]');
    await page.waitForFunction(() => document.querySelectorAll('.service-detail-button').length === 2, null, { timeout: 5000 });
    check('all filter button restores every service row', true);

    // The panel refresh button requeries the active Gmail tab, renders the
    // fresh snapshot, and reloads the service rows in the same gesture.
    const tabBefore = await page.evaluate(() => window.__tabQueries);
    const listBefore = await page.evaluate(() => window.__listCalls);
    await page.click('#refreshButton');
    await page.waitForFunction((b) => window.__tabQueries > b.tab && window.__listCalls > b.list, { tab: tabBefore, list: listBefore }, { timeout: 5000 });
    await page.waitForFunction(() => document.querySelector('#visibleCount')?.textContent === '0', null, { timeout: 5000 });
    check('panel refresh button requeries Gmail and reloads service rows', true);

    // The config form validates before configuring: a malformed URL shows
    // the error and sends nothing, while the same URL with a blank token
    // keeps the saved token and saves through SERVICE_CONFIGURE.
    await page.evaluate(() => {
      document.querySelector('#serviceUrl').value = 'not a url';
      document.querySelector('#serviceToken').value = 'fixture-token';
      document.querySelector('#serviceConfigForm').requestSubmit();
    });
    await page.waitForFunction(() => document.querySelector('#serviceConfigMessage')?.textContent.includes('Enter a valid service URL.'), null, { timeout: 5000 });
    const badState = await page.evaluate(() => document.querySelector('#serviceConfigMessage')?.dataset.state);
    const badCalls = await page.evaluate(() => window.__configureCalls.length);
    check('invalid service URL shows an error and configures nothing', badState === 'error' && badCalls === 0, 'state=' + badState + ' calls=' + badCalls);

    await page.evaluate(() => {
      document.querySelector('#serviceUrl').value = 'https://mail-tracker.example.com/';
      document.querySelector('#serviceToken').value = '';
      document.querySelector('#serviceConfigForm').requestSubmit();
    });
    await page.waitForFunction(() => document.querySelector('#serviceConfigMessage')?.textContent.includes('Service configuration saved.'), null, { timeout: 5000 });
    const goodCall = await page.evaluate(() => window.__configureCalls[window.__configureCalls.length - 1] || null);
    check('same-URL blank token saves with the token kept', !!goodCall && goodCall.serviceUrl === 'https://mail-tracker.example.com' && goodCall.hasToken === false, JSON.stringify(goodCall));

    check('no page errors', errors.length === 0, errors.join('; '));
    await page.screenshot({ path: '/private/tmp/mailview-sidepanel-detail-refresh.png', fullPage: true });
    await ctx.close();
  } finally {
    await browser.close();
  }
  console.log('SIDEPANEL DETAIL RESULT failures=' + failures);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('ERROR', e); process.exit(2); });
