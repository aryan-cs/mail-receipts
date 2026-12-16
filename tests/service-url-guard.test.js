// Guard: the saved service URL must be a bare HTTPS origin (HTTP only on
// localhost), with no credentials, query, fragment, or path, and the
// detected locale settings must validate before they sync to the Worker.
// Functions are extracted from the real background.js, following the
// timestamp-format test pattern. Run: node tests/service-url-guard.test.js
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + String(extra).slice(0, 200) : '')); }
}
function extract(src, marker) {
  const start = src.indexOf(marker);
  if (start < 0) throw new Error('marker missing: ' + marker);
  const end = src.indexOf('\n}\n', start);
  if (end < 0) throw new Error('end missing: ' + marker);
  return src.slice(start, end + 3);
}
const src = fs.readFileSync(path.join(ROOT, 'extension', 'background.js'), 'utf8');
const api = new Function(
  extract(src, 'function isLocalHttp(url) {') +
  extract(src, 'function normalizeServiceUrl(value) {') +
  extract(src, 'function deliverySupported(serviceUrl) {') +
  extract(src, 'function servicePermissionPattern(serviceUrl) {') +
  extract(src, 'function isValidTimeZoneName(value) {') +
  extract(src, 'function isValidLocaleTag(value) {') +
  extract(src, 'function analyticsZoneParam() {') +
  extract(src, 'function detectedLocaleSettings(explicit = null) {') +
  '; return { normalizeServiceUrl, isLocalHttp, deliverySupported, servicePermissionPattern, isValidTimeZoneName, isValidLocaleTag, analyticsZoneParam, detectedLocaleSettings };'
)();
const { normalizeServiceUrl, isLocalHttp, deliverySupported, servicePermissionPattern, isValidTimeZoneName, isValidLocaleTag, analyticsZoneParam, detectedLocaleSettings } = api;

function throws(fn) { try { fn(); return false; } catch (_) { return true; } }

// Bare origins pass, including local HTTP development URLs.
check('https origin kept', normalizeServiceUrl('https://mail-tracker.example.dev') === 'https://mail-tracker.example.dev');
check('https trailing slash kept as origin', normalizeServiceUrl('https://mail-tracker.example.dev/') === 'https://mail-tracker.example.dev');
check('localhost http kept', normalizeServiceUrl('http://localhost:8799') === 'http://localhost:8799');
check('127.0.0.1 http kept', normalizeServiceUrl('http://127.0.0.1:8799') === 'http://127.0.0.1:8799');
check('uppercase scheme and host normalized', normalizeServiceUrl('HTTPS://EXAMPLE.COM/') === 'https://example.com');

// Anything carrying credentials, query, fragment, path, or plain remote
// HTTP is rejected so a pasted URL cannot smuggle authority or state.
check('remote http rejected', throws(() => normalizeServiceUrl('http://example.com')));
check('credentials rejected', throws(() => normalizeServiceUrl('https://user:pass@example.com')));
check('query rejected', throws(() => normalizeServiceUrl('https://example.com/?token=1')));
check('fragment rejected', throws(() => normalizeServiceUrl('https://example.com/#frag')));
check('path rejected', throws(() => normalizeServiceUrl('https://example.com/api')));
check('garbage rejected', throws(() => normalizeServiceUrl('not a url')));
check('empty rejected', throws(() => normalizeServiceUrl('')));

// Delivery and permission helpers agree with the same local distinction.
check('delivery supported for https', deliverySupported('https://example.com') === true);
check('delivery unsupported for localhost', deliverySupported('http://localhost:8799') === false);
check('isLocalHttp localhost only', isLocalHttp(new URL('http://localhost:8799')) === true && isLocalHttp(new URL('http://example.com')) === false && isLocalHttp(new URL('https://localhost')) === false);
check('permission pattern for https origin', servicePermissionPattern('https://example.com') === 'https://example.com/*');

// Locale detection validates explicit values and falls back to Intl.
check('valid tz accepted', isValidTimeZoneName('America/New_York') === true);
check('invalid tz rejected', isValidTimeZoneName('Not/AZone') === false);
check('valid locale accepted', isValidLocaleTag('en-GB') === true);
check('invalid locale rejected', isValidLocaleTag('en US!!') === false);
check('overlong locale rejected', isValidLocaleTag('e'.repeat(36)) === false);
const explicit = detectedLocaleSettings({ locale: ' en-GB ', timezone: ' Europe/London ' });
check('explicit valid settings trimmed and kept', explicit.locale === 'en-GB' && explicit.timezone === 'Europe/London', JSON.stringify(explicit));
const fallback = detectedLocaleSettings({ locale: 'en US!!', timezone: 'Not/AZone' });
check('invalid explicit falls back to Intl', fallback.locale !== 'en US!!' && fallback.timezone !== 'Not/AZone' && isValidLocaleTag(fallback.locale) && isValidTimeZoneName(fallback.timezone), JSON.stringify(fallback));
const detected = detectedLocaleSettings(null);
check('null explicit detects valid values', isValidLocaleTag(detected.locale) && isValidTimeZoneName(detected.timezone), JSON.stringify(detected));
const zoneParam = analyticsZoneParam();
check('analytics zone param carries a valid zone', zoneParam.startsWith('&tz=') && isValidTimeZoneName(decodeURIComponent(zoneParam.slice(4))), zoneParam);

console.log('SERVICE URL GUARD RESULT pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
