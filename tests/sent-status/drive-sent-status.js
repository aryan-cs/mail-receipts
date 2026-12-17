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
    pathClasses: Array.from(b.querySelectorAll('svg.mail-view-own-check path')).map(p => p.getAttribute('class') || ''),
    pathTransforms: Array.from(b.querySelectorAll('svg.mail-view-own-check path')).map(p => p.getAttribute('transform') || ''),
    viewBox: (b.querySelector('svg.mail-view-own-check') || {}).getAttribute ? (b.querySelector('svg.mail-view-own-check').getAttribute('viewBox') || '') : ''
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
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge').length === 14);
      await page.waitForTimeout(500);
      const got = await badges(page);
      const wantChecks = 'double-green,double-green,question,green-gray,double-gray,question,question,double-green,question,double-green,green-gray,question,green-gray,double-gray';
      const wantLabels = 'Opened 3x|opened,Clicked 2x|clicked,Untracked|untracked,Unopened|unopened,Tracked|tracked,Untracked|untracked,Untracked|untracked,Opened 1x|opened,Untracked|untracked,Opened 4x|opened,Unopened|unopened,Untracked|untracked,Unopened|unopened,Tracked|tracked';
      check('sent one-to-one checks sequence', got.map(b => b.checks).join(',') === wantChecks, got.map(b => b.checks).join(','));
      check('sent labels and states', got.map(b => b.text + '|' + b.state).join(',') === wantLabels, got.map(b => b.text + '|' + b.state).join(','));
      check('sent-unopened badge is green-gray split done_all', got[3].paths === 2 && got[3].pathClasses.join(',') === 'mv-check-green,mv-check-muted' && got[3].viewBox === '0 -960 960 960', got[3].pathClasses.join(',') + ' viewBox=' + got[3].viewBox);
      check('pending tracked badge is a double muted check', got[4].paths === 1 && got[4].pathClasses.join(' ').includes('mv-check-muted') && got[4].viewBox === '0 -960 960 960', got[4].pathClasses.join(',') + ' viewBox=' + got[4].viewBox);
      check('blank-subject test row is single gray', got[12].checks === 'green-gray' && got[12].text === 'Unopened' && got[13].checks === 'double-gray' && got[13].text === 'Tracked', got[12].checks + '/' + got[12].text + ' ' + got[13].checks + '/' + got[13].text);
      check('double green badges are single green glyph', got[0].paths === 1 && got[0].pathClasses.join(' ').includes('mv-check-green'), got[0].pathClasses.join(','));
      await page.screenshot({path: path.join(OUT, 'sent-light.png'), fullPage: true});
      const fillOf = async (idx) => page.evaluate((i) => {
        const b = document.querySelectorAll('.mail-view-own-badge')[i];
        return Array.from(b.querySelectorAll('svg.mail-view-own-check path')).map(p => getComputedStyle(p).fill);
      }, idx);
      const singleFill = await fillOf(3);
      const doubleGrayFill = await fillOf(4);
      const doubleGreenFill = await fillOf(0);
      check('sent-unopened is green+gray, pending is muted gray, opened is green', singleFill.length === 2 && doubleGrayFill.length === 1 && singleFill[0] === doubleGreenFill[0] && singleFill[1] === doubleGrayFill[0], singleFill.join(',') + ' | ' + doubleGrayFill.join(',') + ' | ' + doubleGreenFill.join(','));
      await page.evaluate(() => {
        const row = document.querySelectorAll('tr.zA')[3];
        window.__mvBeforeCell = row.querySelector('.mail-view-own-cell');
        window.__mvBeforeBadge = row.querySelector('.mail-view-own-badge');
        const stamp = new Date().toISOString();
        for (const fn of window.__mvListeners) fn({type: 'SERVICE_OPEN_EVENT', event: {id: 'm3', openCount: 1, firstOpenAt: stamp, lastOpenAt: stamp, first: true}}, {}, () => {});
      });
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge')[3]?.dataset.checks === 'double-green');
      let now = await badges(page);
      check('open event flips open list to double green', now[3].state === 'opened' && now[3].text === 'Opened 1x' && now[2].checks === 'question', JSON.stringify(now[3]));
      const retained = await page.evaluate(() => {
        const row = document.querySelectorAll('tr.zA')[3];
        return {
          sameCell: row.querySelector('.mail-view-own-cell') === window.__mvBeforeCell,
          sameBadge: row.querySelector('.mail-view-own-badge') === window.__mvBeforeBadge,
          cells: row.querySelectorAll('.mail-view-own-cell').length,
          badges: row.querySelectorAll('.mail-view-own-badge').length
        };
      });
      check('badge cell and node are retained across open rerender', retained.sameCell && retained.sameBadge && retained.cells === 1 && retained.badges === 1, JSON.stringify(retained));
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
      check('tall rows keep one badge per row after resize', tall.length === 14, 'count=' + tall.length);
      await page.screenshot({path: path.join(OUT, 'sent-tall-light.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('hover: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-sent-status.html') + '#sent');
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge').length === 14);
      await page.waitForTimeout(500);
      const align = await page.evaluate(() => Array.from(document.querySelectorAll('tr.zA')).map((row, i) => {
        const star = row.querySelector('.st svg');
        const glyph = row.querySelector('.mail-view-own-badge svg');
        if (!star || !glyph) return {i, dy: null};
        const sr = star.getBoundingClientRect();
        const br = glyph.getBoundingClientRect();
        return {i, dy: Math.abs((sr.top + sr.height / 2) - (br.top + br.height / 2))};
      }));
      check('badge glyphs align to star line in every state', align.every(a => a.dy !== null && a.dy <= 1), JSON.stringify(align));
      const fillAt = async (idx) => page.evaluate((i) => {
        const b = document.querySelectorAll('.mail-view-own-badge')[i];
        const pth = b ? b.querySelector('svg.mail-view-own-check path') : null;
        return pth ? getComputedStyle(pth).fill : '';
      }, idx);
      try { await page.locator('tr.zA').first().locator('.yW').hover({timeout: 5000}); } catch (_) {}
      await page.waitForTimeout(350);
      const hoverGreenFill = await fillAt(0);
      const hoverGreenChecks = (await badges(page))[0].checks;
      check('hover brightens double green instead of swapping glyph', hoverGreenChecks === 'double-green' && hoverGreenFill === 'rgb(40, 209, 102)', hoverGreenChecks + ' fill=' + hoverGreenFill);
      try { await page.locator('tr.zA').nth(4).locator('.yW').hover({timeout: 5000}); } catch (_) {}
      await page.waitForTimeout(350);
      const hoverMutedFill = await fillAt(4);
      const hoverMutedChecks = (await badges(page))[4].checks;
      check('hover deepens double gray instead of swapping glyph', hoverMutedChecks === 'double-gray' && hoverMutedFill === 'rgb(32, 33, 36)', hoverMutedChecks + ' fill=' + hoverMutedFill);
      await page.evaluate(() => {
        const row = document.querySelectorAll('tr.zA')[3];
        const subject = row.querySelector('.bog');
        if (subject) subject.style.fontWeight = '400';
        window.dispatchEvent(new Event('resize'));
      });
      await page.waitForTimeout(900);
      const readMutedFill = await page.evaluate(() => { const p = document.querySelectorAll('.mail-view-own-badge')[3]?.querySelector('.mv-check-muted'); return p ? getComputedStyle(p).fill : ''; });
      const unreadMutedFill = await page.evaluate(() => { const p = document.querySelectorAll('.mail-view-own-badge')[10]?.querySelector('.mv-check-muted'); return p ? getComputedStyle(p).fill : ''; });
      check('read and unread rows rest at native gray #5D5D5D', readMutedFill === 'rgb(93, 93, 93)' && unreadMutedFill === 'rgb(93, 93, 93)', 'row3=' + readMutedFill + ' row10=' + unreadMutedFill);
      const questionColor = await page.evaluate(() => { const b = document.querySelectorAll('.mail-view-own-badge')[8]; return b ? getComputedStyle(b).color + ' / ' + b.dataset.checks : 'missing'; });
      check('question mark rests at native gray #5D5D5D', questionColor === 'rgb(93, 93, 93) / question', questionColor);
      await page.evaluate(() => {
        for (const idx of [12, 8, 2]) {
          const row = document.querySelectorAll('tr.zA')[idx];
          const xw = row.querySelector('.xW');
          const date = xw.querySelector('span');
          if (date) date.style.display = 'none';
          const acts = document.createElement('span');
          acts.innerHTML = '<button title="Archive">A</button>';
          xw.appendChild(acts);
        }
      });
      await page.waitForTimeout(1200);
      const afterHover = await badges(page);
      check('Gmail hover date hiding keeps settled badges', afterHover[12].checks === 'green-gray' && afterHover[8].checks === 'question' && afterHover[2].checks === 'question' && afterHover[0].checks === 'double-green', 'row12=' + afterHover[12].checks + ' row8=' + afterHover[8].checks + ' row2=' + afterHover[2].checks + ' row0=' + afterHover[0].checks);
      await page.screenshot({path: path.join(OUT, 'sent-hover-light.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'dark');
      page.on('pageerror', e => errors.push('sent-dark: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-sent-status.html') + '#sent');
      await page.evaluate(() => { document.body.style.backgroundColor = '#202124'; });
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge').length === 14);
      await page.waitForTimeout(500);
      const got = await badges(page);
      check('dark sent checks sequence', got.map(b => b.checks).join(',') === 'double-green,double-green,question,green-gray,double-gray,question,question,double-green,question,double-green,green-gray,question,green-gray,double-gray', got.map(b => b.checks).join(','));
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
      check('scheduled shows double gray for tracked, never opened or clock', got.map(b => b.checks).join(',') === 'double-gray,double-gray,question', got.map(b => b.checks).join(','));
      check('scheduled labels', got.map(b => b.text).join(',') === 'Tracked,Tracked,Untracked', got.map(b => b.text).join(','));
      await page.screenshot({path: path.join(OUT, 'scheduled-light.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('search: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-sent-status.html') + '#search/in%3Asent');
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge').length === 14);
      await page.waitForTimeout(400);
      const got = await badges(page);
      check('scoped in:sent search matches sent view', got[0].checks === 'double-green' && got[3].checks === 'green-gray' && got[7].text === 'Opened 1x' && got[12].checks === 'green-gray', got.map(b => b.checks).join(','));
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('thread: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-thread-status.html') + '#sent/QgrcFixture123');
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-thread-badge').length === 3);
      await page.waitForTimeout(500);
      const threadBadges = await page.evaluate(() => Array.from(document.querySelectorAll('.mail-view-own-thread-badge')).map(b => {
        const host = b.parentElement;
        const timeEl = host ? host.querySelector('span.g3') : null;
        return {
          text: b.textContent.trim(), state: b.dataset.state, checks: b.dataset.checks,
          afterTime: Boolean(timeEl && b.previousSibling === timeEl),
          inHeader: Boolean(host && host.classList.contains('gK')),
          starAfter: Boolean(host && host.querySelector('.star') && b.compareDocumentPosition(host.querySelector('.star')) & Node.DOCUMENT_POSITION_FOLLOWING)
        };
      }));
      check('thread badges follow each message timestamp', threadBadges.map(b => b.checks).join(',') === 'green-gray,double-green,question' && threadBadges.every(b => b.afterTime && b.inHeader), JSON.stringify(threadBadges));
      check('thread badges sit before star actions', threadBadges.every(b => b.starAfter), JSON.stringify(threadBadges.map(b => b.starAfter)));
      await page.screenshot({path: path.join(OUT, 'thread-light.png'), fullPage: true});
      await page.locator('.mail-view-own-thread-badge').nth(0).click();
      await page.waitForFunction(() => document.querySelector('.mail-view-own-overlay .mail-view-own-stats'));
      const firstDetail = await page.evaluate(() => {
        const panel = document.querySelector('.mail-view-own-overlay');
        const stats = panel ? Array.from(panel.querySelectorAll('.mail-view-own-stats span')).map(el => el.textContent.trim()) : [];
        const timeline = panel ? Array.from(panel.querySelectorAll('.mail-view-own-timeline li')).map(el => el.textContent.replace(/\s+/g, ' ').trim()) : [];
        return {stats, timeline};
      });
      check('first thread badge opens details for the self-send record', firstDetail.stats.join('|') === 'Unopened|0 opens|0 clicks' && firstDetail.timeline.join('|').includes('Sent'), JSON.stringify(firstDetail));
      await page.click('.mail-view-own-close');
      await page.waitForFunction(() => !document.querySelector('.mail-view-own-overlay'));
      await page.locator('.mail-view-own-thread-badge').nth(1).click();
      await page.waitForFunction(() => document.querySelector('.mail-view-own-overlay .mail-view-own-stats'));
      const secondDetail = await page.evaluate(() => {
        const panel = document.querySelector('.mail-view-own-overlay');
        const stats = panel ? Array.from(panel.querySelectorAll('.mail-view-own-stats span')).map(el => el.textContent.trim()) : [];
        return {stats};
      });
      check('second thread badge opens details for the earlier sent message', secondDetail.stats.join('|') === 'Opened 1x|1 opens|0 clicks', JSON.stringify(secondDetail));
      await page.click('.mail-view-own-close');
      await page.waitForFunction(() => !document.querySelector('.mail-view-own-overlay'));
      const threadControlKinds = await page.evaluate(() => Array.from(document.querySelectorAll('.mail-view-own-thread-badge')).map(b => b.tagName));
      check('only tracked thread badges are clickable controls', threadControlKinds.join(',') === 'BUTTON,BUTTON,SPAN', threadControlKinds.join(','));
      await page.evaluate(() => {
        const stamp = new Date().toISOString();
        for (const fn of window.__mvListeners) fn({type: 'SERVICE_OPEN_EVENT', event: {id: 'm11', openCount: 1, firstOpenAt: stamp, lastOpenAt: stamp, first: true}}, {}, () => {});
      });
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-thread-badge')[0]?.dataset.checks === 'double-green');
      const threadCount = await page.evaluate(() => document.querySelectorAll('.mail-view-own-thread-badge').length);
      check('thread badge flips to double green without duplicates', threadCount === 3, 'count=' + threadCount);
      await page.locator('.mail-view-own-thread-badge').nth(0).click();
      await page.waitForFunction(() => document.querySelector('.mail-view-own-overlay .mail-view-own-stats'));
      const firstAfterOpen = await page.evaluate(() => {
        const panel = document.querySelector('.mail-view-own-overlay');
        const stats = panel ? Array.from(panel.querySelectorAll('.mail-view-own-stats span')).map(el => el.textContent.trim()) : [];
        return {stats};
      });
      check('thread details stay attached to the same message after an open event', firstAfterOpen.stats.join('|') === 'Opened 1x|1 opens|0 clicks', JSON.stringify(firstAfterOpen));
      await page.click('.mail-view-own-close');
      await page.waitForFunction(() => !document.querySelector('.mail-view-own-overlay'));
      await page.screenshot({path: path.join(OUT, 'thread-after-open.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'dark');
      page.on('pageerror', e => errors.push('thread-dark: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-thread-status.html') + '#sent/QgrcFixture123');
      await page.evaluate(() => { document.body.style.background = '#161616'; });
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-thread-badge').length === 3);
      await page.waitForTimeout(400);
      await page.evaluate(() => { document.body.style.background = '#161616'; });
      await page.screenshot({path: path.join(OUT, 'thread-dark.png'), fullPage: true});
      const got = await page.evaluate(() => Array.from(document.querySelectorAll('.mail-view-own-thread-badge')).map(b => b.dataset.checks).join(','));
      check('dark thread checks sequence', got === 'green-gray,double-green,question', got);
      const darkThreadMutedFill = await page.evaluate(() => {
        const b = document.querySelectorAll('.mail-view-own-thread-badge')[0];
        const pth = b ? b.querySelector('svg.mail-view-own-check .mv-check-muted') : null;
        return pth ? getComputedStyle(pth).fill : '';
      });
      check('dark thread muted gray is #9AA0A6', darkThreadMutedFill === 'rgb(154, 160, 166)', darkThreadMutedFill);
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('thread-bare-time: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-thread-status.html') + '#sent/QgrcFixture123');
      await page.evaluate(() => {
        const stamp = document.querySelector('span.g3');
        if (stamp) {
          stamp.removeAttribute('title');
          stamp.textContent = '7:15 PM (34 minutes ago)';
        }
      });
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-thread-badge').length === 3);
      await page.waitForTimeout(500);
      const bareThread = await page.evaluate(() => Array.from(document.querySelectorAll('.mail-view-own-thread-badge')).map(b => ({state: b.dataset.state, checks: b.dataset.checks})));
      check('thread bare-time date still matches blank-subject record', bareThread[0].checks === 'green-gray' && bareThread[0].state === 'unopened', JSON.stringify(bareThread));
      const threadGreenFill = await page.evaluate(() => {
        const b = document.querySelectorAll('.mail-view-own-thread-badge')[1];
        const pth = b ? b.querySelector('svg.mail-view-own-check path') : null;
        return pth ? getComputedStyle(pth).fill : '';
      });
      check('opened thread double green is vivid', bareThread[1].checks === 'double-green' && threadGreenFill === 'rgb(40, 209, 102)', JSON.stringify(bareThread[1]) + ' fill=' + threadGreenFill);
      const threadGray = await page.evaluate(() => {
        const badges = document.querySelectorAll('.mail-view-own-thread-badge');
        const mutedPath = badges[0] ? badges[0].querySelector('svg.mail-view-own-check .mv-check-muted') : null;
        const questionBadge = badges[2] || null;
        const questionSvg = questionBadge ? questionBadge.querySelector('svg.mail-view-own-check') : null;
        const badgeStyle = badges[0] ? getComputedStyle(badges[0]) : null;
        return {
          mutedFill: mutedPath ? getComputedStyle(mutedPath).fill : '',
          questionColor: questionBadge ? getComputedStyle(questionBadge).color : '',
          questionOpacity: questionSvg ? getComputedStyle(questionSvg).opacity : '',
          marginLeft: badgeStyle ? badgeStyle.marginLeft : '',
          marginRight: badgeStyle ? badgeStyle.marginRight : ''
        };
      });
      check('thread gray matches native header gray #454746 at full opacity', threadGray.mutedFill === 'rgb(69, 71, 70)' && threadGray.questionColor === 'rgb(69, 71, 70)' && threadGray.questionOpacity === '1', JSON.stringify(threadGray));
      check('thread badge shifts 6px right within same footprint', threadGray.marginLeft === '12px' && threadGray.marginRight === '-4px', JSON.stringify(threadGray));
      await page.screenshot({path: path.join(OUT, 'thread-bare-time-light.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('thread-live-shape: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-thread-status.html') + '#sent/QgrcFixture123');
      await page.evaluate(() => {
        const first = document.querySelectorAll('.adn')[0];
        if (!first) return;
        const senderCell = first.querySelector('td');
        const sender = first.querySelector('.gD');
        if (sender) {
          sender.removeAttribute('email');
          sender.textContent = 'Aryan Gupta';
          const go = document.createElement('span');
          go.className = 'go';
          go.textContent = '<aryan.cs.app@gmail.com>';
          sender.after(go);
        }
        const recip = first.querySelector('.g2');
        if (recip) {
          const plain = document.createElement('div');
          plain.textContent = 'to Aryan ▾';
          recip.replaceWith(plain);
        }
        const stamp = first.querySelector('span.g3');
        if (stamp) {
          stamp.removeAttribute('title');
          stamp.textContent = '7:15 PM (1 hour ago)';
        }
        if (senderCell) senderCell.setAttribute('aria-label', 'to Aryan');
      });
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-thread-badge').length === 3);
      await page.waitForTimeout(500);
      const liveShape = await page.evaluate(() => {
        const first = document.querySelectorAll('.mail-view-own-thread-badge')[0];
        const question = document.querySelectorAll('.mail-view-own-thread-badge')[2];
        const path = first ? first.querySelector('svg.mail-view-own-check .mv-check-muted') : null;
        return {
          checks: first ? first.dataset.checks : null,
          state: first ? first.dataset.state : null,
          mutedFill: path ? getComputedStyle(path).fill : '',
          questionColor: question ? getComputedStyle(question).color : ''
        };
      });
      check('live screenshot header shape still resolves to tracked single gray', liveShape.checks === 'green-gray' && liveShape.state === 'unopened', JSON.stringify(liveShape));
      check('live screenshot thread muted color matches native header icons #454746', liveShape.mutedFill === 'rgb(69, 71, 70)' && liveShape.questionColor === 'rgb(69, 71, 70)', JSON.stringify(liveShape));
      await page.screenshot({path: path.join(OUT, 'thread-live-shape-light.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('thread-orphan-fallback: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-thread-status.html') + '#sent/QgrcFixture123');
      await page.evaluate(() => {
        const extra = [
          '2026-12-15T21:27:31.215Z', '2026-12-15T21:27:31.038Z', '2026-12-15T21:27:30.928Z'
        ];
        for (const [i, createdAt] of extra.entries()) {
          window.__mvRows.push({
            id: 'dup-self-' + i,
            subject: '',
            recipients: ['aryan.cs.app@gmail.com'],
            createdAt,
            sentAt: null,
            firstOpenAt: null,
            lastOpenAt: null,
            openCount: 0,
            clickCount: 0
          });
        }
        const first = document.querySelectorAll('.adn')[0];
        if (!first) return;
        const sender = first.querySelector('.gD');
        if (sender) sender.removeAttribute('email');
        const recip = first.querySelector('.g2');
        if (recip) {
          const plain = document.createElement('div');
          plain.textContent = 'to Aryan';
          recip.replaceWith(plain);
        }
        const stamp = first.querySelector('span.g3');
        if (stamp) {
          stamp.removeAttribute('title');
          stamp.textContent = 'moments ago';
        }
      });
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-thread-badge').length === 3);
      await page.waitForTimeout(500);
      const orphanFallback = await page.evaluate(() => {
        const first = document.querySelectorAll('.mail-view-own-thread-badge')[0];
        return first ? { checks: first.dataset.checks, state: first.dataset.state, text: first.textContent.trim() } : null;
      });
      check('pending self-send prepares do not shadow the one real sent record when thread date parsing fails', orphanFallback && orphanFallback.checks === 'green-gray' && orphanFallback.state === 'unopened', JSON.stringify(orphanFallback));
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('thread-rfc-backfill: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-thread-status.html') + '#sent/QgrcFixture123');
      await page.evaluate(() => {
        const first = document.querySelectorAll('.adn tr')[0];
        const recipient = first.querySelector('.g2');
        const recipientRow = first.parentElement.insertRow();
        recipientRow.insertCell().append(recipient);
        first.closest('.adn').setAttribute('data-message-id', '#msg-a:r-12345');
        const realFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
          const url = String(input && input.url ? input.url : input);
          if (/view=om/.test(url) && /permmsgid=msg-a(?:%3A|:)r-12345/.test(url)) {
            return new Response('<html><pre>Message-ID: &lt;threaded-self-send@example.com&gt;\nSubject: (no subject)\n\nMessage-ID: &lt;quoted@example.com&gt;</pre></html>', { status: 200, headers: { 'content-type': 'text/html' } });
          }
          return realFetch(input, init);
        };
      });
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-thread-badge').length === 3);
      await page.waitForFunction(() => Array.isArray(window.__mvServiceSentCalls) && window.__mvServiceSentCalls.some(call => call && call.id === 'm11' && call.rfcMessageId === '<threaded-self-send@example.com>'), null, {timeout: 5000});
      const backfill = await page.evaluate(() => window.__mvServiceSentCalls.filter(call => call && call.rfcMessageId).map(call => ({id: call.id, rfcMessageId: call.rfcMessageId}))); 
      check('opened sent thread backfills RFC Message-ID from Gmail original view', backfill.length === 1 && backfill[0].id === 'm11' && backfill[0].rfcMessageId === '<threaded-self-send@example.com>', JSON.stringify(backfill));
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('thread-realworld: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-thread-status.html') + '#search/in%3Asent/QgrcFixture123');
      await page.evaluate(() => {
        // Real-header shape from the user screenshot: a stray panel heading
        // before the message area, a full-month-name title with a bare
        // relative timestamp, a text-only "to Name" recipient on the first
        // message and a recipient rendered as .gD on the second.
        const stray = document.createElement('h2');
        stray.textContent = 'Quick settings';
        document.body.insertBefore(stray, document.body.firstChild);
        const stamps = document.querySelectorAll('span.g3');
        if (stamps[0]) {
          stamps[0].setAttribute('title', 'Tuesday, December 15, 2026 at 7:15 PM');
          stamps[0].textContent = '7:15 PM (41 minutes ago)';
        }
        const firstEmailSpan = document.querySelector('.adn .g2 span[email]');
        if (firstEmailSpan) firstEmailSpan.remove();
        const secondEmailSpan = document.querySelectorAll('.adn .g2 span[email]')[0];
        if (secondEmailSpan) secondEmailSpan.className = 'gD';
      });
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-thread-badge').length === 3);
      await page.waitForTimeout(500);
      const realworld = await page.evaluate(() => Array.from(document.querySelectorAll('.mail-view-own-thread-badge')).map(b => b.dataset.checks));
      check('thread realworld header variants still match records', realworld.join(',') === 'green-gray,double-green,question', realworld.join(','));
      await page.screenshot({path: path.join(OUT, 'thread-realworld-light.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('thread-collapsed: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-thread-status.html') + '#sent/QgrcFixture123');
      await page.evaluate(() => {
        // Collapsed message: header stays visible, body is hidden.
        const bodies = document.querySelectorAll('.adn .a3s');
        if (bodies[1]) bodies[1].style.display = 'none';
      });
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-thread-badge').length === 3);
      await page.waitForTimeout(500);
      const collapsed = await page.evaluate(() => Array.from(document.querySelectorAll('.mail-view-own-thread-badge')).map(b => b.dataset.checks));
      check('thread collapsed message still matches its record', collapsed.join(',') === 'green-gray,double-green,question', collapsed.join(','));
      await page.screenshot({path: path.join(OUT, 'thread-collapsed-light.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('thread-dom-variants: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-thread-status.html') + '#sent/QgrcFixture123');
      await page.evaluate(() => {
        // Real-header shapes from the user screenshot: a stray visible
        // heading before the thread subject, the sender as an h3.gD
        // wrapper with the address in a .go span, text-only recipients,
        // a relative-only timestamp on the first message and a
        // full-month-name title on the second.
        const main = document.querySelector('[role="main"]');
        const stray = document.createElement('h2');
        stray.textContent = 'Conversation details';
        main.insertBefore(stray, main.firstChild);
        const mins = Math.max(1, Math.round((Date.now() - Date.parse('2026-12-16T00:15:00Z')) / 60000));
        const stamps = document.querySelectorAll('span.g3');
        if (stamps[0]) { stamps[0].removeAttribute('title'); stamps[0].textContent = '(' + mins + ' minutes ago)'; }
        if (stamps[1]) { stamps[1].setAttribute('title', 'Tuesday, December 15, 2026 at 9:00 AM'); stamps[1].textContent = '9:00 AM (11 hours ago)'; }
        document.querySelectorAll('.adn').forEach(row => {
          const sender = row.querySelector('span.gD');
          if (sender) {
            const h = document.createElement('h3');
            h.className = 'gD';
            h.innerHTML = '<span>Aryan Gupta</span> <span class="go">&lt;aryan.cs.app@gmail.com&gt;</span>';
            sender.replaceWith(h);
          }
          const emailSpan = row.querySelector('.g2 span[email]');
          if (emailSpan) emailSpan.remove();
        });
        document.title = '(no subject) - aryan.cs.app@gmail.com - Gmail';
      });
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-thread-badge').length === 3);
      await page.waitForTimeout(500);
      const variants = await page.evaluate(() => Array.from(document.querySelectorAll('.mail-view-own-thread-badge')).map(b => b.dataset.checks));
      check('thread DOM variants (stray heading, h3 sender, sender pollution, relative and full-month dates) still match', variants.join(',') === 'green-gray,double-green,question', variants.join(','));
      await page.screenshot({path: path.join(OUT, 'thread-dom-variants-light.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('thread-hydration: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-thread-status.html') + '#sent/QgrcFixture123');
      await page.evaluate(() => {
        // Header starts partial: no subject heading, empty recipient
        // line, timestamp title not yet attached.
        const subject = document.querySelector('[role="main"] h2');
        if (subject) subject.remove();
        const first = document.querySelectorAll('.adn')[0];
        const line = first.querySelector('.g2');
        if (line) line.textContent = '';
        const stamp = first.querySelector('span.g3');
        if (stamp) stamp.removeAttribute('title');
      });
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-thread-badge').length === 3);
      await page.waitForTimeout(500);
      const partial = await page.evaluate(() => document.querySelectorAll('.mail-view-own-thread-badge')[0]?.dataset.checks);
      check('thread badge drawn from partial header starts untracked', partial === 'question', partial);
      await page.evaluate(() => {
        const mainEl = document.querySelector('[role="main"]');
        const h = document.createElement('h2');
        h.textContent = '(no subject)';
        mainEl.insertBefore(h, document.querySelector('.adn'));
        const first = document.querySelectorAll('.adn')[0];
        const line = first.querySelector('.g2');
        if (line) line.innerHTML = 'to Aryan <span email="aryan.cs.app@gmail.com"></span>';
      });
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-thread-badge')[0]?.dataset.checks === 'green-gray', null, {timeout: 5000});
      check('thread badge updates in place when header finishes hydrating', true);
      await page.screenshot({path: path.join(OUT, 'thread-hydration-light.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('thread-navigation: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-thread-status.html') + '#sent/QgrcFixture123');
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-thread-badge').length === 3);
      await page.waitForTimeout(500);
      await page.evaluate(() => {
        const main = document.querySelector('[role="main"]');
        if (!main) return;
        main.innerHTML = `
<h2>(no subject)</h2>
<div class="adn"><div class="hx">
<table><tbody><tr>
<td><span class="gD" email="sam@example.com">Sam</span> <span class="g2">to me</span></td>
<td class="gH VYc0jb"><div class="gK"><span class="g3" title="Tue, Dec 15, 2026, 8:45:00 AM">8:45 AM</span><span class="star" title="Star">*</span><span class="act" title="Reply">R</span></div></td>
</tr></tbody></table>
<div class="a3s">Thanks, got it.</div>
</div></div>
<div class="adn"><div class="hx">
<table><tbody><tr>
<td><span class="gD" email="aryan.cs.app@gmail.com">Aryan Gupta</span> <span class="g2">to Sam <span email="sam@example.com"></span></span></td>
<td class="gH VYc0jb"><div class="gK"><span class="g3" title="Tue, Dec 15, 2026, 9:00:00 AM">9:00 AM</span><span class="star" title="Star">*</span><span class="act" title="Reply">R</span></div></td>
</tr></tbody></table>
<div class="a3s">Following up on the earlier note.</div>
</div></div>
<div class="adn"><div class="hx">
<table><tbody><tr>
<td><span class="gD" email="aryan.cs.app@gmail.com">Aryan Gupta</span> <span class="g2">to Aryan <span email="aryan.cs.app@gmail.com"></span></span></td>
<td class="gH VYc0jb"><div class="gK"><span class="g3" title="Tue, Dec 15, 2026, 7:15:00 PM">7:15 PM</span><span class="star" title="Star">*</span><span class="act" title="Reply">R</span></div></td>
</tr></tbody></table>
<div class="a3s" style="display:none">Collapsed self-send.</div>
</div></div>
<div class="adn"><div class="hx">
<table><tbody><tr>
<td><span class="gD" email="aryan.cs.app@gmail.com">Aryan Gupta</span> <span class="g2">to Walker <span email="walker@example.com"></span></span></td>
<td class="gH VYc0jb"><div class="gK"><span class="g3" title="Mon, Dec 14, 2026, 11:00:00 AM">Dec 14</span><span class="star" title="Star">*</span><span class="act" title="Reply">R</span></div></td>
</tr></tbody></table>
<div class="a3s">Still no record for this one.</div>
</div></div>`;
        document.title = '(no subject) - aryan.cs.app@gmail.com - Gmail';
        location.hash = '#sent/QgrcFixtureReplyNav';
      });
      await page.waitForFunction(() => {
        const rows = Array.from(document.querySelectorAll('.adn'));
        const badges = rows.map(row => row.querySelector('.mail-view-own-thread-badge'));
        return badges.filter(Boolean).length === 3 &&
          !badges[0] &&
          badges[1]?.dataset.checks === 'double-green' &&
          badges[2]?.dataset.checks === 'green-gray' &&
          badges[3]?.dataset.checks === 'question';
      }, null, {timeout: 5000});
      const navThread = await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('.adn'));
        const badges = rows.map(row => row.querySelector('.mail-view-own-thread-badge'));
        return {
          rowHasBadge: badges.map(Boolean),
          checks: badges.filter(Boolean).map(b => b.dataset.checks),
          afterTime: badges.filter(Boolean).every(b => {
            const host = b.parentElement;
            const timeEl = host ? host.querySelector('span.g3') : null;
            return Boolean(timeEl && b.previousSibling === timeEl);
          })
        };
      });
      check('thread navigation rerender keeps badges on sent replies only', JSON.stringify(navThread.rowHasBadge) === '[false,true,true,true]' && navThread.checks.join(',') === 'double-green,green-gray,question' && navThread.afterTime, JSON.stringify(navThread));
      await page.screenshot({path: path.join(OUT, 'thread-navigation-light.png'), fullPage: true});
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('scheduled-search: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-scheduled-status.html') + '#search/in%3Ascheduled');
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge').length === 3);
      await page.waitForTimeout(400);
      const got = await badges(page);
      check('scoped in:scheduled search shows tracked double gray', got.map(b => b.checks).join(',') === 'double-gray,double-gray,question', got.map(b => b.checks).join(','));
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'light');
      page.on('pageerror', e => errors.push('stability: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-sent-status.html') + '#sent');
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge').length === 14);
      await page.waitForTimeout(400);
      await page.evaluate(() => {
        const badges = Array.from(document.querySelectorAll('.mail-view-own-badge'));
        window.__mvStableBadges = badges;
        window.__mvBadgeParents = badges.map(b => b.parentNode);
        window.__mvBadgePrev = badges.map(b => b.previousSibling);
        window.__mvRemovedBadges = 0;
        const obs = new MutationObserver((muts) => {
          for (const m of muts) for (const n of m.removedNodes) {
            if (n && n.nodeType === 1) {
              if (n.classList && n.classList.contains('mail-view-own-badge')) window.__mvRemovedBadges += 1;
              const inner = n.querySelector ? n.querySelector('.mail-view-own-badge') : null;
              if (inner) window.__mvRemovedBadges += 1;
            }
          }
        });
        obs.observe(document.body, {childList: true, subtree: true});
        window.__mvStableObs = obs;
        let tick = 0;
        window.__mvChurnTimer = setInterval(() => {
          tick += 1;
          document.querySelectorAll('tr.zA').forEach((row, i) => {
            const date = row.querySelector('.xW span');
            if (date) date.style.display = (tick + i) % 2 ? 'none' : '';
          });
          if (tick % 2 === 0) window.dispatchEvent(new Event('resize'));
        }, 200);
      });
      await page.screenshot({path: path.join(OUT, 'stability-start.png'), fullPage: true});
      await page.waitForTimeout(1600);
      await page.screenshot({path: path.join(OUT, 'stability-mid.png'), fullPage: true});
      await page.waitForTimeout(1700);
      await page.screenshot({path: path.join(OUT, 'stability-end.png'), fullPage: true});
      const stability = await page.evaluate(() => {
        clearInterval(window.__mvChurnTimer);
        if (window.__mvStableObs) window.__mvStableObs.disconnect();
        const badges = Array.from(document.querySelectorAll('.mail-view-own-badge'));
        const sameNodes = badges.length === window.__mvStableBadges.length && badges.every((b, i) => b === window.__mvStableBadges[i] && b.parentNode === window.__mvBadgeParents[i] && b.previousSibling === window.__mvBadgePrev[i]);
        return {count: badges.length, sameNodes, removed: window.__mvRemovedBadges, checks: badges.map(b => b.dataset.checks).join(',')};
      });
      check('badges keep node identity through 3s of DOM churn', stability.count === 14 && stability.sameNodes && stability.removed === 0, JSON.stringify(stability));
      check('checks sequence unchanged after 3s churn', stability.checks === 'double-green,double-green,question,green-gray,double-gray,question,question,double-green,question,double-green,green-gray,question,green-gray,double-gray', stability.checks);
      await ctx.close();
    }
    {
      const {ctx, page} = await newPage(browser, 'dark');
      page.on('pageerror', e => errors.push('surface-mismatch: ' + e.message));
      await page.goto('file://' + path.join(DIR, 'gmail-sent-status.html') + '#sent');
      await page.addScriptTag({path: CONTENT});
      await page.waitForFunction(() => document.querySelectorAll('.mail-view-own-badge').length === 14);
      await page.waitForTimeout(500);
      const surfaceInfo = await page.evaluate(() => {
        const b = document.querySelectorAll('.mail-view-own-badge')[3];
        const pth = b ? b.querySelector('svg.mail-view-own-check .mv-check-muted') : null;
        return b ? (b.classList.contains('mv-force-light') ? 'light ' : 'unforced ') + (pth ? getComputedStyle(pth).fill : 'nofill') + ' / ' + b.dataset.checks : 'missing';
      });
      check('badges follow light Gmail surface under dark OS scheme', surfaceInfo === 'light rgb(93, 93, 93) / green-gray', surfaceInfo);
      await page.screenshot({path: path.join(OUT, 'sent-surface-light-under-dark-os.png'), fullPage: true});
      await ctx.close();
    }
  } finally {
    check('no page errors', errors.length === 0, errors.join(' | '));
    await browser.close();
  }
  console.log(failures ? ('RESULT FAILURES=' + failures) : 'RESULT ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error('FATAL', e && e.stack || e); process.exit(2); });
