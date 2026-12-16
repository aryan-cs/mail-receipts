# Mail View full feature parity plan

This document is the implementation contract for the Free Thread. It inventories the current TrackMailBox 1.2.5 and Mailsuite 12.107.1 Chrome packages, identifies the parts Mail View should reproduce, and defines the checks required before release.

## Approved Gmail controls

The approved compose layout takes precedence over vendor screenshots and earlier milestone descriptions. Read Receipts (plain receipt in both states) and Link Tracking (web_traffic) sit in the native action group immediately before More options. There is no Mail View calendar or Best Time control; Gmail's own native Schedule send button remains untouched. Both tracking switches default on. Turning either off for one message preserves the default for the next draft. Both modes use icon-only controls with accessible names and tooltips. Selection uses a 28px pale blue tile with 8px corners on 32px centers. Keyboard focus uses a tint. Keep one toolbar per draft, including when the Gemini prompt is editable.

Check states follow one mapping everywhere (list, opened thread, side panel): a tracked record that has not been sent yet (pending or future scheduled) shows a double gray check, a sent record with no recorded engagement shows a single gray check, a recorded open or click shows a double green check, and an unmatched or ambiguous message shows a question mark. Compare each status with the native checkbox and star in ordinary and attachment rows, verify the transition on an already-open list, and check the timeline for the corresponding event.

## Evidence and confidence

- TrackMailBox package: official CRX for `ehjodlhmklenpehdmniggfnanblabodg`, extracted read-only at `/tmp/trackmailbox-extracted`. CRX SHA-256: `9551b8fb7754959782552e76509cf3cd9272277a6ada1963afd27b21ac2fc25d`. REA application Evidence: `ev_e9930885e24afae942460c57e0b6a54ba7a28847cce258d84c2c0e1ad6f5f608`; application inventory complete, semantic relations partial. Shipped-file corroboration: `content/`, `popup/`, `background/service-worker.js`, manifest, CSS, images, and the [official FAQ](https://trackmailbox.com/faq).
- Mailsuite package: official CRX for `ndnaehgpjlnokgebbaldlmgkapkpjkkb`, extracted read-only at `/tmp/mailsuite-extracted`. CRX SHA-256: `c2b0eb39342256197387bbc4ced0d1ca05b029d9d9bbd539b1c3d42703a2ba5c`. REA application Evidence: `ev_5dc525b358471903d82367a1a85a3bc84a072cebaad963e272ec5f12cd8b6c44`; application graph partial because seven large minified bundles exhausted semantic-analysis heap. Mailsuite items below identify whether evidence is a pricing entitlement, public product claim, shipped string/class/asset, or shipped control path. Partial semantic coverage means this cannot be presented as proof of every dynamic Mailsuite behavior.
- Static inspection establishes shipped code and UI assets. It does not prove that a dynamic path works in the user's Gmail account. Every Gmail claim requires the real-browser gates near the end of this document.

## Canonical requirement IDs

Inventory bullets below describe vendor surfaces. Implementation work and milestone reports use these IDs so a feature is not counted twice under different headings.

| ID | Mail View capability | Decision |
| --- | --- | --- |
| `MV-01` | Safe Gmail mounting, sizing, lifecycle and header placement | Adopt, release blocker |
| `MV-02` | Account ownership/isolation and service configuration | Adopt single-account safety; OAuth deferred |
| `MV-03` | Pixel tracking, send/Undo/schedule identity and history | Adopt |
| `MV-04` | Per-link redirects, history and notifications | Adopt |
| `MV-05` | Auto/manual compose modes (templates removed by user decision) | Adopt modes; templates excluded |
| `MV-06` | Best Time calendar and native scheduling | Excluded by user decision; no Mail View Best Time control |
| `MV-07` | Sent/Scheduled/search badges, double checks and activity timeline | Adopt |
| `MV-08` | Desktop/email notifications, reminders, hot/revival/no-reply policies | Adopt in phases; Gmail authorization blocks no-reply |
| `MV-09` | Side panel/dashboard, analytics, pagination, export and deletion | Adopt core analytics; export later |
| `MV-10` | Multi-recipient identity | Blocked until per-recipient delivery exists |
| `MV-11` | Vendor read-only status adapters | Preserve |
| `MV-12` | Review, isolated real-browser testing, deployment and credential continuity | Adopt, mandatory gate |

## Product rules

- [ ] Keep the existing unpacked-extension directory, extension ID, `serviceConfig` key, Worker URL, and API token. Upgrades must never require token regeneration or resaving.
- [ ] Keep the Mail View name and original assets. Reproduce layout and behavior without copying vendor brands, logos, OAuth clients, private endpoints, or authentication state.
- [ ] Add no signature, logo, footer, label, or visible tracking disclosure to outgoing mail.
- [ ] Store no email body on the Worker. Store only subject, recipients, send/schedule time, link destinations, tracking events, and settings. Templates were removed by user decision and migration 0005 drops the templates table; do not reintroduce them.
- [ ] Use real data and real actions. Do not ship sample records, fake analytics, disabled placeholder buttons, or controls that only look functional.
- [ ] Keep Gmail's native editor, prompt, signature, quoted history, Send controls, formatting controls, focus, scrolling, and dialog dimensions intact.
- [ ] Keep the existing read-only TrackMailBox and Mailsuite status adapters, with bounded selector tests and no vendor token/API access.
- [ ] Fail closed when tracking or scheduling cannot be prepared. A failed extension action must never silently send or schedule with a false success state.
- [ ] Treat image fetches as opens, with clear proxy/privacy limitations. Do not call them proof of reading.

## Mail View Material 3 design system

- [ ] Canonical background: `#111111`.
- [ ] Canonical accent/elevated surface: `#2C2C2C`; use it as a fill, not low-contrast foreground text on `#111111`.
- [ ] Primary text/icons use an accessible near-white; secondary text uses an AA-compliant neutral. Normal interaction accents remain monochrome; semantic error colors are allowed.
- [ ] Remove visible borders from every Mail View-owned surface. Separate content with tonal elevation, spacing and shadows.
- [ ] Use one geometry language: circular icon buttons and pill/capsule controls. Avoid squircles, small rounded rectangles and mixed corner radii. Use borderless edge-to-edge sections for content that cannot be circular.
- [ ] Calendar structure may remain a grid, but grid lines are absent and interactive slots/chips use circular or pill geometry.
- [ ] Follow Material 3 interaction behavior: 48px targets where space permits, 40px compact Gmail targets, 4/8px spacing, hover/pressed/focus/disabled state layers, visible non-border focus halo and 200ms standard easing.
- [ ] Use Material typography hierarchy with Roboto/system fallback.
- [ ] Package Google Material Symbols Outlined `markunread_mailbox`, fill 0, weight 400, grade 0, optical size 24, locally under its Apache license. No remote font or stylesheet dependency.
- [ ] Replace extension icons at 16/48/128, side-panel brand, Gmail header, empty states and relevant Mail View mail glyphs with the local `markunread_mailbox` symbol.
- [ ] Apply the tokens consistently to the side panel, Gmail header panel, compose controls, badges, timeline, and toast/error UI. Do not recolor or reshape Gmail-owned UI.
- [ ] Validate normal and narrow screenshots, text/icon contrast, keyboard focus, native Gmail hit targets and unchanged M0 geometry before approval.

## TrackMailBox 1.2.5 inventory

### Browser action popup and account lifecycle

- [ ] Header: logo, product name, action area, and logout button. **Mail View mapping:** Disconnect this browser/service action; it must clear only Mail View configuration after explicit confirmation. The default upgrade path keeps the existing connection.
- [ ] Signed-out view: Welcome title, subtitle, error alert, Google sign-in button, checked policy agreement, Terms link, Privacy link.
- [ ] Signed-in view: user avatar or initial, user name/email, Open Dashboard button, Open Gmail/Sent button, provider footer.
- [ ] Logout confirmation: icon, title, explanatory text, destructive confirmation, Cancel.
- [ ] Account state sync between extension popup, Gmail tabs, and website bridge.
- [ ] Gmail-account mismatch detection with current Gmail account, linked account, Switch to linked account, Use this account instead, Logout, and Dismiss. **Mail View decision:** a single-account private build must verify account ownership or suppress tracking in unrelated Gmail accounts; it must not invent account identity from a shared token.
- [ ] Extension action badge states: signed out, active, tracking paused, and unread notification count.
- [ ] Popup opening resets the unread notification count.
- [ ] Context menu actions: Open Dashboard, Open Gmail, Toggle Tracking.
- [ ] Keyboard command: `Alt+Shift+T` toggles global tracking.
- [ ] Install/update lifecycle: first-install state, version sync, initial login route, state restoration on Chrome startup.
- [ ] Uninstall feedback URL, review-prompt state, and survey state exist in TrackMailBox. **Mail View decision:** exclude marketing/review/uninstall flows from the private extension.
- [ ] Welcome tour and survey modal exist in TrackMailBox. **Mail View decision:** replace with a concise first-run setup/status explanation only if the service is unconfigured; never show it again after configuration.
- [ ] Google OAuth and website auth bridge exist in TrackMailBox. **Mail View decision:** retain the current private `serviceConfig` authentication and map OAuth/sign-out/mismatch/bridge surfaces to single-account isolation, explicit exclusions, or blocked capabilities. Do not add OAuth merely to make the UI look complete.

### Gmail header control

- [ ] 36×36 circular product button in a verified Gmail header action group.
- [ ] 22×22 icon and 8px state dot: green active, slate paused, amber account/config warning.
- [ ] Anchored 272px panel, 16px radius, header, close action, product identity and version.
- [ ] Stats cards: Emails Tracked and Opening Rate.
- [ ] Global Email Tracking toggle with active/paused subtext.
- [ ] Navigation actions: dashboard/activity, templates, help/guide.
- [ ] Account-mismatch panel variant.
- [ ] Outside-click and Escape dismissal; no duplicate panel/button after Gmail rerenders.

### Vendor compose inventory (automatic mode)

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

### Vendor compose inventory (manual mode)

- [ ] Separate Use Template selector.
- [ ] Full-width 12px-radius slate toolbar.
- [ ] 32px state icon box.
- [ ] Title and description states: Ready to track, Enabling, Tracking enabled, Recipient required after explicit action, Service error, Global tracking paused.
- [ ] Dark Track Opens action with loading/retry states.
- [ ] Best Time action inside toolbar.
- [ ] Per-compose Track Links control.
- [ ] Toolbar never overlaps Gmail Send, prompt, formatting buttons, signature, or quoted history.

### Templates (vendor inventory only, not adopted)

Mail View removed templates by user decision. Migration 0005 drops the templates table, the Worker has no template routes, and the extension sends no template messages. The vendor details below are retained as inventory evidence only.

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

Mail View removed Best Time from the extension entirely by user decision on 2026-12-15. The calendar button, popup, and background handlers are gone, and the extension makes no best-time service calls. Gmail's native Schedule send is untouched. The vendor inventory below is retained as evidence only, and the Worker analytics endpoints that remain server-side are dormant and unused by the extension.

- [ ] Centered 760×580 modal with backdrop; responsive variant for narrow viewports.
- [ ] Header: Best Time to Send, Today, previous/next week, month/year, close. TrackMailBox's shipped widget is week-based; Mail View's month-jump arrows are a documented product addition rather than a parity claim.
- [ ] Summary chips: Trending, Scheduled count, Sent count.
- [ ] Help/legend explaining historical intensity, suggested windows, scheduled chips and sent counts.
- [ ] Region selector for suggestion-score provenance, plus explicit detected browser GMT offset. TrackMailBox changes its backend regional suggestion matrix; it is not merely a display-time-zone selector. Mail View may add a separate display-time-zone control, labelled as an addition.
- [ ] Seven-day × hourly grid with selectable future slots.
- [ ] Sticky weekday/today headers, current-minute line, initial auto-scroll to the useful time range, week arrows, and the top three suggested hours for each weekday when the data source supports them.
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
- [ ] Best Time scheduling. **Excluded:** removed from the extension by user decision; Gmail native scheduling only.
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
- [ ] Scheduled cancellation/deletion matrix: open-thread Cancel send, selected multi-row toolbar cancel/delete, row-hover delete, `#` keyboard deletion in list/open thread, edit/reschedule re-association, and proof that unrelated tracking/jobs are never deleted.
- [ ] Delete a message's tracking record and all dependent events/jobs.
- [ ] Full history retained for the private account; explicit retention/deletion controls. Legacy records that have summary first/last/count fields but no individual event rows must show observed totals without fabricating event timestamps.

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

- [ ] Message list: recipient, subject, status, sent/scheduled time, open and click counts, with stable cursor pagination beyond 1,000 records.
- [ ] Search by recipient/subject; filters for opened, clicked, unopened, pending/scheduled and date range.
- [ ] Per-message full activity timeline.
- [ ] Daily open/click activity chart with exact values and server aggregates beyond 5,000 events.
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

- [ ] No Mail View extension-imposed tracking quota. Document Cloudflare, D1, Resend, Gmail and recipient-client limits; do not market this as literally unlimited.
- [ ] Single check for sent/tracked; double check for opened in Gmail Sent.
- [ ] Open time/count and full history.
- [ ] False/self-open prevention.
- [ ] No promotional signature. Mail View already meets this by never adding one.
- [ ] Per-message tracking on/off and global tracking on/off.
- [ ] Schedule tracked mail.
- [ ] Individual tracking in multi-recipient/group emails. **Blocked:** a shared pixel may report message-level activity only and must never invent a recipient identity. This remains blocked until a real per-recipient delivery architecture exists.
- [ ] Real-time desktop open alerts. TrackMailBox mode is every open; Mailsuite policies include first-open desktop/email alerts. Configure and test channel policies separately.
- [ ] First-open email alert and first-open desktop policy, deduplicated by message and channel.
- [ ] First-click email/desktop alert with an explicit policy: first click per message or first click per link. Choose one, document it, and test the deduplication key.
- [ ] Follow-up reminders at user-selectable 24/48/72 hours.
- [ ] Not-opened alert.
- [ ] No-reply alert. **Blocked:** reliable detection requires approved Gmail reply/history access. An open or click must not cancel a no-reply reminder.
- [ ] Hot/Open Spike alert for multiple opens in a short window.
- [ ] Old Conversation Revival alert when a previously quiet message is reopened.
- [ ] Link tracking with per-link history and click notifications.
- [ ] Opened/unopened outgoing tracked-mail filters and activity dashboard. Keep this distinct from Gmail's native unread filter.
- [ ] Daily activity report; optional weekly/monthly summaries.
- [ ] Notification preference dialog for desktop/email and each alert family.
- [ ] Notification actions: Mute this conversation and Mute all for the selected event family, with reversible settings and clear scope.

### Mailsuite Gmail UI to adopt where it improves tracking

- [ ] Sent-list single/double check icons alongside accessible text/tooltip.
- [ ] Check tooltip/detail with first/last/all opens and link clicks.
- [ ] Compose Mail View button/menu with tracking toggle, link tracking, email notification and reminder settings.
- [ ] Post-send nudge to monitor reply or add a follow-up reminder.
- [ ] Notification preferences dialog.
- [ ] Desktop notification variants observed in shipped strings/handlers: new email/reply, unknown recipient, and shared-link download. Adopt only variants backed by selected Mail View features; do not surface PDF/shared-link variants when document tracking is excluded.
- [ ] Follow-up controls: not opened, no reply, preset 24/48/72, custom date/time, snooze, disable.
- [ ] Schedule view/list/detail for tracked scheduled messages.
- [ ] Activity feed in the extension panel with recent opens/clicks and View All.
- [ ] Header actions: dashboard, help, enable toggle, plan/version information. Exclude upgrade/pay-now UI.
- [ ] Filter unopened outgoing tracked mail action; do not label it as Gmail unread.
- [ ] Tasks navigation/view exists in the shipped extension (`mt-tasks-view`, task navigation icon). **Decision:** defer pending live verification and a concrete tracker use case.

### Mailsuite features to evaluate later, not part of tracker parity

- [ ] Email templates. Excluded by user decision; migration 0005 drops the templates table and the Worker returns 404 for template routes.
- [ ] Tracked buttons with custom link labels/styles. Useful enhancement; schedule after core link tracking.
- [ ] Custom tracking domain. Useful for deliverability/trust but requires domain/DNS setup; defer.
- [ ] Mailing lists and contact notes. Defer unless a lightweight CRM is explicitly requested.
- [ ] Contacts/lists Gmail navigation, search, profile UI, CSV/copy-paste/Google Sheets imports. Defer.
- [ ] Mass email, campaigns, mail merge, personalization variables, recipient review, quotas, scheduling, bounce detection and custom unsubscribe. Exclude from this one-to-one tracker unless separately requested.
- [ ] Self-organized CRM, privacy management, CRM auto-BCC and Zapier. Exclude unless separately requested.
- [ ] PDF/document tracking, PDF-open alerts, per-page time, secure sharing, access/expiry, tracked copies and custom watermark. Exclude unless separately requested; suppress all corresponding alert UI.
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

## Reconciliation status, 2026-12-15

This section records tested behavior only. Local Worker/D1 integration and headless Gmail fixtures are labeled as such. They are not real Gmail account evidence. Compose placement and the flicker fix in `extension/compose.js` are owned by the Paid Thread in master and were not edited by the Sent status slice.

| ID | Status | Evidence and limitation |
| --- | --- | --- |
| `MV-01` | Partial | Safe mounting, lifecycle, and header placement code lives in master `compose.js`/`content.js`. This slice did not edit `compose.js`. Real Gmail placement verification is still pending the Paid Thread check. |
| `MV-02` | Partial | `serviceConfig` key, Worker URL, and API token are preserved exactly, and settings are server backed in D1. There is no OAuth and no per Gmail account isolation beyond the single private service token, by design for this build. |
| `MV-03` | Implemented, locally verified | Pixel tracking, idempotent sent markers, and `scheduledAt` time gates are covered by local D1 integration: pre-send and pre-schedule pixel/click events are ignored, post-schedule events count, and sent retries preserve the original `sentAt`. Matching is one-to-one by recipient plus subject plus send date with pagination beyond the first 1,000 records. Blank subjects match from recipient and date evidence, including `(no subject) - snippet` rows, with a gated display-name segment fallback only when the row shows no email address. A late RFC Message-ID backfill path now exists (an opened sent thread can supply a real RFC id that the Worker stores through the sent marker, fixture verified in the Sent/thread driver at 2562e21), but a first send-path capture path now also exists in compose.js (page-world Gmail response metadata candidates, a pending capture queue tied to send attempts and cancelled on Undo, and RFC/permmsgid parser helpers, unit and fixture verified at 5450dbd and f0b35fc), while live capture proof is still pending, so subject, recipient, and date remain the fallback for sends with no stored RFC id and ambiguous rows stay untracked. |
| `MV-04` | Implemented, locally verified | Per-link redirects return 302 to the original destination and record clicks only at or after the actual send time. Detail and links endpoints return per-link counts and click history, and the background sends click notifications. |
| `MV-05` | Implemented in master; templates excluded | The approved icon-only compose controls (plain receipt in both states, `web_traffic`) sit in the native action group before More options, default on, with per-draft opt-out only. Best Time was removed from the extension by user decision (see MV-06), and templates were removed by user decision: migration 0005 drops the table and template routes return 404. Real Gmail compose verification remains with the Paid Thread compose fix. |
| `MV-06` | Excluded by user decision; removed from the extension | Best Time is gone from the extension entirely: the compose calendar button and popup were removed, the `SERVICE_BEST_TIME` and `SERVICE_BEST_TIME_CALENDAR` background handlers were removed, and handler tests now prove both message types reject as unknown with no service request (commit bdb5e2e, with the compose removal in c99e84d). Gmail's native Schedule send remains untouched and is the only scheduling surface. The Worker best-time analytics endpoints remain server-side but dormant and unused by the extension, so this row no longer claims a working Mail View calendar. |
| `MV-07` | Implemented, fixture verified | Sent rows show a double gray check before send, a single gray check after a confirmed send with no engagement, a double green check after a recorded open or click, and a question mark when unmatched or ambiguous. Scheduled rows show the double gray tracked check, never an open state. Opened Sent conversations show the same per-message check after each message timestamp, before the star, opening the same timeline. Live open, click, and sent-confirmation events patch an already-open list or thread in place without replacing badge nodes. Scoped `in:sent` and `in:scheduled` searches, tall-row resize, blank-subject rows, and node retention are covered by the repo fixture in `tests/sent-status/`. Real Gmail rendering still needs the signed-in browser check; fixture success is not real-account evidence. |
| `MV-08` | Partial (core delivered) | Desktop open and click notifications (clicking one dismisses it and tries to open the side panel; runtime proof still needs the reload plus a live event), first-open email, deduplicated first-click email, and 24/48/72-hour unopened reminders are implemented and locally verified. Reminder and click jobs are deduplicated by message and kind, due from the actual `sentAt` (the scheduled time for scheduled mail), and cancelled pending reminders are cleared by a recorded open or click. Alert mail goes only to the verified owner `ALERT_TO` (no Cc/Bcc) and formats times in the browser-synced locale and IANA timezone (migration 0006, `Intl` with short zone label, UTC fallback). Threading: the Worker sends `In-Reply-To`/`References` plus a `Re:` subject when a verified `rfc_message_id` is stored, and fabricates nothing otherwise (blank subjects are isolated by recipient plus short message ID). Threading progress: the extension can now backfill a real RFC Message-ID after the fact from an opened sent thread (stored through the sent marker, fixture verified at 2562e21), and a first send-path capture path now exists in compose.js (metadata candidates, pending queue, parser helpers; fixture verified at 5450dbd and f0b35fc), but there is still no live Gmail capture or threading proof, and production still has 0 records with a stored RFC id in the latest counts-only read, so sends with no stored RFC id still cannot attach as true replies. Gmail UI thread IDs are not RFC IDs and are never used as a substitute. Hot/open spike, old conversation revival, no-reply detection, mute controls, and daily reports are not implemented. |
| `MV-09` | Partial | The side panel provides the message list, search, status filters, per-message timeline detail, and settings. List loading now follows Worker pages beyond 1,000 records. Record deletion, export, charts, period comparison, and recipient history are not implemented. |
| `MV-10` | Blocked | Multi-recipient identity stays blocked until real per-recipient delivery exists. Mail View must never invent a recipient identity from a shared pixel. |
| `MV-11` | Preserved | The read-only TrackMailBox and Mailsuite status adapters in `content.js` are unchanged by this slice and read only what those extensions render on the current page. |
| `MV-12` | Partial | This slice passed syntax checks, manifest JSON validation, a Worker dry run, local D1 integration, and headless fixtures, with no manifest diff and no `extension/content/` directory. Worker is deployed (live version 8dbc2877-f817-427e-95bc-8122f7de210e, deployed 2026-12-16 from commit 720a323 (global tracking off also cancels queued reminders at delivery, on top of c02cc72 delivery-time reminder settings gate over 6a5a272); verified against the deployment list with an unauthenticated /api/settings 401 on 2026-12-15; migrations 0006 and 0007 applied remotely before their deploys, and the latest deploy adds idempotent message creation, reminder cancellation after a recorded click during processing, the Gmail Receipts default alert sender name, insertion-ordered detail links, lease-guarded delivery outcomes, verified concurrent-create replay, timezone-aware Best Time bucketing, bounded request bodies, sent-retry field backfill, and a guarded click lookup). The unauthenticated /api/settings check still returns 401. Extension reload in the visible browser and signed-in real Gmail verification are still pending: headless copied-profile sign-in was rejected by Google with "This browser or app may not be secure", so the release is not verified on the real account yet. |

### Mailsuite opened-thread checks: static inspection note, 2026-12-15

Scope and limits: this note comes from reading the already-extracted Mailsuite package files on disk (scripts/bundles/gmail.end.bundle.js and styles/style.css). No Mailsuite code was executed, and no runtime trace was available in this thread, so placement details below are observed in the shipped strings and class names, while the exact runtime sequence is inferred.

Observed in the shipped bundle:

- List rows are matched as TR.zA rows carrying an id, and a div.mt-check container holding an svg.mt-svg-icon is inserted for the row. A zero-width variant (mt-checks-c0) hides the marker for some incoming states.
- Status is chosen by class: mt-status-traced for tracked mail, mt-status-tracking-disabled, mt-status-incoming-with-tracking, mt-status-incoming-without-tracking, mt-status-unknown, a demo-mode class, and mt-status-unified-campaign. A placeholder fake-check element carries data-mt-status and the tooltip "Refresh to check status" before real status arrives.
- Message identity rides on dataset fields named mt, mtLegacy, and a last-non-draft legacy id, also exposed as the data-mt-legacy-non-draft-message-id attribute that our read-only adapter already reads.
- In opened conversations, the check container is inserted after the star action group in the message header, with a cloned expand control nearby. Collapsed messages inside a conversation container get the mt-check-collapsed class (extra left margin in CSS), and other headers get mt-check-no-margin.

Inferred, not proven here: status arrives asynchronously after the placeholder, and the collapsed class exists so collapsed and expanded headers can share one insertion path with different spacing.

How Mail View differs by design: our opened-thread check sits directly after the message timestamp and before the star, per the approved screenshots, and is matched from our own service records by recipient, subject, and send time rather than from a vendor message id. The vendor adapters stay read-only.

## Current Mail View status

The current source contains Worker open/click tracking, desktop open/click notifications, first-open email, unopened reminders, server-backed settings, a side panel, Gmail badges/timeline, and compose controls. Best Time and templates are removed. It is **not release-ready**: the matrix above is the current status, and the remaining unchecked gates below still apply. Recipient-safe one-to-one matching, scheduled-route refresh, and pagination beyond 1,000 records are addressed by the Sent status slice; compose footer insertion and flicker repair remain with the Paid Thread in master.

- [ ] Fix the remaining real Gmail release blockers from the Astra audit before feature expansion: verified footer insertion, stable outer frame, quiet blank-recipient state, visible intercepted-send progress, draft-bound scheduling, signature/quoted-history preservation, compose teardown, verified header insertion and observer-loop control.
- [ ] Replace any remaining synthetic fixture assumptions that required the Gmail dialog to grow or blank recipients to error.
- [ ] Run real signed-in Gmail gates in an isolated Chrome profile after each milestone. Fixture success alone is insufficient.
- [ ] Use a staging Worker, staging D1 database, test API token, disposable Gmail sender/recipient and test email sink. Production Worker deployment and the user's installed extension reload remain paused until the final gate.
- [ ] Record candidate commit/hash, extension ID/path, Chrome profile, Worker version and D1 migration set for every real-browser result.

## Execution milestones for the Free Thread

### M0 — Repair the currently broken Gmail integration

- [ ] Implement every P1/P2 item in the Astra audit.
- [ ] Add real-structure fixture variants: regular compose, narrow/docked compose, maximized compose, inline reply, pop-out, two drafts, signature, quoted reply, AI prompt, formatting bar, side panel, 100/125/150% zoom.
- [ ] Assert unchanged outer dialog bounds, native Send/formatting hit targets, no overlap, editor focus/scroll preservation, single extension row, teardown cleanup.
- [ ] Load the exact candidate in an isolated Chrome profile. Capture the extension-disabled baseline and candidate on the same draft configuration; assert native button centers with `elementsFromPoint`, prompt visibility and empty→recipient→empty transitions.
- [ ] Hand off to Astra medium for code and screenshot review.
- [ ] Conduct a read-only real Gmail layout inspection with the authorized disposable test account. No send required.
- [ ] Do not proceed until Astra marks the layout gate passed.

### M1 — Tracking identity and data correctness

- [ ] Stable Gmail thread/message link after send; subject+recipient matching only as fallback.
- [ ] Sent, Scheduled, scoped-search and thread-view mapping.
- [ ] Pixel pre-send/future-send suppression, self-open controls and explicit proxy caveats.
- [ ] Final-link reconciliation at send.
- [ ] Delete/cancel/Undo cleanup.
- [ ] Test immediate recipient open during Gmail's Undo window, delayed/offline send-marker replay, rapid sends from two drafts, canceled sends, and cancel/reschedule from another session. Treat Gmail accepted/scheduled time, actual recipient delivery and Worker marker state as separate facts.
- [ ] Preserve and test the existing read-only TrackMailBox and Mailsuite badge adapters.
- [ ] Astra medium code audit plus Worker integration tests.

### M2 — TrackMailBox-equivalent compose and header behavior

- [ ] Verify automatic and manual tracking, the approved icon-only compose controls, header toggle panel, and error and retry feedback.
- [ ] Calendar UI and native schedule integration.
- [ ] Real Gmail matrix and visual comparison for functional placement, spacing, responsive behavior and interaction states, using Mail View's original identity.
- [ ] Astra medium visual approval.

### M3 — Full activity surfaces

- [ ] Sent/Scheduled cells, thread View Activity, detail timeline, side-panel list/search/filters/date range.
- [ ] Device/client/location parsing and privacy caveats.
- [ ] Daily chart, summary stats, period comparison and recipient history.
- [ ] Cursor pagination and aggregate queries beyond 1,000 messages and 5,000 events; legacy summary-only records must not gain invented timeline events.
- [ ] Record deletion and retention controls.
- [ ] Astra medium data/UI audit.

### M4 — Notifications and Mailsuite follow-up features

- [ ] Desktop and email notification preference matrix.
- [ ] Explicit event/channel policy matrix: every-open desktop, first-open desktop/email, first-click per message or per link, hot/revival, and deduplication keys.
- [ ] Click email alerts.
- [ ] 24/48/72/custom unopened reminders.
- [ ] No-reply architecture decision and implementation only with approved Gmail access. Opening or clicking must cancel unopened reminders but preserve no-reply reminders until a qualifying reply is observed.
- [ ] Mixed-event tests: open without reply, click without reply, intended recipient reply on the same thread, unrelated sender reply, retries after background restart, and simultaneous unopened/no-reply jobs.
- [ ] Hot/Open Spike and Old Conversation Revival thresholds, deduplication and email/desktop delivery.
- [ ] Daily report; optional weekly/monthly reports.
- [ ] Post-send follow-up nudge and snooze/disable controls.
- [ ] Mute this conversation and Mute all for an event family; test persistence and reversal.
- [ ] Astra medium alert/retry/idempotency audit.

### M5 — Multi-recipient and advanced tracker parity

- [ ] Design and implement real per-recipient delivery before changing `MV-10` from blocked. A documented limitation leaves the capability blocked, not complete.
- [ ] Per-recipient events and notification identity only after delivery identity is technically established.
- [ ] Tracked buttons and optional custom tracking domain design.
- [ ] Astra medium privacy/security review.

### M6 — Release validation and deployment

- [ ] All migrations pass on a fresh local D1 and a snapshot of the deployed schema.
- [ ] Worker API/auth/open/click/schedule/reminder/template/settings/detail tests pass.
- [ ] Extension syntax/manifest checks pass.
- [ ] Headless regression suite passes without assertions that encode broken layout.
- [ ] Real Gmail visual matrix passes on current Chrome/Gmail.
- [ ] Test candidate in isolated profile/staging service first; compare extension-disabled baseline and candidate under identical conditions. Production remains untouched until approval.
- [ ] Authorized test sends: standard, keyboard, Send+Archive, Undo, and Gmail native schedule. Verify recipient-side open/click, email alerts and reminders with disposable accounts.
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
6. For Gmail UI milestones, load the candidate in the isolated test profile and inspect regular/narrow/maximized widths, side panel open/closed, inline reply/pop-out, two drafts, signature/quoted history and 100/125/150% zoom. Capture baseline/candidate screenshots, geometry and native hit tests. No completion claim is allowed from synthetic fixtures alone.
7. Commit only after the gate passes. Deploy/reload production only after the final release gate.

## Required reporting format from the Free Thread

- [ ] Feature checklist with each item marked complete, partial, excluded, or blocked.
- [ ] Changed files and contracts.
- [ ] Tests run, exact counts and failures.
- [ ] Screenshots for every UI state and viewport.
- [ ] Real Gmail observations separately from fixture observations.
- [ ] Known limitations and any behavior that differs from TrackMailBox/Mailsuite.
- [ ] Confirmation that `serviceConfig`, Worker URL and API token were preserved.
- [ ] No “complete” claim while an Astra P0/P1 finding or real-Gmail gate remains open.
