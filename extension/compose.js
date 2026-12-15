(() => {
  "use strict";

  const CREATE_MESSAGE = "SERVICE_CREATE";
  const SENT_MESSAGE = "SERVICE_SENT";
  const CONTROL_CLASS = "mail-view-compose-tracker";
  const PIXEL_CLASS = "mail-view-tracking-pixel";
  const PREPARE_DEBOUNCE_MS = 600;
  const SEND_CONFIRM_TIMEOUT_MS = 45_000;

  const statesByRoot = new WeakMap();
  const liveStates = new Set();
  const pendingSends = [];
  let observer;
  let scanTimer;
  let sendMonitorTimer;
  let styleAdded = false;

  function cleanText(value, limit = 500) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit);
  }

  function visible(element) {
    if (!(element instanceof Element) || !element.isConnected) return false;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function addStyle() {
    if (styleAdded || !document.head) return;
    styleAdded = true;
    const style = document.createElement("style");
    style.textContent = `
      .${CONTROL_CLASS} {
        align-items: center;
        display: inline-flex;
        flex: 0 0 auto;
        gap: 5px;
        margin: 0 8px;
        max-width: 310px;
        vertical-align: middle;
      }
      .${CONTROL_CLASS} label {
        align-items: center;
        color: #3c4043;
        cursor: pointer;
        display: inline-flex;
        font: 12px/16px Arial, sans-serif;
        gap: 5px;
        white-space: nowrap;
      }
      .${CONTROL_CLASS} input[type="checkbox"] { margin: 0; }
      .${CONTROL_CLASS} .mail-view-tracker-status {
        color: #5f6368;
        font: 11px/14px Arial, sans-serif;
        max-width: 210px;
        white-space: normal;
      }
      .${PIXEL_CLASS} {
        border: 0 !important;
        height: 1px !important;
        opacity: 0 !important;
        overflow: hidden !important;
        vertical-align: top !important;
        width: 1px !important;
      }
    `;
    document.head.appendChild(style);
  }

  function findEditor(root) {
    return root.querySelector('.Am.Al.editable.LW-avf[contenteditable="true"]') ||
      root.querySelector('[role="textbox"][contenteditable="true"]');
  }

  function composeRootFor(element) {
    return element.closest('[role="dialog"]') ||
      element.closest(".M9") ||
      element.closest(".AD") ||
      element.closest("[data-mt-composer]") ||
      element.parentElement;
  }

  function getSendButton(root) {
    const candidates = Array.from(root.querySelectorAll('button, [role="button"]'))
      .filter(visible)
      .map(element => {
        const label = cleanText([
          element.getAttribute("aria-label"),
          element.getAttribute("data-tooltip"),
          element.getAttribute("title"),
          element.innerText,
          element.textContent
        ].filter(Boolean).join(" "), 180).toLowerCase();
        return { element, label };
      })
      .filter(({ label }) => /\bsend\b/.test(label) && !/schedule|later|options/.test(label));

    return candidates.find(({ label }) => /^send(?:\b|\s|\().*/.test(label))?.element || candidates[0]?.element || null;
  }

  function findComposeState(element) {
    const root = composeRootFor(element);
    if (!root) return null;
    return statesByRoot.get(root) || ensureControl(root);
  }

  function currentDetails(state) {
    const subjectInput = state.root.querySelector('input[name="subjectbox"], input[name="subject"]');
    const subject = cleanText(subjectInput?.value || "", 500);
    const editor = state.editor;
    const recipientSet = new Set();

    for (const element of state.root.querySelectorAll("[email]")) {
      if (editor.contains(element) || !visible(element)) continue;
      const address = cleanText(element.getAttribute("email"), 320);
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) recipientSet.add(address);
    }

    if (!recipientSet.size) {
      for (const input of state.root.querySelectorAll('input[name="to"], input[name="cc"], input[name="bcc"]')) {
        for (const match of String(input.value || "").matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)) {
          recipientSet.add(match[0]);
        }
      }
    }

    return { subject, recipients: Array.from(recipientSet) };
  }

  function trackerPresence() {
    const trackmailbox = Boolean(document.querySelector(
      "#nomos-global-toggle, .nomos-status-badge, .nomos-tracking-pixel"
    ));
    const mailsuite = Boolean(document.querySelector(
      "[data-mt-composer], .mt-tool-button, .mt-send"
    ));
    return { trackmailbox, mailsuite };
  }

  function activeTrackerReason(state) {
    const editor = state.editor;
    if (
      editor.querySelector(".nomos-tracking-pixel") ||
      state.root.querySelector("[data-tracking-enabled='true']")
    ) {
      return "TrackMailBox already added tracking to this message. Turn it off before using Mail View.";
    }
    if (editor.querySelector(
      ".mt-signature, .mt-old-signature, img[src*='mailtrack.io/trace'], img[src*='mailsuite.com/trace']"
    )) {
      return "Mailtrack already added tracking to this message. Turn it off before using Mail View.";
    }

    const checkedMailtrackToggle = Array.from(document.querySelectorAll(".mt-track-opens-item"))
      .some(item => visible(item) && Boolean(
        item.querySelector("input#trackingEnabled")?.checked ||
        item.querySelector("[role='checkbox'][aria-checked='true']")
      ));
    if (checkedMailtrackToggle) {
      return "Mailtrack open tracking is enabled for this message. Turn it off before using Mail View.";
    }
    return "";
  }

  function setStatus(state, message, isError = false) {
    state.status.textContent = message;
    state.status.style.color = isError ? "#b3261e" : "#5f6368";
  }

  function messageRuntime(type, details = {}) {
    return chrome.runtime.sendMessage({ type, ...details });
  }

  async function prepareRecord(state) {
    if (!state.checkbox.checked) return null;
    if (state.record) return state.record;
    if (state.preparePromise) return state.preparePromise;

    const details = currentDetails(state);
    if (!details.recipients.length) {
      setStatus(state, "Add a recipient to prepare tracking.", true);
      return null;
    }

    setStatus(state, "Preparing your tracker…");
    state.preparePromise = messageRuntime(CREATE_MESSAGE, details)
      .then(response => {
        if (!response?.ok || !response.data?.id || !response.data?.pixelUrl) {
          throw new Error(response?.error || "The tracking service did not return a pixel.");
        }
        if (!state.checkbox.checked || !state.root.isConnected) return null;
        let pixelUrl;
        try {
          pixelUrl = new URL(response.data.pixelUrl);
        } catch {
          throw new Error("The service returned an invalid tracking pixel URL.");
        }
        if (pixelUrl.protocol !== "https:") throw new Error("The service returned a non-HTTPS tracking pixel.");

        state.record = { id: response.data.id, pixelUrl: pixelUrl.toString() };
        state.preparedDetails = details;
        setStatus(state, "Ready. Send will add the 1px tracker.");
        return state.record;
      })
      .catch(error => {
        setStatus(state, error?.message || "Could not prepare tracking.", true);
        throw error;
      })
      .finally(() => {
        state.preparePromise = null;
      });

    return state.preparePromise;
  }

  function clearOwnPixel(state) {
    state.editor.querySelectorAll(`.${PIXEL_CLASS}`).forEach(pixel => pixel.remove());
    state.editor.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function insertOwnPixel(state) {
    const existing = Array.from(state.editor.querySelectorAll(`.${PIXEL_CLASS}`))
      .find(pixel => pixel.dataset.mailViewTrackerId === state.record.id);
    if (existing) return true;

    if (state.editor.querySelector(`.${PIXEL_CLASS}`)) return false;
    const pixel = document.createElement("img");
    pixel.className = PIXEL_CLASS;
    pixel.dataset.mailViewTrackerId = state.record.id;
    pixel.src = state.record.pixelUrl;
    pixel.width = 1;
    pixel.height = 1;
    pixel.alt = "";
    pixel.setAttribute("aria-hidden", "true");
    pixel.setAttribute("role", "presentation");
    pixel.style.cssText = "border:0;width:1px;height:1px;opacity:0;overflow:hidden;vertical-align:top";
    state.editor.appendChild(pixel);
    state.editor.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }

  function onTrackingToggle(state) {
    if (state.checkbox.checked) {
      const conflict = activeTrackerReason(state);
      if (conflict) {
        state.checkbox.checked = false;
        setStatus(state, conflict, true);
        return;
      }
      prepareRecord(state).catch(() => {});
    } else {
      const inFlight = pendingSends.some(send => send.state === state && !send.done && !send.undone);
      if (inFlight) {
        state.checkbox.checked = true;
        setStatus(state, "Send is in progress. The tracker will stay with this message.");
        return;
      }
      clearOwnPixel(state);
      state.record = null;
      state.preparedDetails = null;
      setStatus(state, "Tracking is off.");
    }
  }

  function addControl(root, editor, sendButton) {
    if (root.querySelector(`.${CONTROL_CLASS}`)) return statesByRoot.get(root) || null;
    addStyle();

    const wrapper = document.createElement("span");
    wrapper.className = CONTROL_CLASS;
    const label = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.setAttribute("aria-label", "Track this message with Mail View");
    const labelText = document.createElement("span");
    labelText.textContent = "Track opens";
    label.append(checkbox, labelText);

    const status = document.createElement("span");
    status.className = "mail-view-tracker-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.textContent = "Off";
    wrapper.append(label, status);

    const state = {
      root,
      editor,
      sendButton,
      wrapper,
      checkbox,
      status,
      record: null,
      preparedDetails: null,
      preparePromise: null,
      lastSend: null,
      presenceNotice: null
    };

    checkbox.addEventListener("change", () => onTrackingToggle(state));
    state.presenceNotice = addVendorNotice(wrapper);
    const conflict = activeTrackerReason(state);
    if (conflict) {
      checkbox.disabled = true;
      setStatus(state, conflict, true);
    }

    sendButton.parentElement.insertBefore(wrapper, sendButton);
    statesByRoot.set(root, state);
    liveStates.add(state);
    return state;
  }

  function addVendorNotice(wrapper) {
    const presence = trackerPresence();
    if (!presence.trackmailbox && !presence.mailsuite) return null;
    const notice = document.createElement("span");
    notice.className = "mail-view-tracker-status";
    notice.textContent = "Other trackers off?";
    notice.title = "Turn off other trackers for this email to avoid duplicate tracking or a Mailtrack footer.";
    wrapper.appendChild(notice);
    return notice;
  }

  function ensureControl(root) {
    const editor = findEditor(root);
    const sendButton = getSendButton(root);
    if (!editor || !sendButton) return null;
    return addControl(root, editor, sendButton);
  }

  function scanComposers() {
    for (const editor of document.querySelectorAll('.Am.Al.editable.LW-avf[contenteditable="true"], [role="textbox"][contenteditable="true"]')) {
      const root = composeRootFor(editor);
      if (root) ensureControl(root);
    }
    for (const state of liveStates) {
      if (!state.root.isConnected) continue;
      const conflict = activeTrackerReason(state);
      const wasDisabled = state.checkbox.disabled;
      state.checkbox.disabled = Boolean(conflict) && !state.checkbox.checked;
      if (conflict && state.checkbox.checked) setStatus(state, conflict, true);
      else if (!conflict && wasDisabled) {
        setStatus(state, state.record ? "Ready. Send will add the 1px tracker." : "Off");
      }
      if (!state.presenceNotice) state.presenceNotice = addVendorNotice(state.wrapper);
    }
  }

  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scanComposers, 160);
  }

  function findSendTarget(target) {
    const button = target instanceof Element ? target.closest('button, [role="button"]') : null;
    if (!button || !visible(button)) return null;
    const label = cleanText([
      button.getAttribute("aria-label"),
      button.getAttribute("data-tooltip"),
      button.getAttribute("title"),
      button.innerText,
      button.textContent
    ].filter(Boolean).join(" "), 180).toLowerCase();
    if (!/\bsend\b/.test(label) || /schedule|later|options/.test(label)) return null;
    return button;
  }

  function blockEvent(event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  function addPendingSend(state, details) {
    const previousToast = findSentToast();
    const pending = {
      state,
      id: state.record.id,
      subject: details.subject,
      recipients: details.recipients,
      startedAt: Date.now(),
      toast: null,
      toastCleared: !previousToast,
      previousToast,
      done: false,
      undone: false
    };
    pendingSends.push(pending);
    state.lastSend = pending;
    scheduleSendMonitor();
  }

  async function prepareOnClick(state) {
    try {
      await prepareRecord(state);
      if (state.checkbox.checked && state.record) {
        setStatus(state, "Ready. Click Send again to send with tracking.");
      }
    } catch (_) {}
  }

  function beforeSend(event, button) {
    const state = findComposeState(button);
    if (!state || !state.checkbox.checked) return;
    const conflict = activeTrackerReason(state);
    if (conflict) {
      blockEvent(event);
      setStatus(state, conflict, true);
      return;
    }

    const details = currentDetails(state);
    if (!details.recipients.length) {
      blockEvent(event);
      setStatus(state, "Add a recipient before sending with tracking.", true);
      return;
    }

    if (!state.record || !state.record.pixelUrl) {
      blockEvent(event);
      prepareOnClick(state);
      return;
    }

    if (!insertOwnPixel(state)) {
      blockEvent(event);
      setStatus(state, "A tracker is already attached to this message. Use one tracker per message.", true);
      return;
    }

    setStatus(state, "Sending; waiting for Gmail confirmation…");
    addPendingSend(state, details);
  }

  document.addEventListener("click", event => {
    const button = findSendTarget(event.target);
    if (button) beforeSend(event, button);
  }, true);

  document.addEventListener("keydown", event => {
    if (!(event.ctrlKey || event.metaKey) || event.key !== "Enter") return;
    const editor = event.target instanceof Element
      ? event.target.closest('.Am.Al.editable.LW-avf[contenteditable="true"], [role="textbox"][contenteditable="true"]')
      : null;
    if (!editor) return;
    const root = composeRootFor(editor);
    const state = root && statesByRoot.get(root);
    if (!state?.checkbox.checked) return;
    const button = getSendButton(root);
    if (button) beforeSend(event, button);
  }, true);

  function findSentToast() {
    const candidates = document.querySelectorAll('[role="alert"], [aria-live="assertive"], .bAq, .aT');
    for (const element of candidates) {
      if (!visible(element)) continue;
      const text = cleanText(element.innerText || element.textContent, 400).toLowerCase();
      if (/\bmessage sent\b|\bemail sent\b/.test(text)) return element;
    }
    return null;
  }

  function isSentToast(element) {
    if (!visible(element)) return false;
    const text = cleanText(element.innerText || element.textContent, 400).toLowerCase();
    return /\bmessage sent\b|\bemail sent\b/.test(text);
  }

  function prunePendingSends() {
    for (let index = pendingSends.length - 1; index >= 0; index -= 1) {
      if (pendingSends[index].done || pendingSends[index].undone) pendingSends.splice(index, 1);
    }
    if (!pendingSends.length && sendMonitorTimer !== null) {
      clearInterval(sendMonitorTimer);
      sendMonitorTimer = null;
    }
  }

  async function confirmSent(pending) {
    if (pending.done || pending.undone) return;
    pending.done = true;
    try {
      const response = await messageRuntime(SENT_MESSAGE, {
        id: pending.id,
        subject: pending.subject,
        recipients: pending.recipients
      });
      if (!response?.ok) throw new Error(response?.error || "Could not mark the tracking record as sent.");
      setStatus(pending.state, response.data?.queued
        ? "Sent; tracker confirmation is queued for retry."
        : "Sent; waiting for the first open.");
    } catch (error) {
      setStatus(pending.state, error?.message || "Gmail sent the message, but tracker confirmation failed.", true);
    } finally {
      prunePendingSends();
    }
  }

  function monitorPendingSends() {
    const now = Date.now();
    const toast = findSentToast();
    for (const pending of pendingSends) {
      if (pending.done || pending.undone) continue;
      if (now - pending.startedAt > SEND_CONFIRM_TIMEOUT_MS) {
        pending.done = true;
        setStatus(pending.state, "Could not confirm the send; the tracking record remains unsent.", true);
        continue;
      }
      if (!pending.previousToast || !isSentToast(pending.previousToast)) {
        pending.toastCleared = true;
      }
      if (pending.toastCleared && !pending.toast && toast) {
        pending.toast = toast;
      }
      if (pending.toast && !isSentToast(pending.toast)) confirmSent(pending);
    }
    prunePendingSends();
  }

  function scheduleSendMonitor() {
    if (sendMonitorTimer !== null) return;
    sendMonitorTimer = setInterval(monitorPendingSends, 250);
  }

  document.addEventListener("click", event => {
    const button = event.target instanceof Element
      ? event.target.closest('button, [role="button"], a')
      : null;
    if (!button || !/\bundo\b/i.test(cleanText([
      button.getAttribute("aria-label"),
      button.getAttribute("data-tooltip"),
      button.innerText,
      button.textContent
    ].filter(Boolean).join(" "), 120))) return;

    const currentToast = findSentToast();
    const pending = [...pendingSends].reverse().find(item =>
      !item.done && !item.undone && item.toastCleared &&
      Date.now() - item.startedAt <= SEND_CONFIRM_TIMEOUT_MS &&
      (item.toast ? item.toast.contains(button) : Boolean(currentToast?.contains(button)))
    );
    if (!pending) return;
    if (!pending.toast) pending.toast = currentToast;
    pending.undone = true;
    setStatus(pending.state, "Undo selected; tracking was not marked sent.");
    if (!pending.state.checkbox.checked) clearOwnPixel(pending.state);
    prunePendingSends();
  }, true);

  function onComposeInput(root) {
    const state = statesByRoot.get(root);
    if (!state?.checkbox.checked || state.record || state.preparePromise) return;
    clearTimeout(state.prepareTimer);
    state.prepareTimer = setTimeout(() => prepareRecord(state).catch(() => {}), PREPARE_DEBOUNCE_MS);
  }

  observer = new MutationObserver(records => {
    scheduleScan();
    for (const record of records) {
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      for (const pending of pendingSends) {
        if (pending.done || pending.undone || pending.toastCleared || !pending.previousToast) continue;
        if (target && pending.previousToast.contains(target) &&
            (record.type !== "attributes" || !isSentToast(pending.previousToast))) {
          pending.toastCleared = true;
        }
      }
      const root = target?.closest?.('[role="dialog"], .M9, .AD, [data-mt-composer]');
      if (root) onComposeInput(root);
    }
    if (pendingSends.some(pending => !pending.done && !pending.undone)) monitorPendingSends();
  });

  if (document.documentElement) {
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        "class",
        "style",
        "hidden",
        "value",
        "email",
        "data-tracking-enabled",
        "data-mt-status",
        "aria-checked",
        "aria-label",
        "data-tooltip",
        "title"
      ]
    });
  }

  scanComposers();
})();
