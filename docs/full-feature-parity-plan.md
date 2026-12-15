# Mail View full feature parity plan

This document is the implementation contract for the Free Thread. It inventories the current TrackMailBox 1.2.5 and Mailsuite 12.107.1 Chrome packages, identifies the parts Mail View should reproduce, and defines the checks required before release.

## Evidence and confidence

- TrackMailBox package: official CRX for `ehjodlhmklenpehdmniggfnanblabodg`, extracted read-only at `/tmp/trackmailbox-extracted`. CRX SHA-256: `9551b8fb7754959782552e76509cf3cd9272277a6ada1963afd27b21ac2fc25d`. REA application Evidence: `ev_e9930885e24afae942460c57e0b6a54ba7a28847cce258d84c2c0e1ad6f5f608`; application inventory complete, semantic relations partial. Shipped-file corroboration: `content/`, `popup/`, `background/service-worker.js`, manifest, CSS, images, and the [official FAQ](https://trackmailbox.com/faq).
- Mailsuite package: official CRX for `ndnaehgpjlnokgebbaldlmgkapkpjkkb`, extracted read-only at `/tmp/mailsuite-extracted`. CRX SHA-256: `c2b0eb39342256197387bbc4ced0d1ca05b029d9d9bbd539b1c3d42703a2ba5c`. REA application Evidence: `ev_5dc525b358471903d82367a1a85a3bc84a072cebaad963e272ec5f12cd8b6c44`; application graph partial because seven large minified bundles exhausted semantic-analysis heap. Mailsuite claims below are corroborated by its manifest, shipped UI classes/assets/strings, [official pricing](https://mailsuite.com/en/pricing), [email tracking page](https://mailsuite.com/en/features/email-tracking), and [follow-up reminders page](https://mailsuite.com/en/features/follow-up-reminders).
- Static inspection establishes shipped code and UI assets. It does not prove that a dynamic path works in the user's Gmail account. Every Gmail claim requires the real-browser gates near the end of this document.

## Product rules

- [ ] Keep the existing unpacked-extension directory, extension ID, `serviceConfig` key, Worker URL, and API token. Upgrades must never require token regeneration or resaving.
- [ ] Keep the Mail View name and original assets. Reproduce layout and behavior without copying vendor brands, logos, OAuth clients, private endpoints, or authentication state.
- [ ] Add no signature, logo, footer, label, or visible tracking disclosure to outgoing mail.
- [ ] Store no email body on the Worker. Store only subject, recipients, send/schedule time, link destinations, tracking events, settings, and user-created templates.
- [ ] Use real data and real actions. Do not ship sample records, fake analytics, disabled placeholder buttons, or controls that only look functional.
- [ ] Keep Gmail's native editor, prompt, signature, quoted history, Send controls, formatting controls, focus, scrolling, and dialog dimensions intact.
- [ ] Fail closed when tracking or scheduling cannot be prepared. A failed extension action must never silently send or schedule with a false success state.
- [ ] Treat image fetches as opens, with clear proxy/privacy limitations. Do not call them proof of reading.

## TrackMailBox 1.2.5 inventory

### Browser action popup and account lifecycle

- [ ] Header: logo, product name, action area, and logout button.
- [ ] Signed-out view: Welcome title, subtitle, error alert, Google sign-in button, checked policy agreement, Terms link, Privacy link.
- [ ] Signed-in view: user avatar or initial, user name/email, Open Dashboard button, Open Gmail/Sent button, provider footer.
- [ ] Logout confirmation: icon, title, explanatory text, destructive confirmation, Cancel.
- [ ] Account state sync between extension popup, Gmail tabs, and website bridge.
- [ ] Gmail-account mismatch detection with current Gmail account, linked account, Switch to linked account, Use this account instead, Logout, and Dismiss.
- [ ] Extension action badge states: signed out, active, tracking paused, and unread notification count.
- [ ] Popup opening resets the unread notification count.
- [ ] Context menu actions: Open Dashboard, Open Gmail, Toggle Tracking.
- [ ] Keyboard command: `Alt+Shift+T` toggles global tracking.
- [ ] Install/update lifecycle: first-install state, version sync, initial login route, state restoration on Chrome startup.
- [ ] Uninstall feedback URL, review-prompt state, and survey state exist in TrackMailBox. **Mail View decision:** exclude marketing/review/uninstall flows from the private extension.
- [ ] Welcome tour and survey modal exist in TrackMailBox. **Mail View decision:** replace with a concise first-run setup/status explanation only if the service is unconfigured; never show it again after configuration.
- [ ] Google OAuth and website auth bridge exist in TrackMailBox. **Mail View decision:** retain the current private `serviceConfig` authentication and do not introduce Google OAuth unless reliable multi-account tracking is approved later.

### Gmail header control

- [ ] 36×36 circular product button in a verified Gmail header action group.
- [ ] 22×22 icon and 8px state dot: green active, slate paused, amber account/config warning.
- [ ] Anchored 272px panel, 16px radius, header, close action, product identity and version.
- [ ] Stats cards: Emails Tracked and Opening Rate.
- [ ] Global Email Tracking toggle with active/paused subtext.
- [ ] Navigation actions: dashboard/activity, templates, help/guide.
- [ ] Account-mismatch panel variant.
- [ ] Outside-click and Escape dismissal; no duplicate panel/button after Gmail rerenders.

### Compose: automatic mode

- [ ] One full-width extension row mounted outside editor/signature/native action group.
- [ ] Use Template button with file icon and chevron.
- [ ] Track Opens pill: green active state, slate inactive state, dot, label, 28×16 switch.
- [ ] Track Links pill: blue active state, slate inactive state, link icon, label, 28×16 switch.
- [ ] Best Time pill: amber palette, calendar icon, opens full calendar.
- [ ] Tracking defaults from persistent global and auto-track preferences.
- [ ] Turning open tracking off visually disables link tracking; enabling link tracking turns open tracking on.
- [ ] Quiet waiting state for a blank recipient; no error until an explicit action needs a recipient.
- [ ] Auto preparation after a committed recipient; debounce recipient, subject, and body-link changes.
- [ ] Progress and failure state must remain visible when Send is intercepted.

### Compose: manual mode

- [ ] Separate Use Template selector.
- [ ] Full-width 12px-radius slate toolbar.
- [ ] 32px state icon box.
- [ ] Title and description states: Ready to track, Enabling, Tracking enabled, Recipient required after explicit action, Service error, Global tracking paused.
- [ ] Dark Track Opens action with loading/retry states.
- [ ] Best Time action inside toolbar.
- [ ] Per-compose Track Links control.
- [ ] Toolbar never overlaps Gmail Send, prompt, formatting buttons, signature, or quoted history.

### Templates

- [ ] Use Template button with file icon, label, chevron, open/closed states.
- [ ] 360px dropdown with title, search icon/input, loading state, error state, empty state, no-results state.
- [ ] Template items: icon, name, subject preview, body preview.
- [ ] Create New Template action.
- [ ] Search debounce and fresh backend load on open.
- [ ] Apply subject and owned template body without replacing Gmail signature or quoted history.
- [ ] Applied-template banner/chip with Edit and Remove.
- [ ] Removing a template deletes only Mail View-owned content and preserves edits made after application.
- [ ] Template CRUD in side panel: list, new, edit, delete, duplicate-name error, plain-text and optional HTML bodies.

### Best Time calendar and Gmail scheduling

- [ ] Centered 760×580 modal with backdrop; responsive variant for narrow viewports.
- [ ] Header: Best Time to Send, Today, previous/next week, previous/next month, month/year, close.
- [ ] Summary chips: Trending, Scheduled count, Sent count.
- [ ] Help/legend explaining historical intensity, suggested windows, scheduled chips and sent counts.
- [ ] Region/time-zone selector and explicit current time zone.
- [ ] Seven-day × hourly grid with selectable future slots.
- [ ] Real sent/scheduled counts by slot and real historical-open intensity; honest empty/sparse state.
- [ ] Dashboard action.
- [ ] Native Gmail Schedule send integration for quick options and custom picker.
- [ ] Bind every schedule action to its originating draft; never use a global “last active draft” guess.
- [ ] Require a recognized custom-picker action; never click the last menu item positionally.
- [ ] Verify the picker displays the intended date/time before claiming success.
- [ ] Mark scheduled only after Gmail confirms; store future `scheduledAt`; reminders start 24/48/72 hours after actual scheduled send.
- [ ] Undo/cancel/delete scheduled mail removes or cancels the pending tracking record and reminder jobs.
- [ ] Tracking failure offers explicit Schedule Without Tracking or Cancel, matching the user's selected behavior.

### Gmail compose lifecycle and send paths

- [ ] Standard Send click.
- [ ] Ctrl/Cmd+Enter.
- [ ] Tab→Enter and focused Send Enter/Space.
- [ ] Send + Archive.
- [ ] Gmail native quick Schedule send.
- [ ] Gmail custom Schedule send picker.
- [ ] Best Time scheduling.
- [ ] Undo Send removes/cancels unsent tracking state.
- [ ] Multiple simultaneous drafts remain isolated.
- [ ] Pop-out compose and inline reply are supported or explicitly left untouched.
- [ ] Composer teardown disconnects observers, clears timers, restores owned styles, and releases state.
- [ ] Gmail replacing editor/footer nodes triggers safe rebinding without duplicate UI.
- [ ] Confidential/plain-text incompatibility produces an honest warning.

### Gmail Sent, Scheduled, search, and thread UI

- [ ] Sent folder adds one dedicated status cell to every visible row.
- [ ] Statuses: Opened Nx, Clicked Nx, Unopened, Untracked.
- [ ] Scheduled folder statuses: Tracked, Untracked; never Opened/Clicked before delivery.
- [ ] Encoded and decoded `in:sent` and `in:scheduled` search routes.
- [ ] Status-cell layout mode, fixed width/padding, tooltips, accessible labels, hover/focus states.
- [ ] Matching uses a stable Gmail thread/message identifier linked after send. Subject/recipient matching is only a bounded fallback and must not open another message's timeline.
- [ ] Sent-row batch lookup, cache, loading placeholder, error cleanup, and rerender handling.
- [ ] Thread view adds View Activity / Loading Activity button with open count.
- [ ] Thread timeline modal visually follows Gmail compose: subject, recipient, sent time, status, counts, close action.
- [ ] Event list: Created/Sent, every Open, every Link Click with timestamp and link destination.
- [ ] Device, browser/email client, operating system, and approximate location fields when available.
- [ ] Newest-first timeline, empty/unopened state, direct safe links, keyboard Escape and backdrop close.
- [ ] Own pixels are suppressed in the sender's Sent view before network fetch where possible; Worker applies bounded self-open filtering.

### Tracking engine and event data

- [ ] Invisible 1×1 pixel with a unique unguessable message token.
- [ ] Pixel requests before actual send/scheduled time are ignored.
- [ ] Open history retains every event, first/last open and total count.
- [ ] Link discovery excludes Gmail-owned signature and quoted-history regions.
- [ ] Every eligible body link gets its own redirect token; multiple links and click order are retained.
- [ ] Link additions/removals after preparation reprepare exactly the final body links.
- [ ] Redirect validation allows public HTTP/HTTPS destinations only; no credentials, script/data schemes, or unsafe local/private destinations.
- [ ] Redirect remains fast and returns the original destination even if asynchronous event recording fails.
- [ ] Click history: link, timestamp, total count and per-link count.
- [ ] Metadata: recipient, subject, send/schedule time, user agent; optional device/client/location derivation.
- [ ] Sender's email body is never stored.
- [ ] Stable Gmail thread linking; pending-link timeout and reconciliation.
- [ ] Delete a message's tracking record and all dependent events/jobs.
- [ ] Full history retained for the private account; explicit retention/deletion controls.

### Real-time notifications and reliability

- [ ] Authenticated live connection with reconnect/backoff and heartbeat.
- [ ] Desktop notification for every open, with subject/recipient and open count.
- [ ] Separate desktop notification for every link click, identifying the link.
- [ ] Clicking a notification opens Mail View activity/detail.
- [ ] Notification count badge increments while unseen and resets when viewed.
- [ ] Event batching prevents notification storms but does not lose history.
- [ ] Gmail can be closed; Chrome background remains enough for live notifications.
- [ ] Reconnect retrieves missed events or the activity feed clearly shows them.
- [ ] User-facing diagnostic for blocked Chrome/OS notifications.
- [ ] Remote Gmail selector/config changes are versioned and validated before use, or a local selector adapter has tested fallbacks and fail-safe no-injection behavior.

### Dashboard and analytics

- [ ] Message list: recipient, subject, status, sent/scheduled time, open and click counts.
- [ ] Search by recipient/subject; filters for opened, clicked, unopened, pending/scheduled and date range.
- [ ] Per-message full activity timeline.
- [ ] Daily open/click activity chart with exact values.
- [ ] Summary stats: tracked/sent, open rate, click rate, unique opens, total opens.
- [ ] Period-over-period comparison.
- [ ] Recipient/contact history.
- [ ] Geographic, device, OS and mail-client breakdowns with proxy/privacy caveats.
- [ ] Best Time analytics by region/time zone.
- [ ] Delete individual tracking records.
- [ ] CSV/PDF export and team sharing are explicitly not current TrackMailBox features; do not claim parity for them.

### Toasts, modals, onboarding and visual states

- [ ] Toast types: success, error, warning, info; title, message, close and timed dismissal.
- [ ] Confirmation modal with confirm/cancel and destructive style.
- [ ] Tracking unavailable: Send Without Tracking / Cancel.
- [ ] Scheduling unavailable: Schedule Without Tracking / Cancel.
- [ ] Session expired state is replaced by a Mail View service-disconnected state; it must not clear credentials automatically.
- [ ] First-run tour covers tracked send, live notification, Sent badges, timeline and global pause. **Decision:** optional after core UI is stable.
- [ ] Review prompt and survey. **Decision:** exclude from private Mail View.

## Mailsuite 12.107.1 inventory and adoption decisions

### Core tracker features to adopt

- [ ] Unlimited tracked emails.
- [ ] Single check for sent/tracked; double check for opened in Gmail Sent.
- [ ] Open time/count and full history.
- [ ] False/self-open prevention.
- [ ] No promotional signature. Mail View already meets this by never adding one.
- [ ] Per-message tracking on/off and global tracking on/off.
- [ ] Schedule tracked mail.
- [ ] Individual tracking in multi-recipient/group emails. **Missing architecture:** one shared pixel cannot identify the recipient; design per-recipient delivery or an explicitly supported limitation.
- [ ] Real-time desktop open alerts.
- [ ] First-open email alert.
- [ ] Email alert for link clicks.
- [ ] Follow-up reminders at user-selectable 24/48/72 hours.
- [ ] Not-opened alert.
- [ ] No-reply alert. **Missing architecture:** reliable detection requires Gmail reply/history access or an approved Gmail API scope.
- [ ] Hot/Open Spike alert for multiple opens in a short window.
- [ ] Old Conversation Revival alert when a previously quiet message is reopened.
- [ ] Link tracking with per-link history and click notifications.
- [ ] Old/opened/unopened Gmail filters and activity dashboard.
- [ ] Daily activity report; optional weekly/monthly summaries.
- [ ] Notification preference dialog for desktop/email and each alert family.

### Mailsuite Gmail UI to adopt where it improves tracking

- [ ] Sent-list single/double check icons alongside accessible text/tooltip.
- [ ] Check tooltip/detail with first/last/all opens and link clicks.
- [ ] Compose Mail View button/menu with tracking toggle, link tracking, email notification and reminder settings.
- [ ] Post-send nudge to monitor reply or add a follow-up reminder.
- [ ] Notification preferences dialog.
- [ ] Follow-up controls: not opened, no reply, preset 24/48/72, custom date/time, snooze, disable.
- [ ] Schedule view/list/detail for tracked scheduled messages.
- [ ] Activity feed in the extension panel with recent opens/clicks and View All.
- [ ] Header actions: dashboard, help, enable toggle, plan/version information. Exclude upgrade/pay-now UI.
- [ ] Filter unread/unopened action.

### Mailsuite features to evaluate later, not part of tracker parity

- [ ] Email templates. Already selected through TrackMailBox parity.
- [ ] Tracked buttons with custom link labels/styles. Useful enhancement; schedule after core link tracking.
- [ ] Custom tracking domain. Useful for deliverability/trust but requires domain/DNS setup; defer.
- [ ] Mailing lists and contact notes. Defer unless a lightweight CRM is explicitly requested.
- [ ] Contacts/lists Gmail navigation, search, profile UI, CSV/copy-paste/Google Sheets imports. Defer.
- [ ] Mass email, campaigns, mail merge, personalization variables, recipient review, quotas, scheduling, bounce detection and custom unsubscribe. Exclude from this one-to-one tracker unless separately requested.
- [ ] Self-organized CRM, privacy management, CRM auto-BCC and Zapier. Exclude unless separately requested.
- [ ] PDF/document tracking, per-page time, secure sharing, access/expiry, tracked copies, custom watermark. Exclude unless separately requested.
- [ ] PDF eSignature, Fill & Sign, signature requests and audit trails. Exclude.
- [ ] Certified email. Exclude.
- [ ] Polls and surveys in Gmail. Exclude.
- [ ] Video messages, screen/camera recording, picture-in-picture and voice dictation. Exclude.
- [ ] Spam checker and deliverability suggestions. Useful independent product; defer.
- [ ] Centralized attachment list, favorites and drive-style folders. Exclude.
- [ ] Mobile Gmail add-on/apps and Outlook add-in. Exclude from the Chrome/Gmail-web milestone.
- [ ] Team billing, priority support, shared CRM and organization deployment. Exclude.

### Mailsuite UI inventory retained for future scope decisions

- [ ] Extension popup: header/logo/version, enable toggle, recent activity feed, View All, dashboard/help actions, disabled/upgrade/pay-now banners.
- [ ] Gmail compose menu/settings/tabs and upgrade-gated items.
- [ ] Track-open and link-tracking tool buttons, tracked-link popover, own-domain option and color picker.
- [ ] Notification preferences and selectors.
- [ ] Monitor Reply menu/list/options/custom date.
- [ ] Schedule list, presets, day/time picker and batch schedule dialogs.
- [ ] Contacts, lists and people views; add-to-list and contact detail actions.
- [ ] Campaign import wizard: copy/paste, CSV, Google Sheets, saved lists, recipient review, send type, rich compose, variables, attachments, unsubscribe, warnings, preview, notification settings, confirmation and quota/upgrade states.
- [ ] Tracked-file/PDF modals, signature-request states, signed-file state and incompatible-with-schedule warnings.
- [ ] Poll creation/error dialogs.
- [ ] Certified-email notice/modal.
- [ ] Spam-checker scores, keywords, suggestions and full report.
- [ ] Video/voice recording controls.
- [ ] Attachment favorite/folder actions and create/move dialogs.

## Current Mail View status

The current source contains Worker open/click tracking, desktop open/click notifications, first-open email, unopened reminders, settings/templates storage, a side panel, Gmail badges/timeline, compose controls and Best Time work. It is **not release-ready**.

- [ ] Fix the real Gmail release blockers from the Astra audit before feature expansion: verified footer insertion, stable outer frame, quiet blank-recipient state, visible intercepted-send progress, draft-bound scheduling, signature/quoted-history preservation, recipient-safe record matching, scheduled-route refresh, compose teardown, verified header insertion and observer-loop control.
- [ ] Replace synthetic fixture assumptions that required the Gmail dialog to grow or blank recipients to error.
- [ ] Run a real signed-in Gmail visual gate after each milestone. Fixture success alone is insufficient.
- [ ] Keep the Worker migration/deployment and extension reload paused until the release blocker has passed Astra review.

## Execution milestones for the Free Thread

### M0 — Repair the currently broken Gmail integration

- [ ] Implement every P1/P2 item in the Astra audit.
- [ ] Add real-structure fixture variants: regular compose, narrow/docked compose, maximized compose, inline reply, pop-out, two drafts, signature, quoted reply, AI prompt, formatting bar, side panel, 100/125/150% zoom.
- [ ] Assert unchanged outer dialog bounds, native Send/formatting hit targets, no overlap, editor focus/scroll preservation, single extension row, teardown cleanup.
- [ ] Hand off to Astra medium for code and screenshot review.
- [ ] Conduct a read-only real Gmail layout inspection with the user-authorized test account. No send required.
- [ ] Do not proceed until Astra marks the layout gate passed.

### M1 — Tracking identity and data correctness

- [ ] Stable Gmail thread/message link after send; subject+recipient matching only as fallback.
- [ ] Sent, Scheduled, scoped-search and thread-view mapping.
- [ ] Pixel pre-send/future-send suppression, self-open controls and explicit proxy caveats.
- [ ] Final-link reconciliation at send.
- [ ] Delete/cancel/Undo cleanup.
- [ ] Astra medium code audit plus Worker integration tests.

### M2 — Exact TrackMailBox compose and header UI

- [ ] Auto/manual modes, templates, pills, manual toolbar, header toggle panel, errors/toasts and all states above.
- [ ] Calendar UI and native schedule integration.
- [ ] Real Gmail matrix and pixel-level screenshot comparison against the reference visual tokens.
- [ ] Astra medium visual approval.

### M3 — Full activity surfaces

- [ ] Sent/Scheduled cells, thread View Activity, detail timeline, side-panel list/search/filters/date range.
- [ ] Device/client/location parsing and privacy caveats.
- [ ] Daily chart, summary stats, period comparison and recipient history.
- [ ] Record deletion and retention controls.
- [ ] Astra medium data/UI audit.

### M4 — Notifications and Mailsuite follow-up features

- [ ] Desktop and email notification preference matrix.
- [ ] Click email alerts.
- [ ] 24/48/72/custom unopened reminders.
- [ ] No-reply architecture decision and implementation only with approved Gmail access.
- [ ] Hot/Open Spike and Old Conversation Revival thresholds, deduplication and email/desktop delivery.
- [ ] Daily report; optional weekly/monthly reports.
- [ ] Post-send follow-up nudge and snooze/disable controls.
- [ ] Astra medium alert/retry/idempotency audit.

### M5 — Multi-recipient and advanced tracker parity

- [ ] Decide and implement real per-recipient group tracking or visibly document the limitation.
- [ ] Per-recipient events and notification identity.
- [ ] Tracked buttons and optional custom tracking domain design.
- [ ] Astra medium privacy/security review.

### M6 — Release validation and deployment

- [ ] All migrations pass on a fresh local D1 and a snapshot of the deployed schema.
- [ ] Worker API/auth/open/click/schedule/reminder/template/settings/detail tests pass.
- [ ] Extension syntax/manifest checks pass.
- [ ] Headless regression suite passes without assertions that encode broken layout.
- [ ] Real Gmail visual matrix passes on current Chrome/Gmail.
- [ ] Authorized test sends: standard, keyboard, Send+Archive, Undo, native schedule and Best Time schedule. Verify recipient-side open/click, email alerts and reminders with disposable accounts.
- [ ] Astra medium final independent audit with findings resolved.
- [ ] Apply remote migrations, deploy Worker, reload existing unpacked extension. Preserve `serviceConfig`; never regenerate/resave the API token.
- [ ] Directly verify the deployed Worker, installed extension version, side-panel connection and real Gmail layout.

## Per-milestone review protocol

Every milestone ends with this sequence:

1. The Free Thread implements and runs local checks.
2. The Paid Thread reviews diffs, test design and visual artifacts.
3. A fresh `gpt-6.2-astra` subagent at medium reasoning independently audits code and screenshots.
4. The Free Thread fixes every P0/P1 finding and reruns checks.
5. Astra reviews the revision.
6. For Gmail UI milestones, inspect the real signed-in Gmail layout at regular/narrow/maximized widths and 100/125/150% zoom. No completion claim is allowed from synthetic fixtures alone.
7. Commit only after the gate passes. Deploy/reload only after the final release gate.

## Required reporting format from the Free Thread

- [ ] Feature checklist with each item marked complete, partial, excluded, or blocked.
- [ ] Changed files and contracts.
- [ ] Tests run, exact counts and failures.
- [ ] Screenshots for every UI state and viewport.
- [ ] Real Gmail observations separately from fixture observations.
- [ ] Known limitations and any behavior that differs from TrackMailBox/Mailsuite.
- [ ] Confirmation that `serviceConfig`, Worker URL and API token were preserved.
- [ ] No “complete” claim while an Astra P0/P1 finding or real-Gmail gate remains open.
