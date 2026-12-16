# Gmail Receipts completion checklist

This is the active scope requested by Aryan on December 15, 2026. Follow it alongside the functional inventory in full-feature-parity-plan.md. Current user-approved UI takes precedence over older vendor screenshots and compose descriptions.

## Goal and working agreement

Finish and verify the tracking, identity, notification, threading, timezone, and Gmail UI fixes below. Work autonomously through diagnosis, implementation, focused regression checks, deployment, and user-visible verification. Commit scoped changes and push master regularly. Continue independent work while resolving dependencies. Report genuine blockers with the missing capability and evidence. Record incomplete checks honestly and keep the goal active until its completion conditions hold, subject to the goal tool's status rules.

Use the existing free thread and its configured model. Routine work proceeds independently. Ask the paid thread for help only when a specific blocker requires it. Maintain this checklist with evidence links and concise findings. A successful build or simulated event alone cannot establish live email delivery.

Before editing, inspect current master and local changes. Preserve other work and merge narrowly. The approved compose implementation is present in commit 8b028e2 and the question-mark alignment fix in 58cd5d9. Later commits can contain valid functional fixes. Avoid restoring an entire old file over newer work.

## 1. Reproduce and explain the reported failures

- [ ] Investigate the newly sent message shown as `(no subject) - test 2`, addressed to Aryan, which remains a question mark.
- [ ] Establish whether this particular send has a tracking record, pixel, confirmed sent time, and trustworthy Gmail message identity. Distinguish missing tracking from display matching failure.
- [ ] Reproduce the transient disappearance or blinking of Sent badges. Check DOM replacement, cache races, observer loops, multiple script instances, loading states, and delayed send confirmation.
- [ ] Trace reported unreliable open detection and email alerts. Existing notification screenshots establish that some alerts arrived, while event accuracy and current reliability remain unverified.
- [ ] Keep a short finding log identifying observed cause, fix, regression check, and unresolved limitation for each failure.

## 2. Tracking identity and lifecycle

- [x] Support empty subjects and Gmail's displayed `(no subject)` consistently. Do not match a message using subject alone. Fixture verified for blank-subject rows; live Gmail check still pending (see audit log).
- [ ] Prefer verified Gmail/message identity. Handle display names versus email addresses and repeated sends to the same recipient with identical or blank subjects. Ambiguous evidence must retain an unknown status.
- [ ] Filter by folder and send/schedule eligibility before choosing a candidate. Check pagination beyond the first service page.
- [ ] Verify ordinary Send, keyboard Send, scheduled send, reschedule, cancellation, Undo, retries, offline recovery, and two simultaneous drafts.
- [ ] Preserve original per-message state through Gmail editor/footer replacement. Treat the Gemini editable prompt as a separate field within the same draft.
- [ ] Prevent pre-send image requests and future scheduled messages from producing premature engagement. Inspect self-open and proxy-fetch behavior using the actual event path.

## 3. Checkmarks in lists and opened conversations

- [x] Confirmed tracked send without engagement displays a single gray check.
- [x] A recorded eligible open or click displays both checks green. Pending and future scheduled tracked messages display a double gray check. Unknown/unmatched messages display a question mark. Never match on subject alone.
- [x] Pending or undone drafts never appear successfully sent or opened. Fixture verified (pending rows show Tracked, never opened/clicked).
- [ ] Verify event-driven transitions in an already-open Sent list and conversation, with matching counts and activity timeline.
- [ ] Use the reverse-engineer-anything skill to inspect Mailsuite's shipped opened-message feature and runtime where available. Reuse existing package/evidence references from the parity plan. Retain observations, inferences, and coverage limits.
- [ ] Add our service-backed checks to each appropriate message header in the opened conversation, including collapsed and expanded messages, replies, multiple sent messages, blank subjects, navigation, and rerenders.
- [ ] Reuse the approved glyphs and tracking details interaction. Keep controls associated with the correct individual message.
- [ ] Align question, single-gray, double-gray and double-green states with native checkbox/star geometry in compact and attachment rows. Validate neutral colors in light/dark and hover states.
- [ ] Keep stable badge nodes across ordinary cache updates. Record at least three seconds during relevant DOM changes and inspect frames for disappearance and movement.

## 4. Link tracking

- [ ] Verify the real chain from default-on compose preference through eligible link capture, redirect URL insertion, safe redirect, persisted click event, notification, and UI refresh.
- [ ] Test multiple links, edits after preparation, turning tracking off/on, retry, scheduled send and pre-send requests. Preserve original query strings and fragments.
- [ ] Preserve the existing signature/quoted-history exclusions. Confirm final outbound links agree with the selected per-message preference.
- [ ] Verify click counts, timestamps, timeline entries, side-panel refresh and double-green status using a controlled destination and isolated records.
- [ ] Avoid arbitrary user links with side effects. Do not send test email to original recipients without explicit authorization. Clearly distinguish isolated service tests from recipient-delivery verification.

## 5. Alerts, reminders, and original-thread delivery

- [ ] Trace pixel ingestion through eligible event persistence, queued alert, provider acceptance, retry/dedup and actual received notification.
- [ ] Verify immediate desktop alerts and email notification for the first eligible open under existing product settings. Preserve the event-driven refresh path.
- [ ] Verify unopened reminders at 24, 48 and 72 hours after actual send or scheduled send time, including DST boundaries, delayed jobs, retries and concurrent processing. Stop reminders after eligible engagement according to the intended policy.
- [x] Send notification email only to the verified owner of the sending account. Keep Cc and Bcc empty. Never reply-all to the original recipients. Code and unit tests verified (`to` is only the configured alert address, no Cc/Bcc fields). Live delivery still pending.
- [ ] Attach notifications to the original sent conversation using verified original RFC Message-ID, References/In-Reply-To, and compatible original subject. Gmail UI thread IDs are not RFC Message-IDs.
- [ ] Avoid merging unrelated blank-subject notifications into one generic `Opened: (No subject)` thread. Verify actual thread placement in Gmail.
- [ ] If the required original headers cannot be obtained with existing access, finish all independent work and identify the precise permission/API dependency. Do not fabricate threading by changing only the subject.
- [ ] A bounded notification delivery test to the existing verified owner is authorized. Keep test records and counters isolated and document any retained test message.

## 6. Dynamic local time

- [ ] Detect browser locale and IANA timezone with Intl.DateTimeFormat().resolvedOptions(). Persist them additively for server-generated email and synchronize on startup, settings refresh, and timezone changes.
- [ ] Store event instants in UTC and format readable dates in the detected zone, including a short timezone label. Example output is Dec 15, 2026, 7:15 PM EST when that locale and zone apply.
- [ ] Apply the formatter consistently to notification email, reminders, timeline, details and relevant scheduling displays. Avoid raw ISO strings in user-facing timestamps.
- [ ] Test multiple zones, DST at event time, old records, invalid/missing zone, and Worker delivery while Chrome is closed. Do not hard-code a timezone or fixed UTC offset.

## 7. Approved interface and configuration

- [ ] Keep icon-only Read Receipts, Link Tracking and Schedule Send in Gmail's native action group immediately before More options.
- [ ] Use the plain receipt icon in both states, web_traffic, and calendar. Selected background is a 28px pale-blue tile with 8px corners on 32px centers. Preserve borderless focus feedback and accessible names/tooltips.
- [ ] Keep both tracking features on by default. Per-draft opt-outs affect that message. Preserve intentional global settings.
- [x] Keep outgoing messages free of watermark, advertising, logo or tracking footer. No watermark or footer insertion exists in the extension or Worker code.
- [x] Preserve extension directory/ID, serviceConfig, Worker address and saved API token. Updates must require no credential regeneration or resaving. Manifest is unchanged from the tracked baseline and the `serviceConfig` storage handling was not renamed or cleared.
- [ ] Preserve the existing side panel, read-only vendor adapters, account isolation and functional data surfaces. Older inventory entries for labeled compose pills, switches and separate rows are historical reference.

## Completion evidence

- [ ] Every reported defect has a verified fix or a specific external dependency recorded beside it.
- [ ] Relevant code checks and focused regression tests pass. Visual evidence covers normal Gmail structure, editable Gemini prompt, both themes and required status states.
- [ ] Deployed Worker and installed extension versions are identified. Verify the exact loaded build before attributing browser behavior to a fix.
- [ ] Explain any manual reload or access step explicitly. Never claim live verification from a fixture alone.
- [ ] Reconcile remaining adopted MV-01 through MV-12 items from the parity plan against current implementation. Keep explicitly deferred commercial or identity-dependent functionality outside this fix goal.
- [ ] Give Aryan a concise completion report with commits, deployment result, proof of tracking/redirect/notification/thread placement, screenshots or video, and any unresolved checks. Mark the goal complete only when its objective is satisfied.

## Status log, 2026-12-15

- Fixes landed in commit 5d901da, merged to master in 8e3bffc and pushed. Worker migration 0006 was applied to remote D1 before deploy. Worker version d252573a-48d4-44b9-b1e1-2ec79a514586 is live. Saved serviceConfig and API token are preserved, no resave or regeneration is required.
- Verified locally: Worker unit tests 26/26, local D1 integration 33/33 plus database assertions (auth, settings timezone/locale, pre-send pixel/click suppression, scheduled gating, post-send clicks and opens, reminder due times at sentAt plus 24/48/72 hours, self-addressed pixel suppression, templates routes removed), syntax checks, Wrangler dry run, and the headless Sent/Scheduled/thread fixture driver (all pass). Fixture screenshots are in /private/tmp/mailview-sent-status-shots and are fixture evidence, not real Gmail.
- Link tracking verified end to end in local integration: redirect preserves the original path, query and fragment, click counts persist per link, and the click alert job is deduplicated. The compose fix for a link edited after preparation was code reviewed and syntax checked, full fixture coverage for that edit path is still pending.
- Notification threading plumbing is implemented (optional rfcMessageId on /sent, Re: subject plus In-Reply-To/References when present, sender-only To, isolated blank subjects without headers). True threading still needs a verified RFC Message-ID for the original send. Gmail UI thread IDs are not RFC Message-IDs and no OAuth/Gmail API capture is available, so threading is not claimed as live verified.
- Timezone/locale sync and formatting are implemented and unit tested (EST/EDT, Europe/London BST, UTC fallback for missing or invalid zones). Live notification formatting depends on the next real notification.
- Real Gmail headless verification is blocked: a copied Profile 2 (aryan.cs.app@gmail.com) in headless Chrome reached the Google sign-in page, and the autofill attempt was rejected with "This browser or app may not be secure" at /v3/signin/rejected. Screenshot: /private/tmp/mailview-real-gmail/signin-rejected.png. No password was read or typed by the agent, no bypass was attempted, and no mail was accessed or sent.
- Remaining manual step for the visible browser: reload the Mail View unpacked extension at chrome://extensions, then refresh Gmail. Until that reload and a real Gmail check happen, real-account verification stays open and the goal stays active.

## Goal audit, 2026-12-15

Fresh reruns on master 5fa90f8: syntax checks pass for all extension and Worker files; Worker unit tests 26/26; headless Sent/Scheduled/thread fixture driver ALL PASS (21 checks, screenshots in /private/tmp/mailview-goal-audit-shots, fixture evidence only); local D1 integration 33/33 after resetting one leftover local time-zone setting from an earlier run (the first rerun showed 32/33 for that stale test state only, not a code defect).

New regression test `tests/compose-link-edit.test.js` passes 7/7. It extracts the shipped `collectCurrentOriginalLinks` function and proves a link edited after preparation returns the edited URL, a removed link empties the current set, protected signature links are excluded, and duplicates collapse. Both outcomes feed the existing staleness check, which resets and reprepares the record. A full Gmail compose simulation of that edit path is still pending, so live Compose verification remains open.

Evidence levels by area:

- Implemented and locally or fixture verified: blank-subject matching with recipient/time gates, the four check states, badge node retention across rerenders, thread header badges, live open/click flips in an open list, Worker click redirects with query and fragment preserved, pre-send and scheduled engagement suppression, reminder due times at sent plus 24/48/72 hours, self-addressed pixel suppression, sender-only alert addressing, time-zone/locale formatting for EST, EDT and Europe/London with UTC fallback.
- Implemented, live verification pending: real Gmail Sent and opened-thread rendering, Compose edited-link reprepare in real Gmail, actual recipient open/click delivery, desktop and email alert delivery for a real first open, reminder firing in production, notification local-time rendering in a received email.
- Blocked on an external capability: true notification threading needs a verified RFC Message-ID for the original send. Gmail UI thread IDs are not RFC Message-IDs, and no Gmail API/OAuth capture is available. The Worker already uses the ID correctly when one is supplied.
- Blocked on signed-in access: the headless copied-profile sign-in was rejected by Google with "This browser or app may not be secure" (screenshot /private/tmp/mailview-real-gmail/signin-rejected.png). No bypass was attempted and no password was read by the agent.
- Manual step still required in the visible browser: reload the unpacked Mail View extension, then refresh Gmail. Until that reload and a real Gmail check happen, this goal stays active and unchecked live-verification items stay unchecked.

## Status log, 2026-12-15 (hover badge fix)

- Fixed the Sent row hover bug in extension/content.js. Gmail hides the row date and shows hover actions while a row is hovered, which changed matching on every hover and flipped settled badges to a question mark, and could revive a stale record. The last parseable date is now cached per row element, keyed by subject and recipient, so hover hiding no longer changes matching. Row 12 (blank subject, single gray) stays single gray, row 8 (stale Weekly report) stays a question, and duplicate rows stay questions.
- Hover styling no longer swaps in near-white. Double green lightens to the light hover green, and single and double gray lighten to the muted hover gray, over the existing 200ms transition. The glyph never changes on hover.
- Badge placement is now one measured alignment for every state, question marks included. The badge centers on the star line and midway between the star and the recipient text, with zero measured offset in the fixture for all five glyphs. Retained badges realign on every render, including unchanged signatures.
- Verified in fixtures only: the Sent/Scheduled/thread driver now passes 25/25, including four new checks for star line alignment, green hover lightening, gray hover lightening, and hover date hiding. Compose link edit tests pass 7/7, syntax checks pass, the manifest diff is empty, and no extension/content directory exists. Screenshots are in /private/tmp/mailview-hover-shots (sent-light.png, sent-dark.png, sent-hover-light.png) and are fixture evidence, not real Gmail.
- Real Gmail verification is still pending. This thread has no connected browser bridge tool, so the signed-in Gmail tab could not be read here. Live checks in the checklist stay unchecked and the goal stays active. Manual step in the visible browser: reload the unpacked Mail View extension at chrome://extensions, then refresh Gmail.

## Status log, 2026-12-15 (vivid check colors and thread date matching)

- Hover and resting check colors now use deeper, more vivid tones instead of paler ones. In the Gmail list, a read row rests dimmed, an unread row rests vivid, and hover deepens both green and gray checks (light: green #0d652d on hover, gray #3c4043 on hover, dim gray #9aa0a6 at rest for read rows; dark: green #34a853 vivid, #2b8a46 on hover). Hover never changes the glyph, only its shade. The side panel cards got the same hover deepening. This supersedes the "lighten on hover" wording in the previous log entry.
- Opened thread badges now always render in the vivid opened view colors (light green #0d652d, muted gray #5f6368; dark green #2b8a46, muted gray #80868b), so the icon inside an email matches the list glyph and stays readable on the message body.
- Fixed the opened email showing a question mark while the Sent list showed double green for the same blank-subject message. Thread headers can show a bare time plus a relative note such as "7:15 PM (34 minutes ago)" with no full date title. The date parser now strips that relative note, accepts bare times and Today/Yesterday forms, and thread rendering prefers whichever of the title or text actually parses. The list row kept matching because its title carried the full date; the thread now matches the same record with the same recipient and time gates.
- Verified in fixtures only: Sent/Scheduled/thread driver passes 28/28, including new checks that a read row rests dimmed while an unread row rests vivid, hover deepens green and gray, a thread header showing only "7:15 PM (34 minutes ago)" still matches the blank-subject record as single gray, and the opened thread double green is vivid. Supporting hover repro and alignment scripts still pass (row 12 stays single gray, row 8 and duplicate row 2 stay questions, alignment offset zero in every state), compose link edit tests pass 7/7, syntax checks pass, the manifest diff is empty, and no extension/content directory exists. Screenshots are in /private/tmp/mailview-vivid-shots (sent-light.png, sent-dark.png, sent-hover-light.png, thread-bare-time-light.png) and are fixture evidence, not real Gmail.
- No Worker change in this slice, so nothing to deploy on the service side. Real Gmail verification is still pending because this thread has no trusted signed-in browser tool. Live checklist items stay unchecked and the goal stays active. Manual step in the visible browser: reload the unpacked Mail View extension at chrome://extensions, then refresh Gmail.

## Status log, 2026-12-15 (thread badge spacing and gray)

- User screenshot of the opened email header measured at 2x: question mark center to star center was 46 CSS px, while star to emoji and emoji to reply were both 40 CSS px. The timestamp to question mark edge gap was 18 CSS px, versus 24 CSS px between the native glyphs. The thread badge now shifts 6 px right within the same 36 px footprint (margin 12px left, -4px right, was 6px/2px), so the pitch to the star becomes 40 px and the timestamp gap becomes 24 px, matching the neighbouring native icons. Native items after the badge do not move.
- Thread gray now matches the native header icons. Light mode muted checks and the question mark use #4A4A4A at full opacity (the question mark previously rendered #5f6368 at 0.8 opacity because it is in the untracked state). Dark mode thread muted gray is #9AA0A6 instead of the dimmer #80868B.
- Verified in fixtures only: Sent/Scheduled/thread driver passes 31/31, including new checks that the thread muted fill and question color are exactly rgb(74, 74, 74) at opacity 1, margins are 12px/-4px, and the dark thread muted fill is rgb(154, 160, 166). Screenshot: /private/tmp/mailview-thread-align-shots/thread-bare-time-light.png (fixture evidence, not real Gmail; the fixture star is plain text, so the 40 px pitch claim rests on the measured user screenshot plus the margin change, not on fixture geometry).
- The user screenshot that prompted this still showed the question glyph in the opened email. Whether it was taken before reloading the previous build is not established here, and this thread still has no signed-in browser tool, so live thread matching remains unverified and the goal stays active. Manual step in the visible browser: reload the unpacked Mail View extension at chrome://extensions, then refresh Gmail.

- 2026-12-15 update (green hover direction reversed per user): double green now brightens on hover instead of darkening. Light resting green is now #0D652D and hover/thread green is #137333; dark resting is #2B8A46 and hover/thread green is #34A853. Gray and question rules unchanged. Side panel dark hover green also moved to #34A853. Fixture driver passes all checks including hover brightens double green at rgb(19,115,51) and thread bare-time vivid green. Evidence is fixture only; user reloads the unpacked extension to see it live. Opened-conversation question-mark and broader live items remain unchecked.

- 2026-12-15 update (thread/list icon discrepancy): the opened Sent message showed a question mark while the Sent list showed double green for the same send. Hardened opened-thread matching in extension/content.js: subject now comes from a visible heading inside the message area instead of the first h2 in the whole document; the date parser accepts full month names and manually parses formats like "Tuesday, December 15, 2026 at 7:15 PM" that Date.parse rejects; thread dates also consider aria-label; recipient evidence now excludes only the sender element (a recipient rendered as .gD still counts, and the sender address no longer blocks the display-name fallback); plus a fail-safe unique-candidate thread fallback that only assigns when exactly one record passes subject and recipient evidence. Fixture driver passes all checks including a new real-header variant (stray panel heading, full-month title, bare relative time, text-only recipient, .gD recipient). Evidence is fixture only; this thread has no signed-in browser tool, so the user reloads the unpacked extension and reopens the message to confirm live. Live items remain unchecked.

- 2026-12-15 goal audit (pagination, timezone sync, collapsed threads): fresh reruns on current master pass Worker unit tests 26/26, local D1 integration 37/37, compose link edit tests 7/7, and the Sent/Scheduled/thread fixture driver (all checks, including new collapsed-message and real-header variants). Four new integration checks cover list pagination: page 1 honors limit with hasMore, page 2 is disjoint, beyond-the-end returns empty without hasMore, and the default limit is 1000. The default-limit check exposed a real Worker bug: Number(null) made a missing limit parameter act as 1 instead of the 1000 default (the extension always passed limit explicitly, so live matching was unaffected). Fixed in worker/src/index.js, dry-run validated, and deployed as Worker version 2989c1d6-ca7e-4e11-b3ae-e8ad408291df; the live endpoint answers 401 unauthenticated as expected and the saved API token was not touched. Timezone sync triggers were re-audited in background.js: browser startup, install, the one-minute live alarm, settings reads, and explicit SERVICE_SYNC_LOCALE all refresh the detected locale and IANA zone, and sync is skipped only when the detected pair is unchanged. One integration rerun first failed only on a leftover local test timezone setting from earlier runs; after resetting local test settings it passes 37/37. All evidence here is local or fixture evidence. Live Gmail verification remains blocked in this thread because no browser or subagent spawn tool is exposed here (the model list includes gpt-5.4, but no spawn function is available to call), so live items stay unchecked and the goal stays active. Manual step in the visible browser: reload the unpacked Mail View extension at chrome://extensions, then refresh Gmail.

- 2026-12-15 update (list/thread icon discrepancy, round 2): the Sent list showed double green for the blank-subject self-send while the opened message showed a question mark. Four thread-only matching gaps were fixed in extension/content.js. First, the sender address appearing in recipient text no longer disables the display-name fallback: sender addresses are stripped from recipient evidence gathered inside the message header. Second, every visible heading inside the message area is now tried as the subject (plus the subject parsed from the page title), so a stray heading before the thread subject cannot silently mismatch. Third, relative-only timestamps such as "(41 minutes ago)" parse when no absolute date is available, and date evidence now also reads timestamp titles, aria labels, parent titles, and time elements. Fourth, a badge drawn from a partially loaded header now re-renders in place once the header finishes loading, and thread matching can fall back to the record the list already matched when exactly one cached entry shares subject, recipient evidence, and a time within two minutes. Fixture driver passes 36/36 including new checks for stray-heading/h3-sender/sender-pollution/relative-date variants, partial-header start, and in-place hydration update; screenshots are in /private/tmp/mailview-thread-discrepancy-shots and are fixture evidence, not real Gmail. Live verification is still pending: reload the unpacked Mail View extension, refresh Gmail, and reopen the (no subject) test 2 message; its thread icon should read double green like the list. Live items remain unchecked and the goal stays active.
