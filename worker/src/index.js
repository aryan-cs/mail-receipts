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
    lastOpenAt: row.last_open_at, openCount: row.open_count
  };
}

async function bodyJson(request) {
  try { return await request.json(); } catch { return null; }
}

async function broadcast(env, event) {
  const id = env.LIVE.idFromName('account');
  await env.LIVE.get(id).fetch('https://live.internal/broadcast', {
    method: 'POST', body: JSON.stringify(event)
  });
}

async function recordOpen(env, id) {
  const stamp = now();
  const results = await env.DB.batch([
    env.DB.prepare(`UPDATE messages SET
      first_open_at = COALESCE(first_open_at, ?), last_open_at = ?, open_count = open_count + 1
      WHERE id = ? AND sent_at IS NOT NULL RETURNING *`).bind(stamp, stamp, id),
    env.DB.prepare(`INSERT OR IGNORE INTO notification_jobs
      (id, message_id, kind, due_at, next_attempt_at)
      SELECT ?, id, 'open', first_open_at, first_open_at
      FROM messages WHERE id = ? AND first_open_at IS NOT NULL`).bind(`open:${id}`, id),
    env.DB.prepare(`UPDATE notification_jobs SET status = 'cancelled'
      WHERE message_id = ? AND kind != 'open' AND status = 'pending'`).bind(id)
  ]);
  const row = results[0].results[0];
  if (!row) return;
  const event = { type: 'open', id, subject: row.subject,
    first: row.open_count === 1, firstOpenAt: row.first_open_at,
    lastOpenAt: row.last_open_at, openCount: row.open_count };
  await Promise.allSettled([broadcast(env, event), deliverDue(env, `open:${id}`)]);
}

function emailFor(job) {
  const recipients = JSON.parse(job.recipients).join(', ');
  const subject = job.subject || '(No subject)';
  if (job.kind === 'open') return {
    subject: `Opened: ${subject}`,
    text: `Your email was opened.\n\nSubject: ${subject}\nTo: ${recipients}\nFirst opened: ${job.first_open_at}\n`
  };
  const hours = Number(job.kind.replace('reminder', ''));
  return {
    subject: `Still unopened after ${hours} hours: ${subject}`,
    text: `Your email has not been opened after ${hours} hours.\n\nSubject: ${subject}\nTo: ${recipients}\nSent: ${job.message_sent_at}\n`
  };
}

class DeliveryError extends Error {
  constructor(message, ambiguous) {
    super(message);
    this.ambiguous = ambiguous;
  }
}

async function sendResend(env, job) {
  const message = emailFor(job);
  let response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'authorization': `Bearer ${env.RESEND_API_KEY}`,
        'content-type': 'application/json',
        'Idempotency-Key': job.id
      },
      body: JSON.stringify({ from: env.RESEND_FROM || 'Mail Tracker <onboarding@resend.dev>',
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
    const job = await env.DB.prepare(`SELECT j.*, m.subject, m.recipients,
      m.sent_at AS message_sent_at, m.first_open_at FROM notification_jobs j
      JOIN messages m ON m.id = j.message_id WHERE j.id = ?`).bind(candidate.id).first();
    if (!job) continue;
    if ((job.kind !== 'open' && job.first_open_at) || !job.message_sent_at) {
      await env.DB.prepare(`UPDATE notification_jobs SET status = 'cancelled', locked_until = NULL
        WHERE id = ? AND status = 'processing'`).bind(job.id).run();
      continue;
    }
    if (job.uncertain_since && Date.now() - Date.parse(job.uncertain_since) >= 23 * 60 * 60_000) {
      await env.DB.prepare(`UPDATE notification_jobs SET status = 'failed', locked_until = NULL,
        last_error = 'Provider outcome uncertain beyond idempotency window; inspect Resend before retrying'
        WHERE id = ?`).bind(job.id).run();
      continue;
    }
    try {
      const providerId = await sendResend(env, job);
      await env.DB.prepare(`UPDATE notification_jobs SET status = 'sent', sent_at = ?,
        provider_id = ?, locked_until = NULL, last_error = NULL, uncertain_since = NULL WHERE id = ?`)
        .bind(now(), providerId, job.id).run();
    } catch (error) {
      const failed = job.attempts >= MAX_ATTEMPTS;
      const waitMinutes = Math.min(60, 2 ** Math.min(job.attempts, 6));
      const retryAt = new Date(Date.now() + waitMinutes * 60_000).toISOString();
      const definitiveFirstFailure = error instanceof DeliveryError && !error.ambiguous && !candidate.uncertain_since;
      await env.DB.prepare(`UPDATE notification_jobs SET status = ?, next_attempt_at = ?,
        locked_until = NULL, last_error = ?, uncertain_since = CASE WHEN ? THEN NULL ELSE uncertain_since END
        WHERE id = ?`)
        .bind(failed ? 'failed' : 'pending', retryAt, String(error).slice(0, 500),
          definitiveFirstFailure ? 1 : 0, job.id).run();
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
          const row = await env.DB.prepare('SELECT sent_at FROM messages WHERE id = ?').bind(id).first();
          if (row?.sent_at) ctx.waitUntil(recordOpen(env, id).catch(error => console.error('Open processing failed', error)));
        } catch (error) { console.error('Pixel lookup failed', error); }
      }
      return pixel();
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
      const id = crypto.randomUUID();
      const createdAt = now();
      const recipients = body.recipients.map(x => x.trim());
      await env.DB.prepare(`INSERT INTO messages (id, subject, recipients, created_at)
        VALUES (?, ?, ?, ?)`).bind(id, body.subject.trim(), JSON.stringify(recipients), createdAt).run();
      return json({ id, pixelUrl: `${url.origin}/p/${id}.gif` }, 201);
    }
    const sentMatch = url.pathname.match(/^\/api\/messages\/([0-9a-f-]+)\/sent$/i);
    if (request.method === 'POST' && sentMatch) {
      const id = sentMatch[1];
      if (!isId(id)) return json({ error: 'Not found' }, 404);
      const raw = await request.text();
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
      const stamp = now();
      const subject = body.subject?.trim() ?? null;
      const recipients = body.recipients?.length ? body.recipients.map(x => x.trim()) : null;
      await env.DB.batch([
        env.DB.prepare(`UPDATE messages SET sent_at = ?, subject = COALESCE(?, subject),
          recipients = COALESCE(?, recipients) WHERE id = ? AND sent_at IS NULL`)
          .bind(stamp, subject, recipients ? JSON.stringify(recipients) : null, id),
        ...REMINDERS.map(([kind, hours]) => env.DB.prepare(`INSERT OR IGNORE INTO notification_jobs
          (id, message_id, kind, due_at, next_attempt_at)
          SELECT ?, id, ?, strftime('%Y-%m-%dT%H:%M:%fZ', sent_at, ?),
            strftime('%Y-%m-%dT%H:%M:%fZ', sent_at, ?)
          FROM messages WHERE id = ? AND sent_at IS NOT NULL AND first_open_at IS NULL`)
          .bind(`${kind}:${id}`, kind, `+${hours} hours`, `+${hours} hours`, id))
      ]);
      const row = await env.DB.prepare('SELECT sent_at FROM messages WHERE id = ?').bind(id).first();
      return row ? json({ id, sentAt: row.sent_at }) : json({ error: 'Not found' }, 404);
    }
    if (request.method === 'GET' && url.pathname === '/api/messages') {
      const result = await env.DB.prepare('SELECT * FROM messages ORDER BY created_at DESC LIMIT 1000').all();
      return json({ rows: result.results.map(readable) });
    }
    return json({ error: 'Not found' }, 404);
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(deliverDue(env));
  }
};

export { recordOpen, deliverDue, tokenEquals, emailFor };
