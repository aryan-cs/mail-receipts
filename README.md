# Mail View

Mail View is a Chrome extension for Gmail with two surfaces: controls inside Gmail itself, and a Chrome side panel. Inside Gmail you get a header toggle panel, compose tracking controls, Best Time scheduling, and status badges in Sent and Scheduled. The side panel shows your own tracked messages, search and filters, per-message details, and settings. It also mirrors the open status already visible in Gmail from TrackMailBox and Mailtrack by Mailsuite. For new messages, Mail View inserts a one-pixel tracking image with no promotional footer, and rewrites body links through its own redirect endpoint when link tracking is on.

The hosted service records image requests (opens) and link clicks, sends an email on the first detected open, and emails reminders if a message is still unopened 24, 48, and 72 hours after it was actually sent. For a scheduled send, that clock starts at the scheduled time, not when the message was composed. It also pushes open events to Chrome for desktop notifications while the browser is running. Preferences (global tracking, link tracking, auto-track, and each reminder) are stored on the service, so Gmail and the panel stay in sync.

## What is implemented

- **Compose controls.** Three icon buttons sit in Gmail's native bottom action group, immediately before More options: read receipts (plain receipt icon), link tracking (`web_traffic` icon), and Schedule Send (calendar icon, which opens Best Time). There are no visible text labels, check or X marks, or extra compose rows; accessible names and tooltips carry the meaning, and a selected control shows a pale tile. Read receipts and link tracking default on, and turning one off applies only to the current draft. The server-backed global tracking and auto-track preferences live in the panel Settings. Links added or removed after preparation trigger a debounced re-preparation, so the links present at send time are exactly the tracked links.
- **Gmail header toggle.** A Mail View button sits in Gmail's top bar. Its panel shows the tracked count and opening rate and a switch for global tracking, backed by the service settings. A button opens the side panel Dashboard.
- **Link tracking.** When enabled, body links are rewritten to `https://<worker>/r/<token>`. A click records the event and redirects (302) to the real URL. Clicks are recorded only once the message's actual send time has passed.
- **Sent and Scheduled badges.** Every visible Sent row gets a Mail View status aligned to the native checkbox and star: a tracked send with no recorded engagement shows one green check plus a muted companion check, a recorded open or click turns both checks green, and an unmatched or ambiguous row shows a question mark. Scheduled rows show a clock for a future tracked send or a question mark, never an open state. Matching is one-to-one by recipient plus subject plus send date, so subject alone never borrows another message's state, and rows beyond the first 1,000 service records still match. This works on `#sent` and `#scheduled` as well as scoped searches (`#search/in:sent`, `#search/in:scheduled`, encoded or decoded), and an already-open list updates live when an open or click event arrives. Clicking a matched Sent badge opens a timeline: created, sent, opens, and link clicks with per-link counts.
- **Best Time calendar.** The Best Time button opens a week calendar (hourly slots, Sent and Scheduled counts, month and week navigation). Slots come from recorded opens on the service. With too little data, the calendar shows clearly labelled suggested weekday morning slots and says they are not based on recorded opens. Choosing a slot drives Gmail's native Schedule send picker; if that picker cannot be driven, the calendar fails closed with a visible message instead of pretending to schedule.
- **Side panel.** Stats, live message cards, search by subject or recipient, filters (All, Opened, Clicked, Unopened, Pending), and a Details view per message with links and timeline. Settings toggles cover global tracking, link clicks, auto-track, and the 24/48/72-hour reminders. A current-tab section mirrors vendor status on the Gmail Sent page you are viewing.
- **Scheduled-send timing.** A scheduled send stores its scheduled time as the send time. Pixel fetches and clicks before that time are not counted, and reminders fall due 24, 48, and 72 hours after the scheduled time (for whichever reminders are enabled).

## Set up the free service

Create free Cloudflare and Resend accounts, then follow [the Worker setup](worker/README.md). Cloudflare hosts the pixel and timed jobs; Resend sends alert emails to the address on your Resend account. The free Resend testing sender can only email that account address. The Worker setup produces a public `workers.dev` URL and an API token.

No live service is configured in this checkout. Account sign-in, the Cloudflare database ID, and the Resend API key are required before deployment.

## Install the extension

1. Open `chrome://extensions` in the Chrome profile where TrackMailBox and Mailtrack are installed.
2. Enable **Developer mode**, choose **Load unpacked**, and select the [extension](extension) directory.
3. Click the Mail View toolbar button. Chrome opens the side panel beside the page.
4. In **Settings**, enter your public Worker URL and the API token used during Worker setup. **Save service** grants access to that service's origin.
5. In Gmail, compose a message and add a recipient. Tracking prepares itself with read receipts and link tracking on (the defaults); the receipt, link, and calendar icons sit in the bottom action group before More options. Wait for tracking to finish preparing, then send with Gmail's normal Send or Schedule send controls. The panel's **Your tracker** section shows the resulting record, including link clicks. The existing-extension section shows statuses already rendered by TrackMailBox or Mailtrack on the current Gmail Sent page.

Use one tracker for each outgoing email. Mailtrack's free plan may add its promotional signature when its tracking is on. Mail View does not remove that signature or change either installed extension's settings; turn off the other trackers for messages you choose to track with Mail View.

## Upgrading an existing install

Apply the steps in this order:

1. Apply the remote D1 migrations first, including `0003_clicks_settings_templates.sql`, `0004_auto_track.sql`, and `0005_remove_templates.sql`. `npm run migrate:remote` in the [Worker setup](worker/README.md) applies all pending migrations, including these three.
2. Deploy the Worker with `npm run deploy` in `worker/`.
3. Reload the unpacked extension on `chrome://extensions` (Developer mode, then **Reload** on the Mail View card).

Your saved service connection is preserved across the upgrade. The extension keeps its `serviceConfig` storage, Worker URL, and API token exactly as they were, so there is no need to re-enter, resave, or regenerate anything. The new settings rows default to on: global tracking, link tracking, auto-track, and all three reminders.

## What the status means

An “open” means the remote image was fetched. Image blocking can miss an open; mail privacy features, security scanners, or opening your own Sent copy can produce a fetch without a recipient reading the message. The 24/48/72-hour emails mean no open was recorded by those times. Already queued reminder emails can occasionally arrive just after an open.

The panel's existing-extension section reads status badges that those extensions put in the Gmail page. It shows only rows loaded on the current Sent page and depends on private Gmail and extension markup, which may change. It does not read either vendor's account token or private API. Mail View's own records come from the Cloudflare service and remain available when Gmail is closed.

The installed extension findings and reuse boundary are recorded in [the inspection notes](docs/reverse-engineering.md).

Compose integration is covered by headless Gmail fixtures and a local Worker and D1 integration run. A live Gmail send and recipient open in a real account have not been performed in this cycle, so real-account picker behavior stays unverified until checked. Best Time fails closed with a visible message if Gmail's schedule picker cannot be driven automatically. Self-open suppression only matches requests whose Referer is Gmail's own domain; image proxies can strip that and still register an open.
