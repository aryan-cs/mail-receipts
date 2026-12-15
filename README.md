# Mail View

Mail View is a Chrome side panel for Gmail. It shows your own tracked messages and mirrors the open status already visible in Gmail from TrackMailBox and Mailtrack by Mailsuite. For new messages, its **Track opens** control inserts a one-pixel tracking image without a promotional text footer.

The hosted service records image requests, sends an email on the first detected open, and emails reminders if a message is still unopened 24, 48, and 72 hours after Gmail confirms the send. It also pushes open events to Chrome for desktop notifications while the browser is running.

## Set up the free service

Create free Cloudflare and Resend accounts, then follow [the Worker setup](worker/README.md). Cloudflare hosts the pixel and timed jobs; Resend sends alert emails to the address on your Resend account. The free Resend testing sender can only email that account address. The Worker setup produces a public `workers.dev` URL and an API token.

No live service is configured in this checkout. Account sign-in, the Cloudflare database ID, and the Resend API key are required before deployment.

## Install the extension

1. Open `chrome://extensions` in the Chrome profile where TrackMailBox and Mailtrack are installed.
2. Enable **Developer mode**, choose **Load unpacked**, and select the [extension](extension) directory.
3. Click the Mail View toolbar button. Chrome opens the side panel beside the page.
4. In **Settings**, enter your public Worker URL and the API token used during Worker setup. **Save service** grants access to that service's origin.
5. In Gmail, compose a message, add its recipient, select **Track opens**, and wait for **Ready** before sending with Gmail's normal Send button. The panel's **Your tracker** section shows the resulting record. The **Existing tracker status** section shows statuses already rendered by TrackMailBox or Mailtrack on the current Gmail Sent page.

Use one tracker for each outgoing email. Mailtrack's free plan may add its promotional signature when its tracking is on. Mail View does not remove that signature or change either installed extension's settings; turn off the other trackers for messages you choose to track with Mail View.

## What the status means

An “open” means the remote image was fetched. Image blocking can miss an open; mail privacy features, security scanners, or opening your own Sent copy can produce a fetch without a recipient reading the message. The 24/48/72-hour emails mean no open was recorded by those times. Already queued reminder emails can occasionally arrive just after an open.

The panel's existing-extension section reads status badges that those extensions put in the Gmail page. It shows only rows loaded on the current Sent page and depends on private Gmail and extension markup, which may change. It does not read either vendor's account token or private API. Mail View's own records come from the Cloudflare service and remain available when Gmail is closed.

The installed extension findings and reuse boundary are recorded in [the inspection notes](docs/reverse-engineering.md).

The current Gmail compose integration handles normal Send and English “Message sent” confirmations. Gmail's Schedule send and other language settings still need a live compatibility check. The side panel loaded in an isolated headless Chrome profile, and the Worker API was exercised locally. A real Gmail send and recipient open have not yet been performed.
