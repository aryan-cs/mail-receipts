const fs = require('fs');
const path = require('path');
let chromium;
try { ({chromium} = require('playwright')); }
catch (_) { ({chromium} = require('/Users/aryan/.npm/_npx/31e32ef8478fbf80/node_modules/playwright')); }
const DIR = __dirname;
const ROOT = path.resolve(DIR, '..', '..');
const CONTENT = path.join(ROOT, 'extension', 'content.js');
const OUT = process.env.SCREENSHOT_DIR || '/private/tmp/mailview-sent-status-shots';
fs.mkdirSync(OUT, {recursive: true});
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' :: ' + extra : ''));
  if (!cond) failures += 1;
}
async function launch() {
  try { return await chromium.launch({headless: true}); }
  catch (e) {
    const exe = process.env.HOME + '/Library/Caches/ms-playwright/chromium-1259/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
    return await chromium.launch({headless: true, executablePath: exe});
  }
}
async function badges(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('.mail-view-own-badge')).map(b => ({
    text: b.textContent.trim(),
    state: b.dataset.state,
    checks: b.dataset.checks,
    paths: b.querySelectorAll('svg.mail-view-own-check path').length,
    pathClasses: Array.from(b.querySelectorAll('svg.mail-view-own-check path')).map(p => p.getAttribute('class') || '')
  })));
}
async function newPage(browser, scheme) {
  const ctx = await browser.newContext({viewport: {width: 1100, height: 760}, colorScheme: scheme, timezoneId: 'America/New_York'});
  await ctx.addInitScript({path: path.join(DIR, 'stub.js')});
  const page = await ctx.newPage();
  return {ctx, page};
}
(async () => {
  const browser = await launch();
  const errors = [];
  try {
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('sent: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-sent-status.html') + '#sent');
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge').length === 12);
      await page.waitForTimeout(500);
      const got = await badges(page);
      const wantChecks = 'double-green,double-green,question,mixed,question,question,question,double-green,question,double-green,mixed,question';
      const wantLabels = 'Opened 3x|opened,Clicked 2x|clicked,Untracked|untracked,Unopened|unopened,Untracked|untracked,Untracked|untracked,Untracked|untracked,Opened 1x|opened,Untracked|untracked,Opened 4x|opened,Unopened|unopened,Untracked|untracked';
      check('sent one-to-one checks sequence', got.map(b => b.checks).join(',') === wantChecks, got.map(b => b.checks).join(','));
      check('sent labels and states', got.map(b => b.text + '|' + b.state).join(',') === wantLabels, got.map(b => b.text + '|' + b.state).join(','));
      check('mixed badge has muted back plus green front', got[3].pathClasses.join(' ').includes('mv-check-muted') && got[3].pathClasses.join(' ').includes('mv-check-green') && got[3].paths === 2, got[3].pathClasses.join(','));
      check('double green badges are single green glyph', got[0].paths === 1 && got[0].pathClasses.join(' ').includes('mv-check-green'), got[0].pathClasses.join(','));
      await page.screenshot({path: path.join(OUT, 'sent-light.png'), fullPage: true});
      const fillOf = async (idx) => page.evaluate((i) => {
        const b = document.querySelectorAll('.mail-view-own-badge')[i];
        return Array.from(b.querySelectorAll('svg.mail-view-own-check path')).map(p => getComputedStyle(p).fill);
      }, idx);
      const mixedFills = await fillOf(3);
      check('unopened fills differ (green plus muted)', mixedFills.length === 2 && mixedFills[0] !== mixedFills[1], mixedFills.join(','));
      await page.evaluate(() => {
        const stamp = new Date().toISOString();
        for (const fn of window.__mvListeners) fn({type: 'SERVICE_OPEN_EVENT', event: {id: 'm3', openCount: 1, firstOpenAt: stamp, lastOpenAt: stamp, first: true}}, {}, () => {});
      });
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge')[3]?.dataset.checks === 'double-green');
      let now = await badges(page);
      check('open event flips open list to double green', now[3].state === 'opened' && now[3].text === 'Opened 1x' && now[2].checks === 'question', JSON.stringify(now[3]));
      await page.evaluate(() => {
        for (const fn of window.__mvListeners) fn({type: 'SERVICE_CLICK_EVENT', event: {id: 'm3', clickCount: 1}}, {}, () => {});
      });
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge')[3]?.dataset.state === 'clicked');
      now = await badges(page);
      check('click event flips to clicked', now[3].text === 'Clicked 1x' && now[3].checks === 'double-green', JSON.stringify(now[3]));
      await page.screenshot({path: path.join(OUT, 'sent-after-events.png'), fullPage: true});
      await page.evaluate(() => {
        document.querySelectorAll('tr.zA').forEach(row => {
          row.style.height = '76px';
          row.querySelectorAll('td').forEach(cell => { cell.style.paddingTop = '26px'; });
        });
        window.dispatchEvent(new Event('resize'));
      });
      await page.waitForTimeout(700);
      const tall = await badges(page);
      check('tall rows keep one badge per row after resize', tall.length === 12, 'count=' + tall.length);
      await page.screenshot({path: path.join(OUT, 'sent-tall-light.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'dark');
      page.on('pageerror', e => errors.push('sent-dark: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-sent-status.html') + '#sent');
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge').length === 12);
      await page.waitForTimeout(500);
      const got = await badges(page);
      check('dark sent checks sequence', got.map(b => b.checks).join(',') === 'double-green,double-green,question,mixed,question,question,question,double-green,question,double-green,mixed,question', got.map(b => b.checks).join(','));
      await page.evaluate(() => { document.body.style.background = '#161616'; });
      await page.screenshot({path: path.join(OUT, 'sent-dark.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('scheduled: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-scheduled-status.html') + '#scheduled');
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge').length === 3);
      await page.waitForTimeout(400);
      const got = await badges(page);
      check('scheduled shows clock only for future records', got.map(b => b.checks).join(',') === 'schedule,question,question', got.map(b => b.checks).join(','));
      check('scheduled labels', got.map(b => b.text).join(',') === 'Tracked,Untracked,Untracked', got.map(b => b.text).join(','));
      await page.screenshot({path: path.join(OUT, 'scheduled-light.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('search: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-sent-status.html') + '#search/in%3Asent');
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge').length === 12);
      await page.waitForTimeout(400);
      const got = await badges(page);
      check('scoped in:sent search matches sent view', got[0].checks === 'double-green' && got[3].checks === 'mixed' && got[7].text === 'Opened 1x', got.map(b => b.checks).join(','));
      await ctx.close();
    }
  } finally {
    check('no page errors', errors.length === 0, errors.join(' | '));
    await browser.close();
  }
  console.log(failures ? ('RESULT FAILURES=' + failures) : 'RESULT ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error('FATAL', e && e.stack || e); process.exit(2); });
