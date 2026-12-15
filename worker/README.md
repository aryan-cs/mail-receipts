# Mail Tracker Worker

Cloudflare Workers Free, D1, a SQLite-backed Durable Object, and Resend provide the API, tracking pixel, live WebSocket events, first-open email alert, and 24/48/72-hour unopened reminders. The Worker uses UTC. The pixel is returned without waiting for an email API call.

Current free-tier terms: [Workers](https://developers.cloudflare.com/workers/platform/pricing/), [D1](https://developers.cloudflare.com/d1/platform/pricing/), [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), and [Resend](https://resend.com/pricing/). Resend documents the [account-address-only testing sender](https://resend.com/docs/knowledge-base/n8n-integration.md).

## Setup

1. Install Node 20 or newer, then run `npm install` in this directory.
2. Log in with `npx wrangler login`.
3. Create the database with `npx wrangler d1 create mail-tracker`. Put the returned `database_id` in the `d1_databases[0]` entry of `wrangler.jsonc`. If the name already exists in your account, use its existing ID from `npx wrangler d1 list`.
4. Run `npm run migrate:remote`.
5. Set the three required secrets with `npx wrangler secret put API_TOKEN`, `npx wrangler secret put RESEND_API_KEY`, and `npx wrangler secret put ALERT_TO`. Use a long random `API_TOKEN`, for example one generated with `openssl rand -hex 32`. `ALERT_TO` is the email address that receives alerts and reminders.
6. Run `npm run deploy`. Wrangler prints the public `https://...workers.dev` URL. Configure the extension with that URL and the same API token.

By default, mail comes from `Mail Tracker <onboarding@resend.dev>`. Resend permits this test sender only to the email address on your own Resend account. For ongoing delivery, verify a domain in Resend and set `RESEND_FROM` to a sender on that domain with `npx wrangler secret put RESEND_FROM`. Put your own address in `ALERT_TO`. No marketing or promotional footer is added.

For local development, create a private `.dev.vars` file with `API_TOKEN`, `RESEND_API_KEY`, and `ALERT_TO`, run `npm run migrate:local`, then `npm run dev`. The file is ignored by Git. Local test emails still use the real Resend API if the key is valid.

## API

All `/api` HTTP requests require `Authorization: Bearer <API_TOKEN>` except the WebSocket upgrade, whose first JSON message must be `{"type":"auth","token":"..."}`. The socket then receives `{"type":"ready"}` and, for each recorded open, `{"type":"open","id":"...","firstOpenAt":"...","lastOpenAt":"...","openCount":1}`. Invalid or missing authentication closes the socket.

| Request | Response |
| --- | --- |
| `POST /api/messages` with `{"subject":"...","recipients":["..."]}` | `201 {"id":"...","pixelUrl":"https://.../p/...gif"}` |
| `POST /api/messages/:id/sent` with optional final `subject` and `recipients` | `{"id":"...","sentAt":"..."}` |
| `GET /api/messages` | `{"rows":[...]}` with the newest 1,000 messages |
| `GET /p/:id.gif` | A transparent GIF; no bearer token |
| `GET /api/live` with WebSocket upgrade | Authenticated live events |

The first successful send marker fixes the sent time and final metadata. Repeated markers preserve them. Opens before the send marker do not count. Each sent message gets three reminder jobs. The first open cancels pending reminders and creates one first-open alert job. Resend requests use stable idempotency keys. Failed sends are retried by the minute cron, with a bounded backoff; a job becomes `failed` after 48 attempts. Neither an alert nor a reminder is recorded as sent until Resend returns an email ID. Resend keeps idempotency keys for 24 hours, so a job with an uncertain provider outcome stops automatic retries before that window ends and needs manual review.

Resend Free currently limits delivery to 3,000 emails per month and 100 per day. Cloudflare Workers Free also has request, CPU, D1, and Durable Object allowances. Check current provider limits before relying on it at higher volume. Some email clients block images or cache/proxy them, so an open can be missed or attributed to a proxy. A reminder that has already entered the Resend request can still arrive if the message is opened at nearly the same time. The public pixel URL is a bearer-like identifier: anyone who has it can trigger an open, so do not share it separately from the email.

## Diagnostics

`npx wrangler tail` shows Worker errors. D1 `notification_jobs.status`, `attempts`, and `last_error` show delivery progress. A permanently failed job can be reset to `pending` with a new `next_attempt_at` using `npx wrangler d1 execute mail-tracker --remote --command ...` after fixing its cause. Do not reset a job that Resend may already have accepted without checking Resend's delivery log.
