const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' :: ' + extra : ''));
  if (!cond) failures += 1;
}
function extract(file, marker, endMarker) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const start = src.indexOf(marker);
  if (start < 0) throw new Error('marker missing: ' + marker);
  const end = src.indexOf(endMarker, start);
  if (end < 0) throw new Error('end missing: ' + marker);
  return src.slice(start, end + endMarker.length);
}
function loadFn(file, marker, endMarker, name) {
  return new Function(extract(file, marker, endMarker) + '; return ' + name + ';')();
}
const serviceDate = loadFn('extension/sidepanel.js', 'function serviceDate(value) {', '\n}\n', 'serviceDate');
const ownModalDate = loadFn('extension/content.js', 'function ownModalDate(value) {', '\n  }\n', 'ownModalDate');
const calDayLabel = loadFn('extension/compose.js', 'function calDayLabel(dateStr) {', '\n  }\n', 'calDayLabel');
const instant = '2026-12-15T00:15:00Z';
const zone = process.env.TZ || '';
const expectedLabel = zone.includes('London') ? 'GMT' : zone.includes('New_York') ? 'EST' : '';
for (const pair of [['sidepanel serviceDate', serviceDate], ['content ownModalDate', ownModalDate]]) {
  const name = pair[0];
  const fn = pair[1];
  const out = fn(instant);
  check(name + ' is human readable, not raw ISO', !out.includes('T00:15') && !out.endsWith('Z') && out.includes('2026'), out);
  if (expectedLabel) check(name + ' carries detected zone label ' + expectedLabel, out.includes(expectedLabel), out);
  check(name + ' empty and invalid input stay empty', fn('') === '' && fn('not-a-date') === '', JSON.stringify(fn('not-a-date')));
}
const dayOut = calDayLabel('2026-12-15');
check('compose calendar day label is localized text', dayOut !== '2026-12-15' && dayOut.length > 3, dayOut);
const composeSrc = fs.readFileSync(path.join(ROOT, 'extension/compose.js'), 'utf8');
check('compose scheduled status carries zone label', composeSrc.includes('Scheduled with tracking for') && composeSrc.includes("timeZoneName: 'short'"));
check('compose calendar no longer hard codes en-US', !composeSrc.includes('toLocaleDateString("en-US"'));
console.log(failures ? ('RESULT FAILURES=' + failures) : 'RESULT ALL PASS');
process.exit(failures ? 1 : 0);
