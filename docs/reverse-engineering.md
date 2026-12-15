# Installed extension findings

These findings come from static inspection of the installed Chrome extension files in the **Professional** profile. No Gmail message or live extension session was inspected. They explain the two read-only status adapters in Mail View. The selectors are private DOM details and can change with extension or Gmail updates.

## TrackMailBox 1.2.5

- Manifest V3 injects scripts into Gmail. It declares an action popup and no Chrome side panel or `externally_connectable` bridge.
- The Sent list includes `.email-tracker-status-cell .nomos-status-badge`. The badge's classes and text distinguish `opened`, `clicked`, `unopened`, and `untracked`. A `data-tracking-id` attribute links tracked rows to TrackMailBox's own service.
- Its socket client updates those badges from `tracking:event` messages. Its service worker sends desktop open and click notifications. The installed package has no sender email-on-open feature or 24/48/72-hour reminder scheduler.
- The compose integration creates a service record before Gmail sends and inserts a one-pixel background image. Its service and authentication state belong to TrackMailBox, so this project reads the displayed status only.

REA artifact evidence: `ev_750ab28f98431d6e4ab36a7c6607527e11bcd9201871a8a752c6f1da5bea5a99`.

## Mailtrack by Mailsuite 12.107.1

- Manifest V3 injects scripts and CSS into Gmail. It declares an action popup and no Chrome side panel or `externally_connectable` bridge.
- Sent rows receive a `.mt-check` element. `data-mt-status=1` represents tracked/sent with a single check; values `2` and `3` represent opened with a double check. This is the visual state Mail View mirrors.
- The Gmail bundle contains a path that appends a promotional signature node to the compose body when account settings call for it. The extension's remove-signature control calls a private Mailsuite setting endpoint. Mail View does not invoke that endpoint or alter Mailsuite's send flow.

REA artifact evidence: `ev_eae9b03d856c66f1044e041a343a0cd9009391137cc530120f0bc2c31e2a65ab`. The semantic analysis of several large Mailsuite bundles had partial coverage after reaching heap limits; the specific selectors and signature path were corroborated from the shipped files.

## Implementation boundary

Mail View reads these status elements from Gmail's shared DOM for the current Sent page. It does not read either extension's private storage, call their private APIs, or include their code and artwork. Its own tracking service handles new messages, live browser events, and email alerts independently. A row without a rendered vendor badge cannot be reliably reconstructed from vendor data by this adapter.
