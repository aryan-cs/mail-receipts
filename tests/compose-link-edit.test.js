// Regression test for collectCurrentOriginalLinks in extension/compose.js.
// Covers the case where a user edits a link after tracking preparation has
// rewritten it: the edited URL must be treated as a new original link so the
// prepared record is invalidated and re-prepared (checkPreparedStaleness).
// This exercises the shipped function extracted from compose.js with fake
// anchors. It is a unit-level test, not a full Gmail compose simulation.
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'extension', 'compose.js'), 'utf8');
const start = src.indexOf('function collectCurrentOriginalLinks(state)');
const end = src.indexOf('function restoreLinkRewrites', start);
if (start < 0 || end < 0) { console.log('FAIL could not extract collectCurrentOriginalLinks'); process.exit(1); }
const fnSrc = src.slice(start, end);
const protectedAnchors = new Set();
const collect = new Function('isProtectedElement', fnSrc + '\nreturn collectCurrentOriginalLinks;')(
  (el) => protectedAnchors.has(el)
);

let pass = 0, fail = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''));
  if (cond) pass += 1; else fail += 1;
}
function anchor(href, rewritten) {
  return { href, dataset: rewritten ? { mailViewLink: '1' } : {} };
}
function stateWith(anchors, rewrites) {
  return { editor: { querySelectorAll: () => anchors }, linkRewrites: rewrites };
}

const ORIGINAL = 'https://example.com/before?x=1#frag';
const REDIRECT = 'https://tracker.example/r/abc123';
const EDITED = 'https://example.com/after-edit?y=2#newfrag';

// 1. Unedited rewritten anchor resolves back to the recorded original.
{
  const a = anchor(REDIRECT, true);
  const got = collect(stateWith([a], [{ anchor: a, original: ORIGINAL, redirect: REDIRECT }]));
  check('unedited rewritten anchor returns original', got.length === 1 && got[0] === ORIGINAL, got);
}
// 2. Anchor manually edited after preparation returns the edited URL, not the stored original.
{
  const a = anchor(EDITED, true);
  const got = collect(stateWith([a], [{ anchor: a, original: ORIGINAL, redirect: REDIRECT }]));
  check('edited-after-prepare anchor returns edited URL', got.length === 1 && got[0] === EDITED, got);
}
// 3. A brand new plain link added after preparation is included.
{
  const a = anchor(REDIRECT, true);
  const b = anchor(EDITED, false);
  const got = collect(stateWith([a, b], [{ anchor: a, original: ORIGINAL, redirect: REDIRECT }]));
  check('new plain link included alongside rewritten original', got.length === 2 && got[0] === ORIGINAL && got[1] === EDITED, got);
}
// 4. Protected anchors (signature/quoted history) are excluded.
{
  const a = anchor(ORIGINAL, false);
  const sig = anchor('https://signature.example/logo', false);
  protectedAnchors.add(sig);
  const got = collect(stateWith([a, sig], []));
  protectedAnchors.delete(sig);
  check('protected signature link excluded', got.length === 1 && got[0] === ORIGINAL, got);
}
// 5. Non-http links are excluded.
{
  const got = collect(stateWith([anchor('mailto:someone@example.com', false), anchor(ORIGINAL, false)], []));
  check('mailto link excluded', got.length === 1 && got[0] === ORIGINAL, got);
}
// 6. Edited link that duplicates another current link is de-duplicated.
{
  const a = anchor(EDITED, true);
  const b = anchor(EDITED, false);
  const got = collect(stateWith([a, b], [{ anchor: a, original: ORIGINAL, redirect: REDIRECT }]));
  check('duplicate edited URL de-duplicated', got.length === 1 && got[0] === EDITED, got);
}
// 7. Removing a tracked link after preparation yields an empty set, which
//    differs from the recorded set, so staleness detection invalidates.
{
  const a = anchor(REDIRECT, true);
  const st = stateWith([a], [{ anchor: a, original: ORIGINAL, redirect: REDIRECT }]);
  const before = collect(st);
  st.editor = { querySelectorAll: () => [] };
  const after = collect(st);
  check('link removed after prepare empties current set', before.length === 1 && after.length === 0, { before, after });
}

console.log(`RESULT pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
