const PIXEL = Uint8Array.from(atob('R0lGODlhAQABAIEAAAAAAAAAAAAAAAAAACH5BAEAAAAALAAAAAABAAEAAAgEAAEEBAA7'), c => c.charCodeAt(0));
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const REMINDERS = [['reminder24', 24], ['reminder48', 48], ['reminder72', 72]];
const MAX_ATTEMPTS = 48;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function pixel() {
  return new Response(PIXEL, { headers: {
    'content-type': 'image/gif',
    'content-length': String(PIXEL.byteLength),
    'cache-control': 'no-store, no-cache, must-revalidate, max-age=0',
    'pragma': 'no-cache',
    'expires': '0',
    'access-control-allow-origin': '*'
  } });
}

function tokenEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) difference |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return difference === 0;
}

function authorized(request, env) {
  const value = request.headers.get('authorization') || '';
  return value.startsWith('Bearer ') && tokenEquals(value.slice(7), env.API_TOKEN);
}

function isId(id) { return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id); }
function now() { return new Date().toISOString(); }
function readable(row) {
  return {
    id: row.id, subject: row.subject, recipients: JSON.parse(row.recipients),
    createdAt: row.created_at, sentAt: row.sent_at, firstOpenAt: row.first_open_at,
    lastOpenAt: row.last_open_at, openCount: row.open_count, rfcMessageId: row.rfc_message_id || null,
    clickCount: Number.isFinite(Number(row.click_count)) ? Number(row.click_count) : 0
  };
}

function isValidTimeZoneName(value) {
  if (typeof value !== 'string' || !value) return false;
  try { Intl.DateTimeFormat('en-US', { timeZone: value }); return true; } catch { return false; }
}
function isValidLocaleTag(value) {
  if (typeof value !== 'string' || !value || value.length > 35) return false;
  if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(value)) return false;
  try { Intl.DateTimeFormat(value); return true; } catch { return false; }
}
function formatLocalTime(iso, settings = {}) {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return String(iso);
  const locale = settings && isValidLocaleTag(settings.locale) ? settings.locale : 'en-US';
  const timeZone = settings && isValidTimeZoneName(settings.timezone) ? settings.timezone : 'UTC';
  const options = { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone };
  try {
    return new Intl.DateTimeFormat(locale, options).format(new Date(ms));
  } catch {
    try { return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(new Date(ms)); } catch { return new Date(ms).toISOString(); }
  }
}
function normalizeRfcMessageId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 998) return null;
  const inner = trimmed.startsWith('<') && trimmed.endsWith('>') ? trimmed.slice(1, -1) : trimmed;
  if (!inner || inner.length > 998 || /[\s<>]/.test(inner) || /[\u0000-\u001f\u007f]/.test(inner)) return null;
  return `<${inner}>`;
}
const STRING_SETTING_KEYS = {
  timezone: 'notify_timezone',
  locale: 'notify_locale'
};
const SETTING_KEYS = {
  globalTrackingEnabled: 'global_tracking_enabled',
  linkTrackingEnabled: 'link_tracking_enabled',
  reminder24Enabled: 'reminder_24_enabled',
  reminder48Enabled: 'reminder_48_enabled',
  reminder72Enabled: 'reminder_72_enabled',
  autoTrackEnabled: 'auto_track_enabled'
};
const REMINDER_SETTING = {
  reminder24: 'reminder24Enabled',
  reminder48: 'reminder48Enabled',
  reminder72: 'reminder72Enabled'
};

async function getSettings(env) {
  const settings = {
    globalTrackingEnabled: true,
    linkTrackingEnabled: true,
    reminder24Enabled: true,
    reminder48Enabled: true,
    reminder72Enabled: true,
    autoTrackEnabled: true,
    timezone: '',
    locale: ''
  };
  try {
    const result = await env.DB.prepare('SELECT key, value FROM settings').all();
    for (const row of result.results) {
      for (const [camel, snake] of Object.entries(STRING_SETTING_KEYS)) {
        if (row.key === snake) settings[camel] = typeof row.value === 'string' ? row.value : '';
      }
      for (const [camel, snake] of Object.entries(SETTING_KEYS)) {
        if (row.key === snake) settings[camel] = row.value !== 'false';
      }
    }
  } catch { /* Settings table is created by migration 0003; defaults apply before it runs. */ }
  return settings;
}

async function updateSettings(env, patch) {
  const stamp = now();
  const statements = [];
  for (const [camel, snake] of Object.entries(SETTING_KEYS)) {
    if (typeof patch?.[camel] !== 'boolean') continue;
    statements.push(env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
      .bind(snake, patch[camel] ? 'true' : 'false', stamp));
  }
  for (const [camel, snake] of Object.entries(STRING_SETTING_KEYS)) {
    if (typeof patch?.[camel] !== 'string') continue;
    const value = patch[camel].trim().slice(0, 64);
    if (camel === 'timezone' && value && !isValidTimeZoneName(value)) continue;
    if (camel === 'locale' && value && !isValidLocaleTag(value)) continue;
    statements.push(env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
      .bind(snake, value, stamp));
  }
  if (!statements.length) return null;
  await env.DB.batch(statements);
  return getSettings(env);
}

function isSafeHttpUrl(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
  } catch { return false; }
}

async function hashIp(request) {
  const ip = request.headers.get('cf-connecting-ip') || '';
  if (!ip) return null;
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`mail-view:${ip}`));
    return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  } catch { return null; }
}

// Bounded body read: the largest legitimate payload (50 links at the
// 2048 char cap plus 100 recipients) stays well under 256 KiB, so anything
// bigger is rejected instead of being buffered whole. Returns null when
// the limit is exceeded.
async function bodyText(request, maxBytes = 262144) {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* already closed */ }
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(merged);
}

async function bodyJson(request) {
  try {
    const text = await bodyText(request);
    if (!text) return null;
    return JSON.parse(text);
  } catch { return null; }
}

async function broadcast(env, event) {
  const id = env.LIVE.idFromName('account');
  await env.LIVE.get(id).fetch('https://live.internal/broadcast', {
    method: 'POST', body: JSON.stringify(event)
  });
}

async function recordOpen(env, id, userAgent = null) {
  // Guard before the batch: a pre-send or pre-schedule fetch must not count,
  // and it must not cancel the pending reminders either. The batch below is
  // time-gated for the count, but its cancellation statement is not, so an
  // early return here is what keeps future reminders alive. This mirrors
  // the guard in recordClick.
  try {
    const guardRow = await env.DB.prepare('SELECT sent_at FROM messages WHERE id = ?').bind(id).first();
    if (!guardRow?.sent_at || Date.parse(guardRow.sent_at) > Date.now()) return;
  } catch (error) { console.error('Open guard lookup failed', error); return; }
  const stamp = now();
  const results = await env.DB.batch([
    env.DB.prepare(`UPDATE messages SET
      first_open_at = COALESCE(first_open_at, ?), last_open_at = ?, open_count = open_count + 1
      WHERE id = ? AND sent_at IS NOT NULL AND sent_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now') RETURNING *`).bind(stamp, stamp, id),
    env.DB.prepare(`INSERT INTO open_events (id, message_id, opened_at, user_agent)
      SELECT ?, id, ?, ? FROM messages WHERE id = ? AND sent_at IS NOT NULL AND sent_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
      .bind(crypto.randomUUID(), stamp, userAgent, id),
    env.DB.prepare(`INSERT OR IGNORE INTO notification_jobs
      (id, message_id, kind, due_at, next_attempt_at)
      SELECT ?, id, 'open', first_open_at, first_open_at
      FROM messages WHERE id = ? AND first_open_at IS NOT NULL`).bind(`open:${id}`, id),
    env.DB.prepare(`UPDATE notification_jobs SET status = 'cancelled'
      WHERE message_id = ? AND kind LIKE 'reminder%' AND status = 'pending'`).bind(id)
  ]);
  const row = results[0].results[0];
  if (!row) return;
  const event = { type: 'open', id, subject: row.subject,
    first: row.open_count === 1, firstOpenAt: row.first_open_at,
    lastOpenAt: row.last_open_at, openCount: row.open_count };
  await Promise.allSettled([broadcast(env, event), deliverDue(env, `open:${id}`)]);
}

async function recordClick(env, link, request) {
  const stamp = now();
  // Guard inside the recorder too: clicks only count at or after the
  // recorded send/scheduled time, never for pending or future messages.
  try {
    const messageRow = await env.DB.prepare('SELECT sent_at FROM messages WHERE id = ?')
      .bind(link.message_id).first();
    if (!messageRow?.sent_at || Date.parse(messageRow.sent_at) > Date.now()) return null;
  } catch (error) { console.error('Click guard lookup failed', error); return null; }
  const clickId = crypto.randomUUID();
  const userAgent = (request.headers.get('user-agent') || '').slice(0, 512) || null;
  const ipHash = await hashIp(request);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO clicks (id, message_id, link_id, url, clicked_at, user_agent, ip_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(clickId, link.message_id, link.id, link.url, stamp, userAgent, ipHash),
    env.DB.prepare(`INSERT OR IGNORE INTO notification_jobs
      (id, message_id, kind, due_at, next_attempt_at)
      SELECT ?, id, 'click', ?, ?
      FROM messages WHERE id = ? AND sent_at IS NOT NULL AND sent_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
      .bind(`click:${link.message_id}`, stamp, stamp, link.message_id),
    env.DB.prepare(`UPDATE notification_jobs SET status = 'cancelled'
      WHERE message_id = ? AND kind LIKE 'reminder%' AND status = 'pending'`).bind(link.message_id)
  ]);
  const countRow = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM clicks WHERE message_id = ?').bind(link.message_id).first();
  const message = await env.DB.prepare('SELECT subject FROM messages WHERE id = ?')
    .bind(link.message_id).first();
  const event = {
    type: 'click', id: link.message_id, linkId: link.id, url: link.url,
    subject: message?.subject || '', clickedAt: stamp,
    clickCount: Number(countRow?.n || 0)
  };
  await Promise.allSettled([broadcast(env, event), deliverDue(env, `click:${link.message_id}`)]);
  return event;
}

function isSelfAddressed(env, recipientsJson) {
  if (!env.ALERT_TO || !recipientsJson) return false;
  try {
    const list = JSON.parse(recipientsJson);
    const owner = String(env.ALERT_TO).trim().toLowerCase();
    return Array.isArray(list) && list.length > 0 &&
      list.every(x => String(x).trim().toLowerCase() === owner);
  } catch { return false; }
}

function isSelfViewRequest(request) {
  // Conservative self-open suppression: a pixel fetched by the sender's own
  // Gmail web view carries a mail.google.com Referer. Recipient mail clients
  // do not send that Referer, so their opens are still counted. Image proxies
  // that strip Referer (for example Gmail's image proxy on the recipient side,
  // or Apple Mail Privacy Protection prefetch) cannot be told apart from a
  // real recipient open here; those opens can still register. See the final
  // report notes for the remaining proxy limitations.
  const referer = request.headers.get('referer') || '';
  if (!referer) return false;
  try {
    return new URL(referer).hostname === 'mail.google.com';
  } catch { return false; }
}

function bestTimeDateString(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function bestTimeHourLabel(hour) {
  const suffix = hour < 12 ? 'AM' : 'PM';
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}:00 ${suffix}`;
}

async function getBestTime(env, offsetMinutes, timeZone = null) {
  const offset = Number.isFinite(offsetMinutes) ? Math.max(-720, Math.min(840, Math.trunc(offsetMinutes))) : 0;
  let openedRows = [];
  try {
    const result = await env.DB.prepare(
      'SELECT opened_at FROM open_events ORDER BY opened_at DESC LIMIT 5000').all();
    openedRows = result.results || [];
  } catch { openedRows = []; }
  const byWeekdayCount = [0, 0, 0, 0, 0, 0, 0];
  const byHourCount = new Array(24).fill(0);
  const matrix = Array.from({ length: 7 }, () => new Array(24).fill(0));
  let sampleSize = 0;
  for (const row of openedRows) {
    const ms = Date.parse(row.opened_at || '');
    if (!Number.isFinite(ms)) continue;
    const local = analyticsLocalParts(ms, offset, timeZone);
    const weekday = local.weekday;
    const hour = local.hour;
    byWeekdayCount[weekday] += 1;
    byHourCount[hour] += 1;
    matrix[weekday][hour] += 1;
    sampleSize += 1;
  }
  const nowMs = Date.now();
  const nowLocalParts = analyticsLocalParts(nowMs, offset, timeZone);
  function localDateParts(add) {
    const d = new Date(Date.UTC(nowLocalParts.year, nowLocalParts.month - 1, nowLocalParts.day + add));
    return {
      year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
      weekday: d.getUTCDay(),
      dateStr: bestTimeDateString(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()),
    };
  }
  function slotUtcMs(day, hour) {
    if (timeZone) return zonedSlotUtcMs([day.year, day.month, day.day], hour, timeZone);
    return Date.UTC(day.year, day.month - 1, day.day, hour, 0, 0) - offset * 60_000;
  }
  function nextOccurrence(weekday, hour) {
    for (let add = 0; add < 15; add += 1) {
      const day = localDateParts(add);
      if (day.weekday !== weekday) continue;
      if (slotUtcMs(day, hour) <= nowMs + 30 * 60_000) continue;
      return day.dateStr;
    }
    return null;
  }
  function suggestionFor(weekday, hour, opens, source) {
    const date = nextOccurrence(weekday, hour);
    if (!date) return null;
    const dayDate = new Date(`${date}T12:00:00Z`);
    const weekdayLabel = dayDate.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    const dateLabel = dayDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    return {
      date, hour, minute: 0, weekday, opens, source,
      label: `${weekdayLabel}, ${dateLabel} at ${bestTimeHourLabel(hour)}`
    };
  }
  const combos = [];
  for (let weekday = 0; weekday < 7; weekday += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      if (matrix[weekday][hour] > 0) combos.push({ weekday, hour, opens: matrix[weekday][hour] });
    }
  }
  combos.sort((a, b) => b.opens - a.opens || a.hour - b.hour || a.weekday - b.weekday);
  const useHistory = sampleSize >= 20 && combos.length > 0 && combos[0].opens >= 2;
  let suggestions = [];
  if (useHistory) {
    const seen = new Set();
    for (const combo of combos) {
      const suggestion = suggestionFor(combo.weekday, combo.hour, combo.opens, 'history');
      if (!suggestion || seen.has(suggestion.date + 'T' + suggestion.hour)) continue;
      seen.add(suggestion.date + 'T' + suggestion.hour);
      suggestions.push(suggestion);
      if (suggestions.length >= 3) break;
    }
  }
  if (!suggestions.length) {
    // Fallback slots only: the next business mornings. These are not derived
    // from recorded opens and are never labelled as history.
    for (let add = 1; suggestions.length < 3 && add < 8; add += 1) {
      const day = localDateParts(add);
      const weekday = day.weekday;
      if (weekday === 0 || weekday === 6) continue;
      if (slotUtcMs(day, 9) <= nowMs + 30 * 60_000) continue;
      const suggestion = suggestionFor(weekday, 9, null, 'fallback');
      if (suggestion) suggestions.push(suggestion);
    }
  }
  return {
    source: useHistory && suggestions.length && suggestions[0].source === 'history' ? 'history' : 'fallback',
    sampleSize,
    utcOffsetMinutes: offset,
    timeZone: timeZone || null,
    suggestions,
    byWeekday: byWeekdayCount.map((count, weekday) => ({ weekday, count })),
    byHour: byHourCount.map((count, hour) => ({ hour, count }))
  };
}


function analyzeOpens(openedRows, offsetMinutes, timeZone = null) {
  const offset = Number.isFinite(offsetMinutes) ? Math.max(-720, Math.min(840, Math.trunc(offsetMinutes))) : 0;
  const byWeekdayCount = [0,0,0,0,0,0,0];
  const byHourCount = new Array(24).fill(0);
  const matrix = Array.from({length:7},()=>new Array(24).fill(0));
  let sampleSize=0;
  for (const row of openedRows) {
    const ms = Date.parse(row.opened_at||'');
    if(!Number.isFinite(ms)) continue;
    const local = analyticsLocalParts(ms, offset, timeZone);
    const wd=local.weekday, hr=local.hour;
    byWeekdayCount[wd]++; byHourCount[hr]++; matrix[wd][hr]++; sampleSize++;
  }
  const combos=[];
  for(let wd=0;wd<7;wd++) for(let hr=0;hr<24;hr++) if(matrix[wd][hr]>0) combos.push({weekday:wd,hour:hr,opens:matrix[wd][hr]});
  combos.sort((a,b)=>b.opens-a.opens||a.hour-b.hour||a.weekday-b.weekday);
  return {offset, byWeekdayCount, byHourCount, matrix, sampleSize, combos,
    useHistory: sampleSize>=20 && combos.length>0 && combos[0].opens>=2};
}
function localParts(ms, offset){
  const d=new Date(ms+offset*60000);
  return {year:d.getUTCFullYear(), month:d.getUTCMonth()+1, day:d.getUTCDate(), weekday:d.getUTCDay(), hour:d.getUTCHours(), minute:d.getUTCMinutes(), dateStr: bestTimeDateString(d.getUTCFullYear(), d.getUTCMonth()+1, d.getUTCDate())};
}
// Bucketing historical opens with one fixed offset puts events from the
// other daylight saving period an hour off. When an IANA zone is known,
// bucket each instant in that zone instead; the offset path remains the
// fallback for callers that only supply utcOffsetMinutes.
function zonedLocalParts(ms, timeZone){
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
  const values = {};
  for (const part of parts) values[part.type] = part.value;
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const year = Number(values.year), month = Number(values.month), day = Number(values.day);
  return { year, month, day, weekday: weekdayMap[values.weekday] ?? 0, hour: Number(values.hour) % 24, minute: Number(values.minute) || 0, dateStr: bestTimeDateString(year, month, day) };
}
function analyticsLocalParts(ms, offset, timeZone){
  return timeZone ? zonedLocalParts(ms, timeZone) : localParts(ms, offset);
}
function zonedSlotUtcMs(parts, hour, timeZone){
  const targetAsUtc = Date.UTC(parts[0], parts[1] - 1, parts[2], hour, 0, 0);
  let utcMs = targetAsUtc;
  const visited = new Set([utcMs]);
  for (let i = 0; i < 4; i += 1) {
    const local = zonedLocalParts(utcMs, timeZone);
    const offsetMs = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, 0, 0) - utcMs;
    const nextUtcMs = targetAsUtc - offsetMs;
    if (nextUtcMs === utcMs) break;
    // Spring-forward gap: the target local time does not exist, so the
    // guesses oscillate between the times just before and after the gap.
    // Settling on the earlier guess would suggest a slot an hour early
    // (and duplicate the previous hour), so take the first valid time
    // after the gap instead.
    if (visited.has(nextUtcMs)) return Math.max(nextUtcMs, utcMs);
    visited.add(nextUtcMs);
    utcMs = nextUtcMs;
  }
  return utcMs;
}
async function resolveAnalyticsTimeZone(env, tzParam){
  if (typeof tzParam === 'string' && isValidTimeZoneName(tzParam.trim())) return tzParam.trim();
  try {
    const settings = await getSettings(env);
    if (settings && isValidTimeZoneName(settings.timezone)) return settings.timezone;
  } catch { /* fall through to the legacy offset path */ }
  return null;
}
function mondayOf(dateStr){
  const d=new Date(dateStr+'T12:00:00Z');
  if(!Number.isFinite(d.getTime())) return null;
  // Reject impossible dates such as 2026-02-30, which Date parsing would
  // silently roll into the next month instead of reporting invalid.
  const [y, m, dd] = String(dateStr).split('-').map(Number);
  if (d.getUTCFullYear() !== y || d.getUTCMonth() + 1 !== m || d.getUTCDate() !== dd) return null;
  const shift=(d.getUTCDay()+6)%7;
  d.setUTCDate(d.getUTCDate()-shift);
  return bestTimeDateString(d.getUTCFullYear(), d.getUTCMonth()+1, d.getUTCDate());
}
async function getCalendar(env, offsetMinutes, dateStr, timeZone = null){
  const offset = Number.isFinite(offsetMinutes)?Math.max(-720,Math.min(840,Math.trunc(offsetMinutes))):0;
  const nowLocal = analyticsLocalParts(Date.now(), offset, timeZone);
  const wanted = (typeof dateStr==='string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) && mondayOf(dateStr)) ? mondayOf(dateStr) : mondayOf(nowLocal.dateStr);
  let openedRows=[], msgRows=[];
  try{ openedRows=(await env.DB.prepare('SELECT opened_at FROM open_events ORDER BY opened_at DESC LIMIT 5000').all()).results||[]; }catch{ openedRows=[]; }
  try{ msgRows=(await env.DB.prepare('SELECT sent_at FROM messages WHERE sent_at IS NOT NULL').all()).results||[]; }catch{ msgRows=[]; }
  const a=analyzeOpens(openedRows, offset, timeZone);
  const days=[];
  for(let i=0;i<7;i++){
    const base=new Date(wanted+'T12:00:00Z'); base.setUTCDate(base.getUTCDate()+i);
    const ds=bestTimeDateString(base.getUTCFullYear(),base.getUTCMonth()+1,base.getUTCDate());
    days.push({date:ds, weekday:base.getUTCDay(), sentCount:0, scheduledCount:0, openCount:0,
      sentByHour:new Array(24).fill(0), scheduledByHour:new Array(24).fill(0), opensByHour:new Array(24).fill(0)});
  }
  const byDate=new Map(days.map(d=>[d.date,d]));
  const nowMs=Date.now();
  for(const r of msgRows){
    const ms=Date.parse(r.sent_at||''); if(!Number.isFinite(ms)) continue;
    const p=analyticsLocalParts(ms, offset, timeZone); const day=byDate.get(p.dateStr); if(!day) continue;
    if(ms<=nowMs){ day.sentCount++; day.sentByHour[p.hour]++; } else { day.scheduledCount++; day.scheduledByHour[p.hour]++; }
  }
  for(const r of openedRows){
    const ms=Date.parse(r.opened_at||''); if(!Number.isFinite(ms)) continue;
    const p=analyticsLocalParts(ms, offset, timeZone); const day=byDate.get(p.dateStr); if(!day) continue;
    day.openCount++; day.opensByHour[p.hour]++;
  }
  // Suggestions: prefer history combos, else fallback weekday 9am slots.
  // For the current week, never suggest a slot that has already passed
  // (getBestTime enforces the same future-only rule via nextOccurrence).
  // Past and future weeks are unaffected: every slot in a future week is
  // future, and past weeks keep their historical suggestions as data.
  const suggestions=[];
  const isCurrentWeek = wanted === mondayOf(nowLocal.dateStr);
  const slotInPast = (dateStr, hour) => {
    if (!isCurrentWeek) return false;
    const parts = dateStr.split('-').map(Number);
    if (timeZone) return zonedSlotUtcMs(parts, hour, timeZone) <= Date.now();
    return Date.UTC(parts[0], parts[1] - 1, parts[2], hour, 0, 0) - offset * 60000 <= Date.now();
  };
  if(a.useHistory){
    for(const c of a.combos){
      for(const day of days){ if(day.weekday===c.weekday && !slotInPast(day.date, c.hour)){ suggestions.push({date:day.date,hour:c.hour,minute:0,weekday:c.weekday,opens:c.opens,source:'history',label:`${day.date} at ${bestTimeHourLabel(c.hour)}`}); break; } }
      if(suggestions.length>=3) break;
    }
  }
  if(!suggestions.length){
    for(const day of days){ if(day.weekday>=1&&day.weekday<=5 && !slotInPast(day.date, 9)) suggestions.push({date:day.date,hour:9,minute:0,weekday:day.weekday,opens:null,source:'fallback',label:`${day.date} at 9:00 AM`}); if(suggestions.length>=3) break; }
    if(isCurrentWeek){
      // Late in the week every remaining in-week slot may have passed.
      // Top up with next-week weekday 9am fallbacks so the list is never
      // empty and never points at the past. Labelled fallback, not history.
      for(let i=7;i<14 && suggestions.length<3;i++){
        const base=new Date(wanted+'T12:00:00Z'); base.setUTCDate(base.getUTCDate()+i);
        const wd=base.getUTCDay(); if(wd===0||wd===6) continue;
        const ds=bestTimeDateString(base.getUTCFullYear(),base.getUTCMonth()+1,base.getUTCDate());
        suggestions.push({date:ds,hour:9,minute:0,weekday:wd,opens:null,source:'fallback',label:`${ds} at 9:00 AM`});
      }
    }
  }
  // Mirror getBestTime: the source follows the suggestions actually
  // returned. Dense history whose slots in this week have all passed
  // falls back to weekday 9am slots, and those must not read as history.
  return {source:suggestions.length && suggestions[0].source==='history'?'history':'fallback', sampleSize:a.sampleSize, utcOffsetMinutes:offset, timeZone: timeZone || null,
    weekStart:wanted, days, bestCombos:a.combos.slice(0,10), suggestions,
    byWeekday:a.byWeekdayCount.map((count,weekday)=>({weekday,count})), byHour:a.byHourCount.map((count,hour)=>({hour,count}))};
}

export function resendFromAddress(env = {}) {
  return env.RESEND_FROM || 'Gmail Receipts <onboarding@resend.dev>';
}

function emailFor(job, settings = {}) {
  let recipients = '';
  try { recipients = JSON.parse(job.recipients).join(', '); } catch { recipients = String(job.recipients || ''); }
  const rawSubject = String(job.subject || '').trim();
  const displaySubject = rawSubject || '(No subject)';
  const shortId = job.message_id ? String(job.message_id).slice(0, 8) : '';
  const rfcId = normalizeRfcMessageId(job.rfc_message_id || job.rfcMessageId || '');
  const headers = rfcId ? { 'In-Reply-To': rfcId, References: rfcId } : undefined;
  function mailSubject(prefix) {
    if (rfcId) return /^re:/i.test(displaySubject) ? displaySubject : `Re: ${displaySubject}`;
    if (!rawSubject) {
      const bits = [`${prefix}: ${displaySubject}`];
      if (recipients) bits.push(`to ${recipients}`);
      if (shortId) bits.push(`[${shortId}]`);
      return bits.join(' ');
    }
    return `${prefix}: ${displaySubject}`;
  }
  function decorate(message) {
    return headers ? { ...message, headers } : message;
  }
  if (job.kind === 'open') {
    let openedAt = [];
    if (Array.isArray(job.opened_at_list)) openedAt = job.opened_at_list;
    else if (typeof job.opened_at_list === 'string' && job.opened_at_list.trim()) {
      try { openedAt = JSON.parse(job.opened_at_list); } catch { openedAt = [job.opened_at_list]; }
    }
    openedAt = openedAt.map(value => String(value || '').trim()).filter(Boolean);
    if (!openedAt.length && job.first_open_at) openedAt = [job.first_open_at];
    const lines = openedAt
      .map(value => formatLocalTime(value, settings))
      .filter(Boolean)
      .map(value => `- ${value}`);
    if (!lines.length) lines.push(`- ${formatLocalTime(job.first_open_at || job.due_at, settings)}`);
    return decorate({
      subject: mailSubject('Opened'),
      text: `Your email was read!

Subject: ${displaySubject}
To: ${recipients}
Opened:
${lines.join('\n')}
`
    });
  }
  if (job.kind === 'click') {
    const when = formatLocalTime(job.clicked_at || job.due_at, settings);
    const urlLine = job.click_url ? `
Link: ${job.click_url}` : '';
    return decorate({
      subject: mailSubject('Link clicked'),
      text: `A tracked link in your email was clicked.

Subject: ${displaySubject}
To: ${recipients}
Clicked: ${when}${urlLine}
`
    });
  }
  const hours = Number(String(job.kind).replace('reminder', ''));
  const when = formatLocalTime(job.message_sent_at, settings);
  return decorate({
    subject: mailSubject(`Still unopened after ${hours} hours`),
    text: `Your email has not been opened after ${hours} hours.\n\nSubject: ${displaySubject}\nTo: ${recipients}\nSent: ${when}\n`
  });
}

class DeliveryError extends Error {
  constructor(message, ambiguous) {
    super(message);
    this.ambiguous = ambiguous;
  }
}

async function sendResend(env, job, settings = {}) {
  const message = emailFor(job, settings);
  let response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'authorization': `Bearer ${env.RESEND_API_KEY}`,
        'content-type': 'application/json',
        'Idempotency-Key': job.id
      },
      body: JSON.stringify({ from: resendFromAddress(env),
        to: [env.ALERT_TO], ...message })
    });
  } catch (error) {
    throw new DeliveryError(`Resend request failed: ${String(error)}`, true);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.id) {
    throw new DeliveryError(`Resend HTTP ${response.status}: ${JSON.stringify(result).slice(0, 500)}`,
      response.status >= 500 || response.status === 408 || response.ok);
  }
  return result.id;
}

async function deliverDue(env, onlyId = null) {
  const stamp = now();
  let settings = {};
  try { settings = await getSettings(env); } catch { settings = {}; }
  const selection = onlyId
    ? await env.DB.prepare(`SELECT id, uncertain_since FROM notification_jobs WHERE id = ? AND
        (status = 'pending' OR (status = 'processing' AND locked_until < ?)) AND next_attempt_at <= ?`)
        .bind(onlyId, stamp, stamp).all()
    : await env.DB.prepare(`SELECT id, uncertain_since FROM notification_jobs WHERE
        (status = 'pending' OR (status = 'processing' AND locked_until < ?)) AND next_attempt_at <= ?
        ORDER BY next_attempt_at LIMIT 50`).bind(stamp, stamp).all();
  for (const candidate of selection.results) {
    const lease = new Date(Date.now() + 120_000).toISOString();
    const claim = await env.DB.prepare(`UPDATE notification_jobs
      SET status = 'processing', locked_until = ?, attempts = attempts + 1,
        uncertain_since = COALESCE(uncertain_since, ?)
      WHERE id = ? AND (status = 'pending' OR (status = 'processing' AND locked_until < ?))
      AND next_attempt_at <= ?`).bind(lease, stamp, candidate.id, stamp, stamp).run();
    if (!claim.meta.changes) continue;
    const job = await env.DB.prepare(`SELECT j.*, m.subject, m.recipients, m.rfc_message_id AS rfc_message_id,
      m.sent_at AS message_sent_at, m.first_open_at,
      (SELECT COUNT(*) FROM clicks c WHERE c.message_id = j.message_id) AS click_count
      FROM notification_jobs j
      JOIN messages m ON m.id = j.message_id WHERE j.id = ?`).bind(candidate.id).first();
    if (job && job.kind === 'open') {
      try {
        const opened = await env.DB.prepare('SELECT opened_at FROM open_events WHERE message_id = ? ORDER BY opened_at')
          .bind(job.message_id).all();
        job.opened_at_list = (opened.results || []).map(row => row.opened_at).filter(Boolean);
      } catch {
        job.opened_at_list = job.first_open_at ? [job.first_open_at] : [];
      }
    }
    if (job && job.kind === 'click' && !job.click_url) {
      try {
        const latestClick = await env.DB.prepare('SELECT url, clicked_at FROM clicks WHERE message_id = ? ORDER BY clicked_at DESC LIMIT 1')
          .bind(job.message_id).first();
        if (latestClick) { job.click_url = latestClick.url; job.clicked_at = latestClick.clicked_at; }
      } catch { /* The click time in due_at still formats correctly. */ }
    }
    if (!job) {
      // The job claimed fine but its message row is gone (or the join missed).
      // Fail it terminally instead of reclaiming and re-claiming it forever.
      await env.DB.prepare(`UPDATE notification_jobs SET status = 'failed', locked_until = NULL,
        last_error = 'Message missing for job' WHERE id = ? AND locked_until = ?`).bind(candidate.id, lease).run();
      continue;
    }
    if ((String(job.kind).startsWith('reminder') && (job.first_open_at || Number(job.click_count || 0) > 0)) || !job.message_sent_at) {
      await env.DB.prepare(`UPDATE notification_jobs SET status = 'cancelled', locked_until = NULL
        WHERE id = ? AND status = 'processing' AND locked_until = ?`).bind(job.id, lease).run();
      continue;
    }
    if (job.uncertain_since && Date.now() - Date.parse(job.uncertain_since) >= 23 * 60 * 60_000) {
      await env.DB.prepare(`UPDATE notification_jobs SET status = 'failed', locked_until = NULL,
        last_error = 'Provider outcome uncertain beyond idempotency window; inspect Resend before retrying'
        WHERE id = ? AND locked_until = ?`).bind(job.id, lease).run();
      continue;
    }
    if (String(job.kind).startsWith('reminder')) {
      // Global tracking off, or a reminder kind disabled after the send
      // marker, must not send:
      // the send-time gate created these jobs under older settings.
      // The strict === false check keeps the fail-open default when the
      // settings load produced no value for this kind.
      const reminderSetting = REMINDER_SETTING[job.kind];
      if ((reminderSetting && settings[reminderSetting] === false) || settings.globalTrackingEnabled === false) {
        await env.DB.prepare(`UPDATE notification_jobs SET status = 'cancelled', locked_until = NULL
          WHERE id = ? AND status = 'processing' AND locked_until = ?`).bind(job.id, lease).run();
        continue;
      }
    }
    if (String(job.kind).startsWith('reminder')) {
      // A click during processing cancels only pending jobs, so recheck
      // engagement right before sending. Clicks record no first_open_at.
      const engaged = await env.DB.prepare(`SELECT m.first_open_at,
        (SELECT COUNT(*) FROM clicks c WHERE c.message_id = j.message_id) AS click_count
        FROM notification_jobs j JOIN messages m ON m.id = j.message_id WHERE j.id = ?`).bind(job.id).first();
      if (engaged && (engaged.first_open_at || Number(engaged.click_count || 0) > 0)) {
        await env.DB.prepare(`UPDATE notification_jobs SET status = 'cancelled', locked_until = NULL
          WHERE id = ? AND status = 'processing' AND locked_until = ?`).bind(job.id, lease).run();
        continue;
      }
    }
    try {
      const providerId = await sendResend(env, job, settings);
      await env.DB.prepare(`UPDATE notification_jobs SET status = 'sent', sent_at = ?,
        provider_id = ?, locked_until = NULL, last_error = NULL, uncertain_since = NULL
        WHERE id = ? AND locked_until = ?`)
        .bind(now(), providerId, job.id, lease).run();
    } catch (error) {
      const failed = job.attempts >= MAX_ATTEMPTS;
      const waitMinutes = Math.min(60, 2 ** Math.min(job.attempts, 6));
      const retryAt = new Date(Date.now() + waitMinutes * 60_000).toISOString();
      const definitiveFirstFailure = error instanceof DeliveryError && !error.ambiguous && !candidate.uncertain_since;
      await env.DB.prepare(`UPDATE notification_jobs SET status = ?, next_attempt_at = ?,
        locked_until = NULL, last_error = ?, uncertain_since = CASE WHEN ? THEN NULL ELSE uncertain_since END
        WHERE id = ? AND locked_until = ?`)
        .bind(failed ? 'failed' : 'pending', retryAt, String(error).slice(0, 500),
          definitiveFirstFailure ? 1 : 0, job.id, lease).run();
    }
  }
}

export class LiveHub {
  constructor(state, env) { this.state = state; this.env = env; }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/broadcast' && request.method === 'POST') {
      const event = await request.text();
      for (const socket of this.state.getWebSockets()) {
        if (socket.deserializeAttachment()?.authenticated) {
          try { socket.send(event); } catch { try { socket.close(1011, 'Send failed'); } catch {} }
        }
      }
      return new Response('ok');
    }
    if (url.pathname !== '/live' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Not found', { status: 404 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server);
    server.serializeAttachment({ authenticated: false });
    setTimeout(() => {
      if (!server.deserializeAttachment()?.authenticated) {
        try { server.close(1008, 'Authentication timeout'); } catch {}
      }
    }, 10_000);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, data) {
    if (socket.deserializeAttachment()?.authenticated) return;
    let message;
    try { message = JSON.parse(data); } catch { socket.close(1008, 'Invalid authentication'); return; }
    if (message?.type !== 'auth' || !tokenEquals(message.token, this.env.API_TOKEN)) {
      socket.close(1008, 'Invalid authentication'); return;
    }
    socket.serializeAttachment({ authenticated: true });
    socket.send(JSON.stringify({ type: 'ready' }));
  }
  webSocketClose() {}
  webSocketError() {}
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'GET' && /^\/p\/[0-9a-f-]+\.gif$/i.test(url.pathname)) {
      const id = url.pathname.slice(3, -4);
      if (isId(id)) {
        // Check on request arrival, so a pixel fetched before the send marker cannot be counted later.
        try {
          const row = await env.DB.prepare('SELECT sent_at, recipients FROM messages WHERE id = ?').bind(id).first();
          const selfAddressed = isSelfAddressed(env, row?.recipients);
          if (row?.sent_at && Date.parse(row.sent_at) <= Date.now() && !isSelfViewRequest(request) && !selfAddressed) ctx.waitUntil(recordOpen(env, id, (request.headers.get('user-agent') || '').slice(0, 512) || null).catch(error => console.error('Open processing failed', error)));
        } catch (error) { console.error('Pixel lookup failed', error); }
      }
      return pixel();
    }
    const clickMatch = url.pathname.match(/^\/r\/([0-9a-f-]{36})$/i);
    if (request.method === 'GET' && clickMatch) {
      let link;
      try {
        link = await env.DB.prepare(`SELECT l.id, l.message_id, l.url, m.sent_at, m.subject, m.recipients
          FROM links l JOIN messages m ON m.id = l.message_id WHERE l.id = ?`)
          .bind(clickMatch[1]).first();
      } catch (error) {
        console.error('Click lookup failed', error);
        return json({ error: 'Service unavailable' }, 503);
      }
      if (!link) return json({ error: 'Not found' }, 404);
      // Self-addressed messages (every recipient is the account owner) do
      // not record clicks, mirroring the pixel route: the only person who
      // can click is the sender testing their own copy. The pixel route's
      // Gmail Referer guard is deliberately not mirrored here, because a
      // real recipient clicking in Gmail web also sends a mail.google.com
      // Referer and must still count. The redirect happens either way.
      if (link.sent_at && Date.parse(link.sent_at) <= Date.now() && !isSelfAddressed(env, link.recipients)) {
        ctx.waitUntil(recordClick(env, link, request).catch(error => console.error('Click processing failed', error)));
      }
      return new Response(null, { status: 302, headers: {
        location: link.url, 'cache-control': 'no-store, no-cache, must-revalidate, max-age=0'
      } });
    }
    if (!url.pathname.startsWith('/api/')) return json({ error: 'Not found' }, 404);
    if (url.pathname === '/api/live' && request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      return env.LIVE.get(env.LIVE.idFromName('account')).fetch(new Request('https://live.internal/live', request));
    }
    if (!authorized(request, env)) return json({ error: 'Unauthorized' }, 401);
    if (request.method === 'POST' && url.pathname === '/api/messages') {
      const body = await bodyJson(request);
      if (!body || typeof body.subject !== 'string' ||
          body.subject.length > 998 || !Array.isArray(body.recipients) ||
          body.recipients.length < 1 || body.recipients.length > 100 ||
          !body.recipients.every(x => typeof x === 'string' && x.trim() && x.length <= 320)) {
        return json({ error: 'Valid subject and recipients are required' }, 400);
      }
      if (body.links !== undefined &&
          (!Array.isArray(body.links) || body.links.length > 50 || !body.links.every(isSafeHttpUrl))) {
        return json({ error: 'Valid links are required' }, 400);
      }
      let clientRequestId = null;
      if (body.clientRequestId !== undefined && body.clientRequestId !== null) {
        if (typeof body.clientRequestId !== 'string' ||
            !/^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/.test(body.clientRequestId)) {
          return json({ error: 'Invalid clientRequestId' }, 400);
        }
        clientRequestId = body.clientRequestId;
      }
      const replayFor = async (row) => {
        const storedLinks = await env.DB.prepare('SELECT id, url FROM links WHERE message_id = ? ORDER BY rowid').bind(row.id).all();
        return json({
          id: row.id,
          pixelUrl: `${url.origin}/p/${row.id}.gif`,
          links: (storedLinks.results || []).map(link => ({ id: link.id, url: link.url, redirectUrl: `${url.origin}/r/${link.id}` }))
        }, 200);
      };
      if (clientRequestId) {
        const existing = await env.DB.prepare('SELECT id, subject, recipients FROM messages WHERE client_request_id = ?')
          .bind(clientRequestId).first();
        if (existing) {
          const sameRecipients = JSON.stringify(body.recipients.map(x => x.trim())) === existing.recipients;
          if (existing.subject !== body.subject.trim() || !sameRecipients) {
            return json({ error: 'clientRequestId was already used for a different message' }, 409);
          }
          return replayFor(existing);
        }
      }
      const settings = await getSettings(env);
      if (!settings.globalTrackingEnabled) {
        return json({ error: 'Tracking is turned off in settings' }, 403);
      }
      const id = crypto.randomUUID();
      const createdAt = now();
      const recipients = body.recipients.map(x => x.trim());
      const wantedLinks = settings.linkTrackingEnabled ? (body.links || []) : [];
      const linkRows = wantedLinks.map(linkUrl => ({ id: crypto.randomUUID(), url: linkUrl }));
      const statements = [
        env.DB.prepare(`INSERT INTO messages (id, subject, recipients, created_at, client_request_id)
          VALUES (?, ?, ?, ?, ?)`).bind(id, body.subject.trim(), JSON.stringify(recipients), createdAt, clientRequestId),
        ...linkRows.map(link => env.DB.prepare(`INSERT INTO links (id, message_id, url, created_at)
          VALUES (?, ?, ?, ?)`).bind(link.id, id, link.url, createdAt))
      ];
      try {
        await env.DB.batch(statements);
      } catch (error) {
        // Two concurrent creates with the same key can both pass the lookup.
        // The unique index lets one win. Replay the winner only when it holds
        // the same subject and recipients; a different message under the same
        // key is a 409, exactly like the pre-check above.
        if (!clientRequestId) throw error;
        const raced = await env.DB.prepare('SELECT id, subject, recipients FROM messages WHERE client_request_id = ?').bind(clientRequestId).first();
        if (!raced) throw error;
        const racedRecipients = JSON.stringify(body.recipients.map(x => x.trim()));
        if (raced.subject !== body.subject.trim() || racedRecipients !== raced.recipients) {
          return json({ error: 'clientRequestId was already used for a different message' }, 409);
        }
        return replayFor(raced);
      }
      return json({
        id,
        pixelUrl: `${url.origin}/p/${id}.gif`,
        links: linkRows.map(link => ({ id: link.id, url: link.url, redirectUrl: `${url.origin}/r/${link.id}` }))
      }, 201);
    }
    const sentMatch = url.pathname.match(/^\/api\/messages\/([0-9a-f-]+)\/sent$/i);
    if (request.method === 'POST' && sentMatch) {
      const id = sentMatch[1];
      if (!isId(id)) return json({ error: 'Not found' }, 404);
      const raw = await bodyText(request);
      if (raw === null) return json({ error: 'Request body too large' }, 400);
      let body = {};
      if (raw) {
        try { body = JSON.parse(raw); } catch { return json({ error: 'Invalid JSON' }, 400); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid body' }, 400);
      }
      if ((body.subject !== undefined && (typeof body.subject !== 'string' || body.subject.length > 998)) ||
          (body.recipients !== undefined && (!Array.isArray(body.recipients) ||
            body.recipients.length > 100 || !body.recipients.every(x => typeof x === 'string' && x.trim() && x.length <= 320)))) {
        return json({ error: 'Invalid subject or recipients' }, 400);
      }
      let scheduledAt = null;
      if (body.scheduledAt !== undefined && body.scheduledAt !== null) {
        if (typeof body.scheduledAt !== 'string') return json({ error: 'Invalid scheduledAt' }, 400);
        const parsed = Date.parse(body.scheduledAt);
        if (!Number.isFinite(parsed) || parsed > Date.now() + 366 * 24 * 60 * 60_000) {
          return json({ error: 'Invalid scheduledAt' }, 400);
        }
        scheduledAt = new Date(parsed).toISOString();
      }
      let rfcMessageId = null;
      if (body.rfcMessageId !== undefined && body.rfcMessageId !== null) {
        if (typeof body.rfcMessageId !== 'string') return json({ error: 'Invalid rfcMessageId' }, 400);
        rfcMessageId = normalizeRfcMessageId(body.rfcMessageId);
        if (!rfcMessageId) return json({ error: 'Invalid rfcMessageId' }, 400);
      }
      const stamp = scheduledAt || now();
      const subject = body.subject?.trim() || null;
      const recipients = body.recipients?.length ? body.recipients.map(x => x.trim()) : null;
      const reminderSettings = await getSettings(env);
      const enabledReminders = REMINDERS.filter(([kind]) => reminderSettings[REMINDER_SETTING[kind]]);
      await env.DB.batch([
        env.DB.prepare(`UPDATE messages SET sent_at = ?, subject = COALESCE(?, subject),
          recipients = COALESCE(?, recipients), rfc_message_id = COALESCE(?, rfc_message_id)
          WHERE id = ? AND sent_at IS NULL`)
          .bind(stamp, subject, recipients ? JSON.stringify(recipients) : null, rfcMessageId, id),
        // Retries never move sent_at, but may fill fields still empty locally:
        // a blank stored subject, missing recipients, or a missing RFC id.
        env.DB.prepare(`UPDATE messages SET
          subject = CASE WHEN coalesce(subject, '') = '' THEN coalesce(?, subject) ELSE subject END,
          recipients = CASE WHEN recipients IS NULL THEN coalesce(?, recipients) ELSE recipients END,
          rfc_message_id = COALESCE(rfc_message_id, ?)
          WHERE id = ?`)
          .bind(subject, recipients ? JSON.stringify(recipients) : null, rfcMessageId, id),
        ...enabledReminders.map(([kind, hours]) => env.DB.prepare(`INSERT OR IGNORE INTO notification_jobs
          (id, message_id, kind, due_at, next_attempt_at)
          SELECT ?, id, ?, strftime('%Y-%m-%dT%H:%M:%fZ', sent_at, ?),
            strftime('%Y-%m-%dT%H:%M:%fZ', sent_at, ?)
          FROM messages WHERE id = ? AND sent_at IS NOT NULL AND first_open_at IS NULL`)
          .bind(`${kind}:${id}`, kind, `+${hours} hours`, `+${hours} hours`, id))
      ]);
      let row = null;
      try { row = await env.DB.prepare('SELECT sent_at, rfc_message_id FROM messages WHERE id = ?').bind(id).first(); }
      catch { row = await env.DB.prepare('SELECT sent_at FROM messages WHERE id = ?').bind(id).first(); }
      return row ? json({ id, sentAt: row.sent_at, rfcMessageId: row.rfc_message_id || null }) : json({ error: 'Not found' }, 404);
    }
    if (request.method === 'GET' && url.pathname === '/api/messages') {
      // Number(null) is 0, so a missing parameter must become NaN first
      // or the default limit silently turns into 1.
      const rawLimitParam = url.searchParams.get('limit');
      const rawLimit = rawLimitParam === null ? NaN : Number(rawLimitParam);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(1000, Math.trunc(rawLimit))) : 1000;
      const rawOffsetParam = url.searchParams.get('offset');
      const rawOffset = rawOffsetParam === null ? NaN : Number(rawOffsetParam);
      const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.min(1000000, Math.trunc(rawOffset))) : 0;
      const result = await env.DB.prepare(`SELECT m.*, (SELECT COUNT(*) FROM clicks c
        WHERE c.message_id = m.id) AS click_count FROM messages m
        ORDER BY m.created_at DESC, m.id DESC LIMIT ? OFFSET ?`).bind(limit, offset).all();
      return json({ rows: result.results.map(readable), limit, offset, hasMore: result.results.length === limit });
    }
    const detailMatch = url.pathname.match(/^\/api\/messages\/([0-9a-f-]+)$/i);
    if (request.method === 'GET' && detailMatch) {
      const id = detailMatch[1];
      if (!isId(id)) return json({ error: 'Not found' }, 404);
      const row = await env.DB.prepare(`SELECT m.*, (SELECT COUNT(*) FROM clicks c
        WHERE c.message_id = m.id) AS click_count FROM messages m WHERE m.id = ?`).bind(id).first();
      if (!row) return json({ error: 'Not found' }, 404);
      const [clickRows, linkRows, openRows] = await Promise.all([
        env.DB.prepare('SELECT * FROM clicks WHERE message_id = ? ORDER BY clicked_at DESC').bind(id).all(),
        env.DB.prepare(`SELECT l.*, (SELECT COUNT(*) FROM clicks c WHERE c.link_id = l.id) AS click_count,
          (SELECT MAX(c2.clicked_at) FROM clicks c2 WHERE c2.link_id = l.id) AS last_clicked_at
          FROM links l WHERE l.message_id = ? ORDER BY l.rowid`).bind(id).all(),
        env.DB.prepare('SELECT opened_at FROM open_events WHERE message_id = ? ORDER BY opened_at').bind(id).all()
      ]);
      const base = readable(row);
      const clicks = clickRows.results.map(c => ({
        id: c.id, linkId: c.link_id, url: c.url, clickedAt: c.clicked_at
      }));
      const links = linkRows.results.map(l => ({
        id: l.id, url: l.url, clickCount: Number(l.click_count || 0), lastClickedAt: l.last_clicked_at
      }));
      const timeline = [];
      if (base.createdAt) timeline.push({ type: 'created', at: base.createdAt });
      if (base.sentAt) timeline.push({ type: 'sent', at: base.sentAt });
      if (openRows.results.length) {
        for (const open of openRows.results) timeline.push({ type: 'opened', at: open.opened_at });
      } else {
        if (base.firstOpenAt) timeline.push({ type: 'opened', at: base.firstOpenAt });
        if (base.lastOpenAt && base.lastOpenAt !== base.firstOpenAt) {
          timeline.push({ type: 'opened', at: base.lastOpenAt });
        }
      }
      for (const click of clicks) {
        timeline.push({ type: 'clicked', at: click.clickedAt, url: click.url, linkId: click.linkId, clickId: click.id });
      }
      timeline.sort((a, b) => String(a.at).localeCompare(String(b.at)));
      return json({ ...base, clicks, links, timeline });
    }
    const linksMatch = url.pathname.match(/^\/api\/messages\/([0-9a-f-]+)\/links$/i);
    if (request.method === 'GET' && linksMatch) {
      const id = linksMatch[1];
      if (!isId(id)) return json({ error: 'Not found' }, 404);
      const exists = await env.DB.prepare('SELECT id FROM messages WHERE id = ?').bind(id).first();
      if (!exists) return json({ error: 'Not found' }, 404);
      const linkRows = await env.DB.prepare(`SELECT l.*, (SELECT COUNT(*) FROM clicks c WHERE c.link_id = l.id) AS click_count,
        (SELECT MAX(c2.clicked_at) FROM clicks c2 WHERE c2.link_id = l.id) AS last_clicked_at
        FROM links l WHERE l.message_id = ? ORDER BY l.rowid`).bind(id).all();
      return json({ links: linkRows.results.map(l => ({
        id: l.id, url: l.url, clickCount: Number(l.click_count || 0), lastClickedAt: l.last_clicked_at
      })) });
    }
    if (request.method === 'GET' && url.pathname === '/api/analytics/best-time-calendar') {
      const rawOffset = Number(url.searchParams.get('utcOffsetMinutes'));
      const timeZone = await resolveAnalyticsTimeZone(env, url.searchParams.get('tz') || '');
      return json(await getCalendar(env, Number.isFinite(rawOffset) ? rawOffset : 0, url.searchParams.get('date') || '', timeZone));
    }
    if (request.method === 'GET' && url.pathname === '/api/analytics/best-time') {
      const rawOffset = Number(url.searchParams.get('utcOffsetMinutes'));
      const timeZone = await resolveAnalyticsTimeZone(env, url.searchParams.get('tz') || '');
      return json(await getBestTime(env, Number.isFinite(rawOffset) ? rawOffset : 0, timeZone));
    }
    if (url.pathname === '/api/settings' && request.method === 'GET') {
      return json({ settings: await getSettings(env) });
    }
    if (url.pathname === '/api/settings' && request.method === 'PUT') {
      const body = await bodyJson(request);
      const patch = body && typeof body === 'object' && !Array.isArray(body) ? body : null;
      if (!patch) return json({ error: 'Invalid settings' }, 400);
      if (patch.timezone !== undefined && (typeof patch.timezone !== 'string' || patch.timezone.length > 64 || (patch.timezone && !isValidTimeZoneName(patch.timezone.trim())))) {
        return json({ error: 'Invalid timezone' }, 400);
      }
      if (patch.locale !== undefined && (typeof patch.locale !== 'string' || patch.locale.length > 35 || (patch.locale && !isValidLocaleTag(patch.locale.trim())))) {
        return json({ error: 'Invalid locale' }, 400);
      }
      const updated = await updateSettings(env, patch);
      if (!updated) return json({ error: 'No valid settings supplied' }, 400);
      return json({ settings: updated });
    }
    return json({ error: 'Not found' }, 404);
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(deliverDue(env));
  }
};

export { recordOpen, recordClick, deliverDue, tokenEquals, emailFor, getSettings, isSelfViewRequest, getBestTime, getCalendar, formatLocalTime, normalizeRfcMessageId, isValidTimeZoneName, isValidLocaleTag };
