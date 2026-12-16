# Mail Tracker Worker

Cloudflare Workers Free, D1, a SQLite-backed Durable Object, and Resend provide the API, tracking pixel, link-click redirects, settings storage, Best Time analytics, live WebSocket events, first-open and first-click email alerts, and 24/48/72-hour unopened reminders. Instants are stored in UTC; alert text formats them in the browser-detected locale and IANA timezone kept in settings. The pixel is returned without waiting for an email API call.

Current free-tier terms: [Workers](https://developers.cloudflare.com/workers/platform/pricing/), [D1](https://developers.cloudflare.com/d1/platform/pricing/), [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), and [Resend](https://resend.com/pricing/). Resend documents the [account-address-only testing sender](https://resend.com/docs/knowledge-base/n8n-integration.md).

## Setup

1. Install Node 20 or newer, then run `npm install` in this directory.
2. Log in with `npx wrangler login`.
3. Create the database with `npx wrangler d1 create mail-tracker`. Put the returned `database_id` in the `d1_databases[0]` entry of `wrangler.jsonc`. If the name already exists in your account, use its existing ID from `npx wrangler d1 list`.
4. Run `npm run migrate:remote`.
5. Set the three required secrets with `npx wrangler secret put API_TOKEN`, `npx wrangler secret put RESEND_API_KEY`, and `npx wrangler secret put ALERT_TO`. Use a long random `API_TOKEN`, for example one generated with `openssl rand -hex 32`. `ALERT_TO` is the email address that receives alerts and reminders.
6. Run `npm run deploy`. Wrangler prints the public `https://...workers.dev` URL. Configure the extension with that URL and the same API token.

By default, mail comes from `Gmail Receipts <onboarding@resend.dev>`. Resend permits this test sender only to the email address on your own Resend account. For ongoing delivery, verify a domain in Resend and set `RESEND_FROM` to a sender on that domain with `npx wrangler secret put RESEND_FROM`. Put your own address in `ALERT_TO`. No marketing or promotional footer is added.

For local development, create a private `.dev.vars` file with `API_TOKEN`, `RESEND_API_KEY`, and `ALERT_TO`, run `npm run migrate:local`, then `npm run dev`. The file is ignored by Git. Local test emails still use the real Resend API if the key is valid.

### Upgrading an existing deployment

Apply the steps in this order:

1. Apply the remote D1 migrations first with `npm run migrate:remote`. This must include `0003_clicks_settings_templates.sql` (links, clicks, open_events, settings tables), `0004_auto_track.sql` (the `auto_track_enabled` setting, default on), `0005_remove_templates.sql` (drops the templates table created by 0003), `0006_message_headers_timezone_clicks.sql` (adds `messages.rfc_message_id`, widens the notification job kinds to include `click`, and adds the `notify_timezone` and `notify_locale` settings rows), and `0007_create_idempotency.sql` (adds `messages.client_request_id` with a unique index for idempotent message creation). Deploy only after 0007 is applied remotely, because the Worker code reads the `rfc_message_id` and `client_request_id` columns and inserts `click` jobs.
2. Deploy the Worker with `npm run deploy`.
3. Reload the unpacked extension in Chrome on `chrome://extensions`.

The extension's saved `serviceConfig`, Worker URL, and API token are preserved unchanged across the upgrade. Do not resave the connection or regenerate the token for this upgrade; steps 1 and 2 are all the service needs, and every settings key defaults to on.

## API

All `/api` HTTP requests require `Authorization: Bearer <API_TOKEN>` except the WebSocket upgrade, whose first JSON message must be `{"type":"auth","token":"..."}`. The socket then receives `{"type":"ready"}` and, for each recorded open or click, an `open` or `click` event carrying the message id, subject, counts, and timestamps (click events also carry the link id and the original URL). Invalid or missing authentication closes the socket.

| Request | Response |
| --- | --- |
| `POST /api/messages` with `{"subject":"...","recipients":["..."],"links":["https://..."]}` | `201 {"id":"...","pixelUrl":"https://.../p/...gif","links":[{"id":"...","url":"...","redirectUrl":"https://.../r/..."}]}`. `links` is optional (http/https only, max 50), is ignored when link tracking is off, and the request returns 403 when global tracking is off |
| `POST /api/messages/:id/sent` with optional final `subject`, `recipients`, `scheduledAt` (ISO timestamp), and `rfcMessageId` | `{"id":"...","sentAt":"...","rfcMessageId":"<...>"}` (or `null` when no verified original Message-ID is known) |
| `GET /api/messages?limit=<1-1000>&offset=<n>` | `{"rows":[...],"limit":<n>,"offset":<n>,"hasMore":<bool>}` with newest messages first (stable `created_at DESC, id DESC` order) and `clickCount` per row. Defaults are `limit=1000`, `offset=0`. The extension follows pages until a short page arrives, so records behind the first page still match their Gmail rows |
| `GET /api/messages/:id` | Message detail with `clicks`, per-link counts, and a sorted `timeline` (created, sent, opened, clicked) |
| `GET /api/messages/:id/links` | `{"links":[...]}` with per-link click counts |
| `GET /r/:linkId` (no bearer token) | `302` redirect to the original URL; the click is recorded only at or after the message's send time |
| `GET /p/:id.gif` | A transparent GIF; no bearer token |
| `GET /api/settings` and `PUT /api/settings` | CamelCase settings: `globalTrackingEnabled`, `linkTrackingEnabled`, `autoTrackEnabled`, `reminder24Enabled`, `reminder48Enabled`, `reminder72Enabled` (all default true), plus string settings `timezone` (IANA name such as `America/New_York`) and `locale` (BCP 47 tag such as `en-US`), both default empty. Invalid non-empty timezone or locale values return 400 |
| `GET /api/analytics/best-time?utcOffsetMinutes=<n>` | Best send-time suggestions with `source` set to `history` or `fallback` |
| `GET /api/analytics/best-time-calendar?utcOffsetMinutes=<n>&date=<YYYY-MM-DD>` | One Monday-based week of hourly sent, scheduled, and open counts, plus suggestions and best weekday/hour combinations |
| `GET /api/live` with WebSocket upgrade | Authenticated live events |

The first successful send marker fixes the sent time and final metadata, and repeated markers preserve them. For a scheduled send, pass `scheduledAt`: `sent_at` is then set to that time (validated, at most 366 days ahead) instead of the current time, and idempotent retries never move it. Immediate sends keep the current time. Opens and clicks count only at or after `sent_at`: a pixel fetched before a scheduled send is ignored, and a click in that window still redirects with 302 but is not recorded. Each sent message gets reminder jobs only for the enabled reminders (24, 48, 72 hours), due at `sent_at` plus those hours, so a scheduled send is reminded from its scheduled time. The first recorded open cancels pending reminders and creates one first-open alert job. A recorded click likewise cancels pending reminders and creates one deduplicated `click` alert job per message (the unique `(message_id, kind)` job key means later clicks still persist, update counts and timeline, and push desktop notifications, without sending another email). Alert emails are addressed only to `ALERT_TO`, with no Cc or Bcc. When the message row has a verified `rfc_message_id`, alerts carry `In-Reply-To` and `References` headers and a `Re:` subject so mail clients can reply-thread them into the original conversation. Without one, no threading headers are fabricated: alerts use prefixed subjects, and blank-subject alerts add the recipient list and a short message ID so unrelated blank-subject sends do not collapse into one thread. Gmail's UI thread IDs are not RFC Message-IDs and are never used here; true threading for existing sends still needs an authorized Gmail header capture path to supply the original Message-ID at send time. Resend requests use stable idempotency keys. Failed sends are retried by the minute cron, with a bounded backoff; a job becomes `failed` after 48 attempts. Neither an alert nor a reminder is recorded as sent until Resend returns an email ID. Resend keeps idempotency keys for 24 hours, so a job with an uncertain provider outcome stops automatic retries before that window ends and needs manual review.

Settings (`autoTrackEnabled` arrives in migration 0004, `timezone` and `locale` in 0006) are stored in D1, so the Gmail surfaces and the side panel share one copy. The extension detects its locale and IANA timezone with `Intl.DateTimeFormat().resolvedOptions()` and syncs them to these settings at startup, on configure, and on settings refresh, so Worker-generated alert mail uses the latest detected zone even while the browser is closed. Formatting uses `Intl` with the stored zone and a short zone label, which applies daylight saving correctly at each event time; a missing or invalid stored zone falls back to UTC rather than failing. UTC instants are always what is stored. Best Time endpoints bucket `open_events` into local weekday and hour in the caller's IANA zone when one is supplied or stored, using per-event daylight saving rules; the caller's `utcOffsetMinutes` remains the legacy fallback when no zone is known. History is reported only with at least 20 recorded opens and a top weekday/hour bucket of at least 2 opens; below that, both endpoints return clearly labelled fallback suggestions (next weekday 09:00 slots) that are never presented as historical. The calendar endpoint buckets messages by local date as well, counting a message as sent at or before now and as scheduled after now, and accepts a `date` parameter to choose the week. The extension no longer calls these two endpoints after the Best Time controls were removed by user direction; they remain available server-side and are covered by the Worker tests.

Resend Free currently limits delivery to 3,000 emails per month and 100 per day. Cloudflare Workers Free also has request, CPU, D1, and Durable Object allowances. Check current provider limits before relying on it at higher volume. Some email clients block images or cache/proxy them, so an open can be missed or attributed to a proxy. A reminder that has already entered the Resend request can still arrive if the message is opened at nearly the same time. The public pixel URL is a bearer-like identifier: anyone who has it can trigger an open, so do not share it separately from the email.

## Diagnostics

`npx wrangler tail` shows Worker errors. D1 `notification_jobs.status`, `attempts`, and `last_error` show delivery progress. A permanently failed job can be reset to `pending` with a new `next_attempt_at` using `npx wrangler d1 execute mail-tracker --remote --command ...` after fixing its cause. Do not reset a job that Resend may already have accepted without checking Resend's delivery log.
