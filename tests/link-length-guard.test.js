// Guard: SERVICE_CREATE must not truncate link URLs to the Worker limit.
// Truncation would store a URL that can never match its anchor. Overlong
// links are dropped instead, leaving that anchor untracked.
// Run: node tests/link-length-guard.test.js
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'extension', 'background.js'), 'utf8');
let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + String(extra).slice(0, 200) : '')); }
}
check('no link truncation slice in SERVICE_CREATE', !src.includes('.map(value => value.slice(0, 2048))'));
check('overlong links filtered by length', src.includes('typeof value === "string" && value.length <= 2048'));
// Behavior mirror of the filter expression on representative inputs.
const keep = (v) => typeof v === 'string' && v.length <= 2048;
check('short url kept', keep('https://example.com/a?x=1') === true);
check('2048 url kept', keep('https://example.com/' + 'a'.repeat(2048 - 20)) === true);
check('2049 url dropped', keep('https://example.com/' + 'a'.repeat(2049 - 20)) === false);
check('non-string dropped', keep(42) === false);
console.log('LINK LENGTH GUARD RESULT pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
