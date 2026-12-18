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
  const trimmed = value.trim()
    .replace(/^&lt;/i, '<')
    .replace(/&gt;$/i, '>')
    .replace(/^<lt;/i, '<')
    .replace(/&gt;>$/i, '>');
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

function parseClientPlatform(userAgent) {
  const ua = String(userAgent || '').trim();
  if (!ua) return null;
  if (/GoogleImageProxy/i.test(ua)) return 'Gmail';
  if (/YahooMailProxy/i.test(ua)) return 'Yahoo Mail';
  if (/Outlook|Microsoft Office|MSOffice|\bOWA\b/i.test(ua)) return 'Outlook';
  if (/Thunderbird/i.test(ua)) return 'Thunderbird';
  if (/Superhuman/i.test(ua)) return 'Superhuman';
  if (/Spark/i.test(ua)) return 'Spark';
  if (/AppleMail|AppleCoreMedia|\bMail\/\d/i.test(ua)) return 'Apple Mail';
  if (/Edg(?:A|iOS)?\//i.test(ua)) return 'Edge';
  if (/CriOS\/|Chrome\//i.test(ua)) return 'Chrome';
  if (/FxiOS\/|Firefox\//i.test(ua)) return 'Firefox';
  if (/Safari\//i.test(ua)) return 'Safari';
  if (/iPhone|iPad|CFNetwork|Macintosh/i.test(ua)) return 'Apple Mail';
  if (/Android/i.test(ua)) return 'Android';
  return null;
}

function isImageProxyUserAgent(userAgent) {
  return /GoogleImageProxy|YahooMailProxy/i.test(String(userAgent || ''));
}

function parseClientDevice(userAgent) {
  const ua = String(userAgent || '').trim();
  if (!ua || isImageProxyUserAgent(ua)) return null;
  if (/\biPhone\b/i.test(ua)) return 'iPhone';
  if (/\biPad\b/i.test(ua)) return 'iPad';
  if (/\bAndroid\b/i.test(ua)) return 'Android';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows PC';
  if (/\bLinux\b|\bCrOS\b/i.test(ua)) return 'Linux';
  return null;
}

function extractRequestLocation(request, userAgent = '', skipProxyCheck = false) {
  if (!skipProxyCheck && isImageProxyUserAgent(userAgent)) return null;
  const cf = request?.cf;
  if (!cf || typeof cf !== 'object') return null;
  const city = typeof cf.city === 'string' ? cf.city.trim() : '';
  const region = typeof cf.region === 'string' ? cf.region.trim() : '';
  const country = typeof cf.country === 'string' ? cf.country.trim() : '';
  if (city && region && city.toLowerCase() !== region.toLowerCase()) return `${city}, ${region}`.slice(0, 100);
  if (region) return region.slice(0, 80);
  if (city) return city.slice(0, 80);
  if (country) return country.slice(0, 80);
  return null;
}

const PROXY_ASN_RE = /\b(google|cloudflare|fastly|akamai|amazon|aws|yahoo|oath|verizon media)\b/i;
function extractRequestNetwork(request, userAgent = '', skipProxyCheck = false) {
  if (!skipProxyCheck && isImageProxyUserAgent(userAgent)) return null;
  const org = typeof request?.cf?.asOrganization === 'string' ? request.cf.asOrganization.trim() : '';
  if (!org) return null;
  if (!skipProxyCheck && PROXY_ASN_RE.test(org)) return null;
  return org.slice(0, 80);
}

function formatOrdinal(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num < 1) return String(n);
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  switch (num % 10) {
    case 1: return `${num}st`;
    case 2: return `${num}nd`;
    case 3: return `${num}rd`;
    default: return `${num}th`;
  }
}

function formatElapsed(fromIso, toIso) {
  if (!fromIso || !toIso) return null;
  const start = Date.parse(fromIso);
  const end = Date.parse(toIso);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const diffSec = Math.max(0, Math.round((end - start) / 1000));
  if (diffSec < 60) return 'just after sending';
  const totalMin = Math.floor(diffSec / 60);
  if (totalMin < 60) return `${totalMin} ${totalMin === 1 ? 'minute' : 'minutes'} after sending`;
  const totalHours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  if (totalHours < 24) {
    const hPart = `${totalHours} ${totalHours === 1 ? 'hour' : 'hours'}`;
    if (!remMin) return `${hPart} after sending`;
    return `${hPart} ${remMin} ${remMin === 1 ? 'minute' : 'minutes'} after sending`;
  }
  const days = Math.floor(totalHours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} after sending`;
}

function formatClientDetailLine(platform, device, network) {
  const clientPart = platform && device
    ? `${platform} on ${device}`
    : (platform || device || '');
  return [clientPart, network].filter(Boolean).join(', ');
}

function formatEventBlock(ev, sentAt, settings) {
  const formattedTime = formatLocalTime(ev.at, settings);
  if (!formattedTime) return '';
  const elapsed = formatElapsed(sentAt, ev.at);
  const clientLine = formatClientDetailLine(ev.platform, ev.device, ev.network);
  const subLines = [];
  if (elapsed) {
    subLines.push(`  - ${formattedTime}`);
    if (ev.location) subLines.push(`  - ${ev.location}`);
    if (clientLine) subLines.push(`  - ${clientLine}`);
    return [`- ${elapsed}`, ...subLines].join('\n');
  }
  if (ev.location) subLines.push(`  - ${ev.location}`);
  if (clientLine) subLines.push(`  - ${clientLine}`);
  return [`- ${formattedTime}`, ...subLines].join('\n');
}

function formatPersonHeadline(subject, action, location, platform, device) {
  const where = location ? ` in ${location}` : '';
  const client = platform ? ` in ${platform}` : '';
  const onDevice = device ? ` on their ${device}` : '';
  return `${subject}${where} ${action}${client}${onDevice}!`;
}

function viewerSignature(location, platform, device) {
  const parts = [
    String(location || '').trim().toLowerCase(),
    String(platform || '').trim().toLowerCase(),
    String(device || '').trim().toLowerCase()
  ];
  return parts.some(Boolean) ? parts.join('|') : null;
}

async function recordOpen(env, id, userAgent = null, location = null, device = null, network = null) {
  // Guard before the batch: a pre-send or pre-schedule fetch must not count,
  // and it must not cancel the pending reminders either. The batch below is
  // time-gated for the count, but its cancellation statement is not, so an
  // early return here is what keeps future reminders alive. This mirrors
  // the guard in recordClick.
  let previousLastOpenAt = null;
  let previousSignatures = new Set();
  try {
    const guardRow = await env.DB.prepare('SELECT sent_at, last_open_at, open_count FROM messages WHERE id = ?').bind(id).first();
    if (!guardRow?.sent_at || Date.parse(guardRow.sent_at) > Date.now()) return;
    previousLastOpenAt = guardRow.last_open_at || null;
    if (Number(guardRow.open_count || 0) >= 1) {
      try {
        const prev = await env.DB.prepare('SELECT user_agent, location, device FROM open_events WHERE message_id = ?').bind(id).all();
        for (const p of prev.results || []) {
          const sig = viewerSignature(p.location, parseClientPlatform(p.user_agent), p.device || parseClientDevice(p.user_agent));
          if (sig) previousSignatures.add(sig);
        }
      } catch { /* Best-effort prior viewer lookup. */ }
    }
  } catch (error) { console.error('Open guard lookup failed', error); return; }
  const stamp = now();
  const resolvedDevice = device || parseClientDevice(userAgent);
  const results = await env.DB.batch([
    env.DB.prepare(`UPDATE messages SET
      first_open_at = COALESCE(first_open_at, ?), last_open_at = ?, open_count = open_count + 1
      WHERE id = ? AND sent_at IS NOT NULL AND sent_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now') RETURNING *`).bind(stamp, stamp, id),
    env.DB.prepare(`INSERT INTO open_events (id, message_id, opened_at, user_agent, location, device, network)
      SELECT ?, id, ?, ?, ?, ?, ? FROM messages WHERE id = ? AND sent_at IS NOT NULL AND sent_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
      .bind(crypto.randomUUID(), stamp, userAgent, location, resolvedDevice, network, id),
    env.DB.prepare(`INSERT OR IGNORE INTO notification_jobs
      (id, message_id, kind, due_at, next_attempt_at)
      SELECT ?, id, 'open', first_open_at, first_open_at
      FROM messages WHERE id = ? AND first_open_at IS NOT NULL`).bind(`open:${id}`, id),
    env.DB.prepare(`UPDATE notification_jobs SET status = 'cancelled'
      WHERE message_id = ? AND kind LIKE 'reminder%' AND status = 'pending'`).bind(id)
  ]);
  const row = results[0].results[0];
  if (!row) return;
  const jobsToDeliver = [`open:${id}`];
  if (row.open_count > 1) {
    const currentSig = viewerSignature(location, parseClientPlatform(userAgent), resolvedDevice);
    const isNewViewer = Boolean(currentSig && previousSignatures.size > 0 && !previousSignatures.has(currentSig));
    const gapSincePrevMs = previousLastOpenAt ? (Date.parse(stamp) - Date.parse(previousLastOpenAt)) : 0;
    const isLongGapReopen = Number.isFinite(gapSincePrevMs) && gapSincePrevMs >= 24 * 60 * 60_000;
    try {
      if (isNewViewer) {
        const sigDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(currentSig));
        const sigHex = Array.from(new Uint8Array(sigDigest), b => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
        const newViewerJobId = `open_new_viewer:${id}:${sigHex}`;
        const existingCount = await env.DB.prepare(`SELECT COUNT(*) AS n FROM notification_jobs WHERE message_id = ? AND kind = 'open_new_viewer'`).bind(id).first();
        if (Number(existingCount?.n || 0) < 5) {
          await env.DB.prepare(`INSERT OR IGNORE INTO notification_jobs
            (id, message_id, kind, due_at, next_attempt_at) VALUES (?, ?, 'open_new_viewer', ?, ?)`)
            .bind(newViewerJobId, id, stamp, stamp).run();
          jobsToDeliver.push(newViewerJobId);
        }
      } else if (row.open_count === 3 || isLongGapReopen) {
        const reopenJobId = row.open_count === 3 ? `reopen:${id}:3` : `reopen:${id}:gap:${stamp.slice(0, 10)}`;
        await env.DB.prepare(`INSERT OR IGNORE INTO notification_jobs
          (id, message_id, kind, due_at, next_attempt_at) VALUES (?, ?, 'reopen', ?, ?)`)
          .bind(reopenJobId, id, stamp, stamp).run();
        jobsToDeliver.push(reopenJobId);
      }
    } catch (error) { console.error('Secondary open alert scheduling failed', error); }
  }
  const event = { type: 'open', id, subject: row.subject,
    first: row.open_count === 1, firstOpenAt: row.first_open_at,
    lastOpenAt: row.last_open_at, openCount: row.open_count };
  await Promise.allSettled([broadcast(env, event), ...jobsToDeliver.map(jobId => deliverDue(env, jobId))]);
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
  const location = extractRequestLocation(request, userAgent, true);
  const device = parseClientDevice(userAgent);
  const network = extractRequestNetwork(request, userAgent, true);
  const ipHash = await hashIp(request);
  const clickJobId = `click:${link.message_id}:${link.id}`;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO clicks (id, message_id, link_id, url, clicked_at, user_agent, ip_hash, location, device, network)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(clickId, link.message_id, link.id, link.url, stamp, userAgent, ipHash, location, device, network),
    env.DB.prepare(`INSERT OR IGNORE INTO notification_jobs
      (id, message_id, kind, due_at, next_attempt_at)
      SELECT ?, id, 'click', ?, ?
      FROM messages WHERE id = ? AND sent_at IS NOT NULL AND sent_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
      .bind(clickJobId, stamp, stamp, link.message_id),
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
  await Promise.allSettled([broadcast(env, event), deliverDue(env, clickJobId)]);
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

export function resendFromAddress(env = {}) {
  return env.RESEND_FROM || 'Gmail Receipts <onboarding@resend.dev>';
}

function emailFor(job, settings = {}) {
  let recipientList = [];
  let recipients = '';
  try {
    const parsed = JSON.parse(job.recipients);
    if (Array.isArray(parsed)) {
      recipientList = parsed.map(x => String(x || '').trim()).filter(Boolean);
      recipients = recipientList.join(', ');
    } else {
      recipients = String(job.recipients || '');
    }
  } catch { recipients = String(job.recipients || ''); }
  const isMultiRecipient = recipientList.length > 1;
  const rawSubject = String(job.subject || '').trim();
  const displaySubject = rawSubject || '(No subject)';
  const shortId = job.message_id ? String(job.message_id).slice(0, 8) : '';
  const rfcId = normalizeRfcMessageId(job.rfc_message_id || job.rfcMessageId || '');
  const headers = rfcId ? { 'In-Reply-To': rfcId, References: rfcId } : undefined;
  function mailSubject(prefix) {
    if (rfcId) {
      if (!rawSubject) return 'Re:';
      return /^re:/i.test(displaySubject) ? displaySubject : `Re: ${displaySubject}`;
    }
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
  if (job.kind === 'open' || job.kind === 'open_new_viewer' || job.kind === 'reopen') {
    const rawEvents = Array.isArray(job.open_events) && job.open_events.length
      ? job.open_events.map(ev => ({
          at: String(ev?.opened_at || ev?.at || '').trim(),
          location: typeof ev?.location === 'string' && ev.location.trim() ? ev.location.trim() : null,
          platform: typeof ev?.platform === 'string' && ev.platform.trim() ? ev.platform.trim() : parseClientPlatform(ev?.user_agent || ''),
          device: typeof ev?.device === 'string' && ev.device.trim() ? ev.device.trim() : parseClientDevice(ev?.user_agent || ''),
          network: typeof ev?.network === 'string' && ev.network.trim() ? ev.network.trim() : null
        })).filter(ev => ev.at)
      : (() => {
          let openedAt = [];
          if (Array.isArray(job.opened_at_list)) openedAt = job.opened_at_list;
          else if (typeof job.opened_at_list === 'string' && job.opened_at_list.trim()) {
            try { openedAt = JSON.parse(job.opened_at_list); } catch { openedAt = [job.opened_at_list]; }
          }
          openedAt = openedAt.map(value => String(value || '').trim()).filter(Boolean);
          if (!openedAt.length && job.first_open_at) openedAt = [job.first_open_at];
          return openedAt.map(at => ({ at, location: null, platform: null, device: null, network: null }));
        })();
    const blocks = rawEvents
      .map(ev => formatEventBlock(ev, job.message_sent_at, settings))
      .filter(Boolean);
    if (!blocks.length) blocks.push(formatEventBlock({ at: job.first_open_at || job.due_at }, job.message_sent_at, settings) || `- ${formatLocalTime(job.first_open_at || job.due_at, settings)}`);
    const latest = rawEvents[rawEvents.length - 1] || {};
    const primary = rawEvents.find(ev => ev.location || ev.platform || ev.device) || rawEvents[0] || {};
    let headline;
    let prefix = 'Opened';
    if (job.kind === 'open_new_viewer') {
      prefix = 'Opened again';
      headline = formatPersonHeadline('Another person', 'may have opened your email', latest.location || null, latest.platform || null, latest.device || null);
    } else if (job.kind === 'reopen') {
      prefix = 'Re-opened';
      const count = Number(job.open_count || rawEvents.length || 0);
      headline = count >= 2
        ? `Your email was re-opened (${formatOrdinal(count)} time)!`
        : 'Your email was re-opened!';
    } else if (isMultiRecipient) {
      headline = formatPersonHeadline('Someone', 'opened your email', primary.location || null, primary.platform || null, primary.device || null);
    } else {
      headline = 'Your email was read!';
    }
    return decorate({
      subject: mailSubject(prefix),
      text: `${headline}

Subject: ${displaySubject}
To: ${recipients}
Opened:
${blocks.join('\n')}
`
    });
  }
  if (job.kind === 'click') {
    const urlLine = job.click_url ? `
Link: ${job.click_url}` : '';
    const clickLocation = typeof job.click_location === 'string' && job.click_location.trim() ? job.click_location.trim() : null;
    const clickPlatform = typeof job.click_platform === 'string' && job.click_platform.trim()
      ? job.click_platform.trim()
      : parseClientPlatform(job.click_user_agent || '');
    const clickDevice = typeof job.click_device === 'string' && job.click_device.trim()
      ? job.click_device.trim()
      : parseClientDevice(job.click_user_agent || '');
    const clickNetwork = typeof job.click_network === 'string' && job.click_network.trim() ? job.click_network.trim() : null;
    const headline = isMultiRecipient
      ? formatPersonHeadline('Someone', 'clicked a link in your email', clickLocation, clickPlatform, clickDevice)
      : 'A tracked link in your email was clicked!';
    const clickBlock = formatEventBlock({
      at: job.clicked_at || job.due_at,
      location: clickLocation,
      platform: clickPlatform,
      device: clickDevice,
      network: clickNetwork
    }, job.message_sent_at, settings);
    return decorate({
      subject: mailSubject('Link clicked'),
      text: `${headline}

Subject: ${displaySubject}
To: ${recipients}${urlLine}
Clicked:
${clickBlock}
`
    });
  }
  const hours = Number(String(job.kind).replace('reminder', ''));
  const when = formatLocalTime(job.message_sent_at, settings);
  return decorate({
    subject: mailSubject(`Still unopened after ${hours} hours`),
    text: `Your email has still not been opened.\n\nSubject: ${displaySubject}\nTo: ${recipients}\nSent:\n- ${hours} hours ago\n  - ${when}\n`
  });
}

class DeliveryError extends Error {
  constructor(message, ambiguous) {
    super(message);
    this.ambiguous = ambiguous;
  }
}

async function resendIdempotencyKey(job, message) {
  const payload = JSON.stringify({
    id: job.id,
    kind: job.kind,
    subject: message.subject || '',
    text: message.text || '',
    headers: message.headers || null
  });
  const bytes = new TextEncoder().encode(payload);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  return `${job.id}:${hex.slice(0, 24)}`;
}

async function sendResend(env, job, settings = {}) {
  const message = emailFor(job, settings);
  const idempotencyKey = await resendIdempotencyKey(job, message);
  let response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'authorization': `Bearer ${env.RESEND_API_KEY}`,
        'content-type': 'application/json',
        'Idempotency-Key': idempotencyKey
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
      m.sent_at AS message_sent_at, m.first_open_at, m.open_count,
      (SELECT COUNT(*) FROM clicks c WHERE c.message_id = j.message_id) AS click_count
      FROM notification_jobs j
      JOIN messages m ON m.id = j.message_id WHERE j.id = ?`).bind(candidate.id).first();
    if (job && (job.kind === 'open' || job.kind === 'open_new_viewer' || job.kind === 'reopen')) {
      try {
        const opened = await env.DB.prepare('SELECT opened_at, user_agent, location, device, network FROM open_events WHERE message_id = ? ORDER BY opened_at')
          .bind(job.message_id).all();
        job.open_events = (opened.results || []).filter(row => row && row.opened_at);
        job.opened_at_list = job.open_events.map(row => row.opened_at);
      } catch {
        job.open_events = [];
        job.opened_at_list = job.first_open_at ? [job.first_open_at] : [];
      }
    }
    if (job && job.kind === 'click' && !job.click_url) {
      try {
        const idParts = String(job.id || '').split(':');
        const jobLinkId = idParts.length >= 3 ? idParts.slice(2).join(':') : null;
        const matchedClick = jobLinkId
          ? await env.DB.prepare('SELECT url, clicked_at, user_agent, location, device, network FROM clicks WHERE message_id = ? AND link_id = ? ORDER BY clicked_at ASC LIMIT 1')
              .bind(job.message_id, jobLinkId).first()
          : await env.DB.prepare('SELECT url, clicked_at, user_agent, location, device, network FROM clicks WHERE message_id = ? ORDER BY clicked_at DESC LIMIT 1')
              .bind(job.message_id).first();
        if (matchedClick) {
          job.click_url = matchedClick.url;
          job.clicked_at = matchedClick.clicked_at;
          job.click_user_agent = matchedClick.user_agent || null;
          job.click_location = matchedClick.location || null;
          job.click_device = matchedClick.device || null;
          job.click_network = matchedClick.network || null;
        }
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
    if ((job.kind === 'open' || job.kind === 'click') && !normalizeRfcMessageId(job.rfc_message_id || '') &&
        job.message_sent_at && Date.now() - Date.parse(job.message_sent_at) < 4_000) {
      await new Promise(resolve => setTimeout(resolve, 1_200));
      try {
        const fresh = await env.DB.prepare('SELECT rfc_message_id FROM messages WHERE id = ?').bind(job.message_id).first();
        if (fresh?.rfc_message_id) job.rfc_message_id = fresh.rfc_message_id;
      } catch { /* Proceed immediately with unthreaded alert rather than delaying delivery. */ }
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
          const userAgent = (request.headers.get('user-agent') || '').slice(0, 512) || null;
          const location = extractRequestLocation(request, userAgent, false);
          const device = parseClientDevice(userAgent);
          const network = extractRequestNetwork(request, userAgent, false);
          if (row?.sent_at && Date.parse(row.sent_at) <= Date.now() && !isSelfViewRequest(request) && !selfAddressed) ctx.waitUntil(recordOpen(env, id, userAgent, location, device, network).catch(error => console.error('Open processing failed', error)));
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
        env.DB.prepare('SELECT opened_at, user_agent, location, device, network FROM open_events WHERE message_id = ? ORDER BY opened_at').bind(id).all()
      ]);
      const base = readable(row);
      const clicks = clickRows.results.map(c => {
        const platform = parseClientPlatform(c.user_agent);
        const device = c.device || parseClientDevice(c.user_agent);
        return {
          id: c.id, linkId: c.link_id, url: c.url, clickedAt: c.clicked_at,
          ...(c.location ? { location: c.location } : {}),
          ...(platform ? { platform } : {}),
          ...(device ? { device } : {}),
          ...(c.network ? { network: c.network } : {})
        };
      });
      const links = linkRows.results.map(l => ({
        id: l.id, url: l.url, clickCount: Number(l.click_count || 0), lastClickedAt: l.last_clicked_at
      }));
      const timeline = [];
      if (base.createdAt) timeline.push({ type: 'created', at: base.createdAt });
      if (base.sentAt) timeline.push({ type: 'sent', at: base.sentAt });
      if (openRows.results.length) {
        for (const open of openRows.results) {
          const platform = parseClientPlatform(open.user_agent);
          const device = open.device || parseClientDevice(open.user_agent);
          timeline.push({
            type: 'opened',
            at: open.opened_at,
            ...(open.location ? { location: open.location } : {}),
            ...(platform ? { platform } : {}),
            ...(device ? { device } : {}),
            ...(open.network ? { network: open.network } : {})
          });
        }
      } else {
        if (base.firstOpenAt) timeline.push({ type: 'opened', at: base.firstOpenAt });
        if (base.lastOpenAt && base.lastOpenAt !== base.firstOpenAt) {
          timeline.push({ type: 'opened', at: base.lastOpenAt });
        }
      }
      for (const click of clicks) {
        timeline.push({
          type: 'clicked',
          at: click.clickedAt,
          url: click.url,
          linkId: click.linkId,
          clickId: click.id,
          ...(click.location ? { location: click.location } : {}),
          ...(click.platform ? { platform: click.platform } : {}),
          ...(click.device ? { device: click.device } : {}),
          ...(click.network ? { network: click.network } : {})
        });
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

export { recordOpen, recordClick, deliverDue, tokenEquals, emailFor, getSettings, isSelfViewRequest, formatLocalTime, normalizeRfcMessageId, isValidTimeZoneName, isValidLocaleTag, parseClientPlatform, parseClientDevice, extractRequestLocation, extractRequestNetwork, formatElapsed };
