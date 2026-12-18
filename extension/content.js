(() => {
  "use strict";

  // Identifies this executing content script even when Chrome has a cached copy.
  document.documentElement.dataset.mailViewContentBuild = "rfc-message-scope-v1";

  const MESSAGE_GET_SNAPSHOT = "GET_SNAPSHOT";
  const MESSAGE_SNAPSHOT_UPDATED = "SNAPSHOT_UPDATED";
  const SENT_ROUTE = /^#sent(?:[/?]|$)/i;
  const SCHEDULED_ROUTE = /^#scheduled(?:[/?]|$)/i;
  const SENT_SEARCH_ROUTE = /^#search\/(?:[^#]*?[\s+/])?in:sent(?:$|[\s+/?&])/i;
  const SCHEDULED_SEARCH_ROUTE = /^#search\/(?:[^#]*?[\s+/])?in:scheduled(?:$|[\s+/?&])/i;
  const MAX_FIELD_LENGTH = 998;
  const MUTATION_DEBOUNCE_MS = 180;

  let observer;
  let debounceTimer;
  let lastPublishedFingerprint = "";

  function cleanText(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_FIELD_LENGTH);
  }

  function isVisible(element) {
    if (!(element instanceof Element) || !element.isConnected) return false;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function visibleText(row, selectors) {
    for (const selector of selectors) {
      const element = row.querySelector(selector);
      if (!element || !isVisible(element)) continue;
      const value = cleanText(element.innerText || element.textContent);
      if (value) return value;
    }
    return "";
  }

  function getDateText(row) {
    const titled = row.querySelector(".xW [title]");
    const dateElement = titled && !titled.classList.contains("mail-view-own-badge")
      ? titled
      : row.querySelector(".xW");
    if (!dateElement || !isVisible(dateElement)) return "";
    if (dateElement.classList.contains("xW")) {
      const parts = Array.from(dateElement.querySelectorAll(":scope > *"))
        .filter(element => !element.classList.contains("mail-view-own-badge"));
      const last = parts[parts.length - 1];
      if (last) return cleanText(last.getAttribute("title") || last.innerText || last.textContent);
    }
    return cleanText(dateElement.getAttribute("title") || dateElement.innerText || dateElement.textContent);
  }

  function routeHash() {
    const raw = window.location.hash || "";
    try {
      return decodeURIComponent(raw);
    } catch (_) {
      return raw;
    }
  }

  function isSentView() {
    const hash = routeHash();
    return SENT_ROUTE.test(hash) || SENT_SEARCH_ROUTE.test(hash);
  }

  function isScheduledView() {
    const hash = routeHash();
    return SCHEDULED_ROUTE.test(hash) || SCHEDULED_SEARCH_ROUTE.test(hash);
  }

  function ownPageKind() {
    if (isSentView()) return "sent";
    if (isScheduledView()) return "scheduled";
    return null;
  }

  function ownThreadRenderKind() {
    return isScheduledView() ? 'scheduled' : 'sent';
  }

  function stripOwnBadges() {
    document.querySelectorAll(".mail-view-own-cell").forEach(cell => cell.remove());
    document.querySelectorAll(".mail-view-own-badge:not(.mail-view-own-thread-badge)").forEach(badge => badge.remove());
  }

  function getMailsuiteStatus(row) {
    const marker = row.querySelector(
      ".mt-check [data-mt-status], .mt-check .mt-status-opened, .mt-check .mt-status-traced, .mt-check .mt-status-not-traced, .mt-check .mt-status-tracking-disabled"
    );
    if (!marker) return null;

    const rawCode = marker.getAttribute("data-mt-status");
    const code = rawCode === null ? Number.NaN : Number(rawCode);
    if (code === 2 || code === 3 || marker.classList.contains("mt-status-opened")) {
      return "opened";
    }
    if (code === 1 || marker.classList.contains("mt-status-traced")) {
      return "tracked";
    }
    if (
      code === 0 ||
      code === -2 ||
      code === -9 ||
      marker.classList.contains("mt-status-not-traced") ||
      marker.classList.contains("mt-status-tracking-disabled")
    ) {
      return "untracked";
    }
    return "unknown";
  }

  function numericCount(element, attributeNames, textPatterns) {
    for (const name of attributeNames) {
      const rawValue = element.getAttribute(name);
      if (rawValue === null) continue;
      const value = Number(rawValue);
      if (Number.isSafeInteger(value) && value >= 0) return value;
    }

    const text = cleanText(element.innerText || element.textContent).toLowerCase();
    for (const pattern of textPatterns) {
      const match = text.match(pattern);
      if (match) {
        const value = Number(match[1]);
        if (Number.isSafeInteger(value) && value >= 0) return value;
      }
    }
    return undefined;
  }

  function getTrackMailBoxStatus(row) {
    const badge = row.querySelector(".nomos-status-badge");
    if (!badge || !isVisible(badge)) return null;

    const values = [
      badge.innerText,
      badge.textContent,
      badge.getAttribute("aria-label"),
      badge.getAttribute("title"),
      badge.getAttribute("data-status"),
      badge.getAttribute("data-state"),
      badge.getAttribute("data-tooltip"),
      ...Array.from(badge.classList)
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    const openCount = numericCount(
      badge,
      ["data-open-count", "data-opens", "data-read-count"],
      [
        /\b(\d+)\s*(?:opens?|reads?)\b/,
        /\b(?:opened|opens?)\s+(\d+)\s*x\b/,
        /\bopened?\s+(\d+)\s+times?\b/,
        /\bopens?\s*[:(]?\s*(\d+)\b/
      ]
    );
    const clickCount = numericCount(
      badge,
      ["data-click-count", "data-clicks"],
      [
        /\b(\d+)\s*clicks?\b/,
        /\bclicked\s+(\d+)\s*x\b/,
        /\bclicked?\s+(\d+)\s+times?\b/,
        /\bclicks?\s*[:(]?\s*(\d+)\b/
      ]
    );

    let status = "unknown";
    if (badge.classList.contains("unopened") || /\b(?:not\s*opened|unopened|unread|not\s*read)\b/.test(values)) {
      status = "tracked";
    } else if (/\b(?:untracked|not\s*tracked|tracking\s*disabled)\b/.test(values)) {
      status = "untracked";
    } else if (
      clickCount > 0 ||
      badge.classList.contains("clicked") ||
      /\bclicked\b/.test(values) ||
      (clickCount === undefined && /\bclicks?\b/.test(values))
    ) {
      status = "clicked";
    } else if (openCount > 0 || badge.classList.contains("opened") || /\b(?:opened|read|opened\s+email)\b/.test(values)) {
      status = "opened";
    } else if (/\b(?:tracked|tracking|sent|pending)\b/.test(values)) {
      status = "tracked";
    }

    return { status, openCount, clickCount };
  }

  function combineStatuses(statuses) {
    if (statuses.includes("clicked")) return "clicked";
    if (statuses.includes("opened")) return "opened";
    if (statuses.includes("tracked")) return "tracked";
    if (statuses.includes("untracked")) return "untracked";
    return "unknown";
  }

  function getRowKey(row, index) {
    const mailsuiteMarker = row.querySelector(".mt-check [data-mt-status]");
    const extensionMessageId = mailsuiteMarker?.getAttribute("data-mt-legacy") ||
      mailsuiteMarker?.getAttribute("data-mt");
    return cleanText(
      row.id ||
      row.getAttribute("data-thread-id") ||
      row.querySelector("[data-thread-id]")?.getAttribute("data-thread-id") ||
      extensionMessageId ||
      `sent-row-${index}`
    );
  }

  function getPageUrl(view) {
    const suffix = view === "sent" ? "#sent" : view === "scheduled" ? "#scheduled" : "";
    return `${window.location.origin}${window.location.pathname}${suffix}`;
  }

  function rowRecipient(row) {
    const emails = [];
    for (const element of row.querySelectorAll("[email]")) {
      const value = cleanText(element.getAttribute("email"));
      if (value && !emails.includes(value)) emails.push(value);
    }
    const yText = visibleText(row, [".yW"]) || "";
    if (emails.length) return emails.join(" ") + (yText ? " " + yText : "");
    return yText;
  }

  function buildSnapshot() {
    const view = isSentView() ? "sent" : isScheduledView() ? "scheduled" : "other";
    const snapshot = {
      type: "SNAPSHOT",
      url: getPageUrl(view),
      view,
      capturedAt: Date.now(),
      rows: []
    };

    // Never inspect message rows outside Gmail's Sent/Scheduled views.
    if (view !== "sent" && view !== "scheduled") return snapshot;

    const main = document.querySelector('[role="main"]');
    if (!main) return snapshot;

    const rows = Array.from(main.querySelectorAll("tr.zA")).filter(isVisible);
    snapshot.rows = rows.map((row, index) => {
      const sources = [];
      const statuses = [];
      const counts = {};

      const trackMailBox = getTrackMailBoxStatus(row);
      if (trackMailBox) {
        sources.push("trackmailbox");
        statuses.push(trackMailBox.status);
        if (trackMailBox.openCount !== undefined) counts.openCount = trackMailBox.openCount;
        if (trackMailBox.clickCount !== undefined) counts.clickCount = trackMailBox.clickCount;
      }

      const mailsuite = getMailsuiteStatus(row);
      if (mailsuite) {
        sources.push("mailsuite");
        statuses.push(mailsuite);
      }

      return {
        key: getRowKey(row, index),
        subject: visibleText(row, [".bog", "[data-subject]"]) || null,
        recipient: rowRecipient(row) || null,
        dateText: getDateText(row) || null,
        status: combineStatuses(statuses),
        sources,
        ...counts
      };
    });

    return snapshot;
  }

  function sendSnapshotUpdate(snapshot) {
    try {
      const pending = chrome.runtime.sendMessage({
        type: MESSAGE_SNAPSHOT_UPDATED,
        snapshot
      });
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    } catch (_) {
      // The panel may be closed while Gmail continues to update.
    }
  }

  function ownBadgesMissing() {
    if (!isSentView() && !isScheduledView()) return false;
    const main = document.querySelector('[role="main"]');
    if (!main) return false;
    for (const row of main.querySelectorAll("tr.zA")) {
      if (!isVisible(row)) continue;
      if (!row.querySelector(".mail-view-own-cell")) return true;
    }
    try {
      for (const container of ownThreadContainers(main)) {
        const timeEl = container.querySelector(".g3");
        const host = timeEl ? timeEl.parentNode : null;
        if (host && !host.querySelector(":scope > .mail-view-own-thread-badge")) return true;
      }
    } catch (_) {}
    return false;
  }

  function publishIfChanged() {
    stripOwnPixels();
    if (!isSentView() && !isScheduledView()) stripOwnBadges();
    ensureTopBarToggle();
    const snapshot = buildSnapshot();
    const fingerprint = JSON.stringify({
      hash: routeHash(),
      url: snapshot.url,
      view: snapshot.view,
      rows: snapshot.rows
    });
    if (fingerprint === lastPublishedFingerprint) {
      if (ownBadgesMissing()) void renderOwnBadges();
      else {
        // Thread-view snapshots carry no list rows, so this fingerprint
        // cannot see a thread header finish hydrating (subject, recipient
        // or date appearing after the first render). Re-running the
        // idempotent thread render lets a badge drawn from a partial
        // header update in place instead of sticking as untracked while
        // the list row for the same send shows the matched checks.
        const kind = ownPageKind();
        const main = document.querySelector('[role="main"]');
        if (kind || (main && ownThreadContainers(main).length)) { try { renderOwnThreadBadges(kind || ownThreadRenderKind()); } catch (_) {} }
      }
      return;
    }
    lastPublishedFingerprint = fingerprint;
    sendSnapshotUpdate(snapshot);
    void renderOwnBadges();
  }

  function schedulePublish() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(publishIfChanged, MUTATION_DEBOUNCE_MS);
  }

  function triggerGmailShowOriginal() {
    const menuItem = Array.from(document.querySelectorAll('[role="menuitem"], [role="link"], div[command], span[role="link"]')).find(node => {
      const text = (node.textContent || '').trim().toLowerCase();
      const title = ((node.getAttribute && node.getAttribute('title')) || '').trim().toLowerCase();
      const command = ((node.getAttribute && node.getAttribute('command')) || '').trim().toLowerCase();
      return text === 'show original' || title === 'show original' || command === 'show original';
    });
    if (!menuItem) return false;
    menuItem.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    return true;
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === 'SERVICE_TRIGGER_SHOW_ORIGINAL') {
      sendResponse({ ok: triggerGmailShowOriginal() });
      return false;
    }
    if (message?.type !== MESSAGE_GET_SNAPSHOT) return false;
    sendResponse(buildSnapshot());
    return false;
  });

  window.addEventListener("hashchange", schedulePublish);
  window.addEventListener("popstate", schedulePublish);

  observer = new MutationObserver(schedulePublish);
  if (document.documentElement) {
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        "class",
        "data-mt-status",
        "data-mt",
        "data-mt-legacy",
        "data-status",
        "data-state",
        "aria-label",
        "title"
      ]
    });
  }

  // Own tracking service: Sent badges and detail timeline.
  const OWN_CACHE_MS = 30000;
  const OWN_STYLES = `.mail-view-own-badge{position:relative;--mv-bg:#f6f8fc;--mv-surface:#e8f0fe;--mv-surface-2:#d3e3fd;--mv-surface-low:#ffffff;--mv-on:#202124;--mv-on-dim:#444746;--mv-on-mute:#5f6368;--mv-inverse:#202124;--mv-primary:#1a73e8;--mv-on-primary:#ffffff;--mv-primary-hover:#1765cc;--mv-primary-container:#d3e3fd;--mv-on-primary-container:#041e49;--mv-secondary-container:#e8f0fe;--mv-border:#dadce0;--mv-ring:#1a73e8;--mv-track-off:#dadce0;--mv-on-error:#ffffff;--mv-error:#b3261e;--mv-error-container:#f9dedc;--mv-on-error-container:#410e0b;--mv-halo:rgba(26,115,232,.55);--mv-green:#2e9e57;--mv-green-hover:#28d166;--mv-green-dim:#2e9e57;--mv-on-mute-hover:#3c4043;--mv-on-mute-dim:#9aa0a6;--mv-row-gray:#5d5d5d;--mv-row-gray-hover:#202124;--mv-muted-thread:#454746;font-family:inherit;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;min-width:32px;padding:0;margin-right:8px;border-radius:50%;border:none;background:transparent;color:var(--mv-on-mute);cursor:pointer;vertical-align:middle;transition:background-color 200ms cubic-bezier(.2,0,0,1),box-shadow 200ms cubic-bezier(.2,0,0,1)}
.mail-view-own-badge:focus-visible{outline:none;box-shadow:0 0 0 2px var(--mv-bg),0 0 0 4px var(--mv-halo)}
.mail-view-own-badge[data-state="opened"]{color:var(--mv-green)}
.mail-view-own-badge[data-state="clicked"]{color:var(--mv-green)}
.mail-view-own-badge[data-state="unopened"]{color:var(--mv-on-mute)}
.mail-view-own-badge[data-state="untracked"]{color:var(--mv-on-mute);cursor:default}
.mail-view-own-badge[data-state="tracked"]{color:var(--mv-on-dim)}
.mail-view-own-badge[data-state="tracked"]:hover,.mail-view-own-badge[data-state="opened"]:hover,.mail-view-own-badge[data-state="clicked"]:hover,.mail-view-own-badge[data-state="unopened"]:hover{background:var(--mv-surface)}
.mail-view-own-check{width:20px;height:20px;flex:0 0 auto;fill:currentColor;display:block}
.mail-view-own-cell .mail-view-own-badge .mail-view-own-check{width:18px!important;height:18px!important}
.mail-view-own-cell .mail-view-own-badge[data-checks="green-gray"] .mail-view-own-check,.mail-view-own-cell .mail-view-own-badge[data-checks="single-gray"] .mail-view-own-check,.mail-view-own-cell .mail-view-own-badge[data-checks="double-gray"] .mail-view-own-check,.mail-view-own-cell .mail-view-own-badge[data-checks="double-green"] .mail-view-own-check{width:16px!important;height:16px!important}.mail-view-own-badge .mail-view-own-check{width:20px!important;height:20px!important}
.mail-view-own-badge[data-state="untracked"] .mail-view-own-check{opacity:.8}
tr .mail-view-own-cell .mv-check-green{fill:var(--mv-green-dim)}
tr .mail-view-own-cell .mv-check-muted{fill:var(--mv-row-gray)}
tr .mail-view-own-cell .mail-view-own-badge[data-checks="question"]{color:var(--mv-row-gray)}
tr .mail-view-own-cell .mail-view-own-badge[data-unread="true"] .mv-check-green{fill:var(--mv-green)}
tr .mail-view-own-cell .mail-view-own-badge[data-unread="true"] .mv-check-muted{fill:var(--mv-row-gray)}
tr .mail-view-own-cell .mail-view-own-badge[data-unread="true"][data-checks="question"]{color:var(--mv-row-gray)}
.mail-view-own-badge.mail-view-own-thread-badge .mv-check-green{fill:var(--mv-green-hover)}
.mail-view-own-badge.mail-view-own-thread-badge .mv-check-muted{fill:var(--mv-muted-thread)}
.mail-view-own-badge.mail-view-own-thread-badge[data-checks="question"]{color:var(--mv-muted-thread)}
.mail-view-own-badge.mail-view-own-thread-badge[data-state="untracked"] .mail-view-own-check{opacity:1}
tr:hover .mail-view-own-badge[data-state="opened"] .mv-check-green,tr:hover .mail-view-own-badge[data-state="clicked"] .mv-check-green,tr:hover .mail-view-own-badge[data-state="unopened"] .mv-check-green{fill:var(--mv-green-hover)}
tr:hover .mail-view-own-badge[data-state="unopened"] .mv-check-muted,tr:hover .mail-view-own-badge[data-state="tracked"] .mv-check-muted{fill:var(--mv-row-gray-hover)}
tr:hover .mail-view-own-cell .mail-view-own-badge[data-checks="question"]{color:var(--mv-row-gray-hover)}
tr:hover .mail-view-own-badge[data-state="untracked"] .mail-view-own-check{opacity:1}
.mail-view-own-badge{transition:background-color 200ms cubic-bezier(.2,0,0,1),box-shadow 200ms cubic-bezier(.2,0,0,1),color 200ms cubic-bezier(.2,0,0,1)}
.mail-view-own-check .mv-check-muted,.mail-view-own-check .mv-check-current,.mail-view-own-check .mv-check-green{transition:fill 200ms cubic-bezier(.2,0,0,1)}
.mail-view-own-check .mv-check-green{fill:var(--mv-green)}
.mail-view-own-check .mv-check-muted{fill:var(--mv-on-mute)}
.mail-view-own-visually-hidden{display:none}
.mail-view-own-thread-badge{width:28px;height:28px;min-width:28px;margin:0 -4px 0 12px;vertical-align:middle}.mail-view-own-thread-badge .mail-view-own-check{width:20px!important;height:20px!important}
.mail-view-own-stats-badge{display:inline-flex;align-items:center;gap:7px;color:var(--mv-on)}
.mail-view-own-stats-badge .mail-view-own-check{width:18px;height:18px;display:block;flex:0 0 auto}
.mail-view-own-cell{white-space:nowrap;padding:0 2px;vertical-align:middle;line-height:0}
.mail-view-own-inline-cell{display:inline-flex;align-items:center;justify-content:center;margin-right:4px;vertical-align:middle;line-height:0;padding:0}
.mail-view-own-cell .mail-view-own-badge{width:24px;height:24px;min-width:24px}
.mail-view-own-cell .mail-view-own-badge{margin-right:0}
.mail-view-own-cell .mail-view-own-badge[data-checks="question"]{width:20px;height:20px;min-width:20px;color:var(--mv-row-icon-ink,var(--mv-row-gray))}
.mail-view-own-cell .mail-view-own-badge[data-checks="question"] svg{opacity:var(--mv-row-icon-opacity,1)}
tr:hover .mail-view-own-cell .mail-view-own-badge[data-checks="question"] svg{opacity:1}
.mail-view-own-overlay{--mv-bg:#f6f8fc;--mv-surface:#e8f0fe;--mv-surface-2:#d3e3fd;--mv-surface-low:#ffffff;--mv-on:#202124;--mv-on-dim:#444746;--mv-on-mute:#5f6368;--mv-inverse:#202124;--mv-primary:#1a73e8;--mv-on-primary:#ffffff;--mv-primary-hover:#1765cc;--mv-primary-container:#d3e3fd;--mv-on-primary-container:#041e49;--mv-secondary-container:#e8f0fe;--mv-border:#dadce0;--mv-ring:#1a73e8;--mv-track-off:#dadce0;--mv-on-error:#ffffff;--mv-error:#b3261e;--mv-error-container:#f9dedc;--mv-on-error-container:#410e0b;--mv-halo:rgba(26,115,232,.55);--mv-green:#2e9e57;position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;font-family:"Google Sans Text","Google Sans",Roboto,-apple-system,BlinkMacSystemFont,Arial,sans-serif}
.mail-view-own-panel{background:var(--mv-bg);color:var(--mv-on);width:90%;max-width:560px;max-height:80vh;overflow:auto;border-radius:28px;box-shadow:0 24px 56px rgba(0,0,0,.55)}
.mail-view-own-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:18px 22px 10px}
.mail-view-own-title{margin:0;font-size:16px;font-weight:650;line-height:1.3;overflow-wrap:anywhere}
.mail-view-own-close{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;margin-right:-6px;padding:0;border:none;border-radius:50%;background:transparent;color:var(--mv-on-dim);cursor:pointer;line-height:0;transition:background-color 200ms cubic-bezier(.2,0,0,1),color 200ms cubic-bezier(.2,0,0,1)}
.mail-view-own-close svg{width:20px;height:20px;display:block;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;fill:none}
.mail-view-own-close:hover{background:var(--mv-surface);color:var(--mv-on)}
.mail-view-own-close:focus-visible{outline:none;box-shadow:0 0 0 2px var(--mv-bg),0 0 0 4px var(--mv-halo)}
.mail-view-own-body{padding:4px 22px 22px;font-size:13px;line-height:1.45}
.mail-view-own-stats{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;color:var(--mv-on-dim);font-size:13px;font-weight:600;line-height:20px}
.mail-view-own-stats>span{display:inline-flex;align-items:center;min-height:20px;line-height:20px}
.mail-view-own-stats>span+span::before{content:"·";margin-right:12px;color:var(--mv-on-mute);font-weight:400}
.mail-view-own-heading{margin:16px 0 8px;font-size:11px;font-weight:700;letter-spacing:.06em;line-height:1.3;color:var(--mv-on-mute);text-transform:uppercase}
.mail-view-own-links{margin:0;padding:0;list-style:none;display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
.mail-view-own-link-url{display:block;color:var(--mv-on);text-decoration:underline;text-underline-offset:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mail-view-own-link-count{color:var(--mv-on-mute);font-size:11px}
.mail-view-own-timeline{margin:0;padding-left:20px;display:grid;grid-template-columns:minmax(0,1fr);gap:7px;line-height:1.45}
.mail-view-own-timeline li{padding-left:2px;color:var(--mv-on);font-variant-numeric:tabular-nums}
.mail-view-own-timeline li::marker{color:var(--mv-on-mute)}
.mail-view-own-time{margin-left:8px;color:var(--mv-on-mute);font-variant-numeric:tabular-nums}
.mail-view-own-eventurl{display:block;color:var(--mv-on);text-decoration:underline;text-underline-offset:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mail-view-own-empty{color:var(--mv-on-dim);margin:0}
@media (prefers-color-scheme: dark){.mail-view-own-badge,.mail-view-own-overlay{--mv-bg:#111111;--mv-surface:#2c2c2c;--mv-surface-2:#3a3a3a;--mv-surface-low:#1c1c1c;--mv-on:#f5f5f5;--mv-on-dim:#c7c9c7;--mv-on-mute:#a8aba8;--mv-inverse:#111111;--mv-primary:#a8c7fa;--mv-on-primary:#0a305f;--mv-primary-hover:#d3e3fd;--mv-primary-container:#004a77;--mv-on-primary-container:#d3e3fd;--mv-secondary-container:#2c2c2c;--mv-border:#444746;--mv-ring:#a8c7fa;--mv-track-off:#4a4a4a;--mv-on-error:#690005;--mv-error:#ffb4ab;--mv-error-container:#93000a;--mv-on-error-container:#ffdad6;--mv-halo:rgba(168,199,250,.65);--mv-green:#2e9e57;--mv-green-hover:#28d166;--mv-green-dim:#2e9e57;--mv-on-mute-hover:#c9cbc9;--mv-on-mute-dim:#80868b;--mv-row-gray:#a8aba8;--mv-row-gray-hover:#c9cbc9;--mv-muted-thread:#9aa0a6}}.mail-view-own-badge.mv-force-light{--mv-bg:#f6f8fc;--mv-surface:#e8f0fe;--mv-on:#202124;--mv-on-dim:#444746;--mv-on-mute:#5f6368;--mv-green:#2e9e57;--mv-green-hover:#28d166;--mv-green-dim:#2e9e57;--mv-on-mute-hover:#3c4043;--mv-on-mute-dim:#9aa0a6;--mv-row-gray:#5d5d5d;--mv-row-gray-hover:#202124;--mv-muted-thread:#454746;--mv-halo:rgba(26,115,232,.55)}
.mail-view-own-badge.mv-force-dark{--mv-bg:#111111;--mv-surface:#2c2c2c;--mv-on:#f5f5f5;--mv-on-dim:#c7c9c7;--mv-on-mute:#a8aba8;--mv-green:#2e9e57;--mv-green-hover:#28d166;--mv-green-dim:#2e9e57;--mv-on-mute-hover:#c9cbc9;--mv-on-mute-dim:#80868b;--mv-row-gray:#a8aba8;--mv-row-gray-hover:#c9cbc9;--mv-muted-thread:#9aa0a6;--mv-halo:rgba(168,199,250,.65)}`;

  let ownRows = [];
  let ownHints = {};
  let ownFetchedAt = 0;
  let ownFetchPromise = null;
  let ownModal = null;

  function loadOwnHints() {
    try {
      if (typeof chrome === "undefined" || !chrome.storage?.local?.get) return Promise.resolve(ownHints);
      return chrome.storage.local.get("sentRecordHints").then(stored => {
        const value = stored && stored.sentRecordHints;
        if (value && typeof value === "object" && !Array.isArray(value)) ownHints = value;
        return ownHints;
      }).catch(() => ownHints);
    } catch (_) {
      return Promise.resolve(ownHints);
    }
  }
  void loadOwnHints();
  try {
    if (typeof chrome !== "undefined" && chrome.storage?.onChanged?.addListener) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.sentRecordHints?.newValue && typeof changes.sentRecordHints.newValue === "object") {
          ownHints = changes.sentRecordHints.newValue;
          void renderOwnBadges();
        }
      });
    }
  } catch (_) {}

  function ensureOwnStyles() {
    if (document.getElementById("mail-view-own-styles")) return;
    const style = document.createElement("style");
    style.id = "mail-view-own-styles";
    style.textContent = OWN_STYLES;
    document.head.append(style);
  }

  function normalizeOwnSubject(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\(no subject\)$/, "")
      .replace(/^((re|aw|fwd?)\s*:\s*)+/i, "")
      .trim();
  }

  // Gmail list rows render a blank subject as "(no subject)", sometimes
  // followed by the snippet ("(no subject) - test 2"). A record stores the
  // blank subject as "". Only the row side gets this prefix handling, so a
  // genuine subject that merely starts with that phrase fails closed to
  // untracked instead of borrowing a blank-subject record.
  function rowSubjectNeedle(value) {
    const text = String(value || "").trim();
    if (/^\(no subject\)($|[\s\-\u2013\u2014:])/i.test(text)) return "";
    return normalizeOwnSubject(text);
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function ownEmailTokens(value) {
    return new Set(String(value || "").toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) || []);
  }

  // Normalized subject and send time per record, cached until a sent
  // confirmation patches the record. Visible rows are matched one-to-one
  // against these (see assignOwnRecords) so two identical messages can
  // never borrow each other's record.
  const ownMetaByRecord = new WeakMap();
  function ownRecordMeta(record) {
    let meta = ownMetaByRecord.get(record);
    if (!meta) {
      meta = {
        subject: normalizeOwnSubject(record.subject),
        sentMs: record.sentAt ? Date.parse(record.sentAt) : NaN,
        createdMs: record.createdAt ? Date.parse(record.createdAt) : NaN
      };
      ownMetaByRecord.set(record, meta);
    }
    return meta;
  }

  function parseOwnRowDate(text, nowMs) {
    let value = String(text || "").trim();
    if (!value) return NaN;
    const relativeMs = (raw) => {
      const rel = String(raw || "").match(/(\d+)\s*(second|minute|hour|day)s?\s*ago/i);
      if (!rel) return NaN;
      const mult = {second: 1000, minute: 60000, hour: 3600000, day: 86400000}[rel[2].toLowerCase()];
      return nowMs - Number(rel[1]) * mult;
    };
    // Gmail thread headers append a relative annotation such as
    // "7:15 PM (34 minutes ago)". It is not part of the date and made
    // Date.parse fail, which dropped the thread badge to untracked
    // while the list row (full date in its title) still matched.
    value = value.replace(/\s*\([^)]*\)\s*$/, "").trim();
    if (!value) return relativeMs(text);
    const timePattern = /^(\d{1,2})(?::(\d{2})(?::(\d{2}))?)?\s*([ap]\.?m\.?)?$/i;
    const applyTime = (date, match) => {
      let hours = Number(match[1]);
      const minutes = Number(match[2] || 0);
      const seconds = Number(match[3] || 0);
      const meridiem = String(match[4] || "").toLowerCase().replace(/\./g, "");
      if (meridiem === "pm" && hours < 12) hours += 12;
      if (meridiem === "am" && hours === 12) hours = 0;
      date.setHours(hours, minutes, seconds, 0);
      return date;
    };
    const dayWord = value.match(/^(today|yesterday)\b[\s,]*(.*)$/i);
    if (dayWord) {
      const date = new Date(nowMs);
      date.setHours(0, 0, 0, 0);
      if (dayWord[1].toLowerCase() === "yesterday") date.setDate(date.getDate() - 1);
      const rest = dayWord[2].trim().replace(/^at\s+/i, "");
      const timeMatch = rest.match(timePattern);
      if (timeMatch && /\d\s*(:|am|pm)/i.test(rest)) applyTime(date, timeMatch);
      else if (rest) {
        const parsed = Date.parse(rest);
        if (Number.isFinite(parsed)) {
          const parsedDate = new Date(parsed);
          date.setHours(parsedDate.getHours(), parsedDate.getMinutes(), parsedDate.getSeconds(), 0);
        }
      }
      return date.getTime();
    }
    const timeOnly = value.match(timePattern);
    if (timeOnly && /\d\s*(:|am|pm)/i.test(value)) {
      // Gmail shows a bare time only for today. Pick the neighbouring
      // day whose instant is closest, mirroring the year handling below.
      const today = new Date(nowMs);
      today.setHours(0, 0, 0, 0);
      let best = NaN;
      let bestDelta = Infinity;
      for (const offset of [-1, 0, 1]) {
        const candidate = new Date(today);
        candidate.setDate(candidate.getDate() + offset);
        applyTime(candidate, timeOnly);
        const delta = Math.abs(candidate.getTime() - nowMs);
        if (delta < bestDelta) { bestDelta = delta; best = candidate.getTime(); }
      }
      return best;
    }
    // Scheduled rows are labelled "Scheduled", and Date.parse invents a
    // January date for text like "Scheduled, 2026". Only real date text
    // (a month name or a numeric day/month) counts as a row date. Full
    // month names count too: Gmail thread titles read "Tuesday, December
    // 15, 2026 at 7:15 PM", which the abbreviated-month gate rejected.
    const monthWord = /(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\b/i;
    if (!monthWord.test(value) && !/\b\d{1,2}[\/-]\d{1,2}/.test(value)) return relativeMs(value);
    // Manual month-name parse. Several real Gmail title formats (full
    // month name, "at" separator, weekday prefix) are rejected by
    // Date.parse, and bare-time fallbacks lose the day. Extract the
    // month, the neighbouring day number, an optional year, and an
    // optional time directly instead.
    const monthMatch = value.match(monthWord);
    if (monthMatch) {
      const MONTH_INDEX = {jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11};
      const monthIndex = MONTH_INDEX[monthMatch[1].toLowerCase()];
      const beforeMonth = value.slice(0, monthMatch.index);
      const afterMonth = value.slice(monthMatch.index + monthMatch[1].length);
      const dayMatch = afterMonth.match(/^\D{0,4}(\d{1,2})\b/) || beforeMonth.match(/(\d{1,2})\D{0,4}$/);
      if (dayMatch) {
        const day = Number(dayMatch[1]);
        let hours = 0, minutes = 0, seconds = 0;
        const meridiemMatch = value.match(/(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*([ap]\.?m\.?)\b/i);
        const clockMatch = meridiemMatch || value.match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b/);
        if (clockMatch) {
          hours = Number(clockMatch[1]);
          minutes = Number(clockMatch[2] || 0);
          seconds = Number(clockMatch[3] || 0);
          const meridiem = String(clockMatch[4] || "").toLowerCase().replace(/\./g, "");
          if (meridiem === "pm" && hours < 12) hours += 12;
          if (meridiem === "am" && hours === 12) hours = 0;
        }
        const yearMatch = value.match(/\b(\d{4})\b/);
        const build = (yr) => {
          const d = new Date(yr, monthIndex, day, hours, minutes, seconds, 0);
          return d.getMonth() === monthIndex && d.getDate() === day ? d.getTime() : NaN;
        };
        if (yearMatch) {
          const built = build(Number(yearMatch[1]));
          if (Number.isFinite(built)) return built;
        } else {
          const nowYear = new Date(nowMs).getFullYear();
          let bestManual = NaN, bestManualDelta = Infinity;
          for (const candYear of [nowYear - 1, nowYear, nowYear + 1]) {
            const built = build(candYear);
            if (!Number.isFinite(built)) continue;
            const delta = Math.abs(built - nowMs);
            if (delta < bestManualDelta) { bestManualDelta = delta; bestManual = built; }
          }
          if (Number.isFinite(bestManual)) return bestManual;
        }
      }
    }
    if (/\b\d{4}\b/.test(value)) {
      const ms = Date.parse(value);
      return Number.isFinite(ms) ? ms : NaN;
    }
    // Gmail omits the year for current-year rows. Date.parse("Dec 17")
    // would invent a past year, so try the neighbouring years instead.
    const year = new Date(nowMs).getFullYear();
    let best = NaN;
    let bestDelta = Infinity;
    for (const candidateYear of [year - 1, year, year + 1]) {
      const ms = Date.parse(value + ", " + candidateYear);
      if (!Number.isFinite(ms)) continue;
      const delta = Math.abs(ms - nowMs);
      if (delta < bestDelta) {
        bestDelta = delta;
        best = ms;
      }
    }
    return best;
  }

  // One-to-one assignment of visible rows to tracking records. A record
  // is used at most once and eligibility for the current folder is part
  // of candidacy, so a pending duplicate can never shadow a sent one.
  // Closest date pairs are assigned first; a row whose best candidates
  // tie on score and distance stays untracked.
  // Gmail replaces the date cell contents with hover actions (archive,
  // delete, and so on) while a row is hovered. Reading the date then
  // yields button text or nothing, which used to change matching on
  // every hover and flip a settled badge to a question mark (or revive
  // a stale record). Cache the last parseable date per row element,
  // keyed also by subject and recipient so a recycled row node can
  // never borrow the previous message's date.
  const ownRowDateCache = new WeakMap();
  function rowDateText(row, subject, recipient, nowMs) {
    const current = getDateText(row);
    const fingerprint = String(subject || "") + "\u0000" + String(recipient || "");
    if (Number.isFinite(parseOwnRowDate(current, nowMs))) {
      ownRowDateCache.set(row, {dateText: current, fingerprint});
      return current;
    }
    const cached = ownRowDateCache.get(row);
    return cached && cached.fingerprint === fingerprint ? cached.dateText : current;
  }

  function normalizeSnippet(value) {
    return String(value || "")
      .replace(/^[\s\-\u2013\u2014:]+/, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function rowThreadId(row) {
    return cleanText(
      row.getAttribute("data-thread-id") ||
      row.querySelector("[data-thread-id]")?.getAttribute("data-thread-id") ||
      row.getAttribute("data-legacy-thread-id") ||
      row.querySelector("[data-legacy-thread-id]")?.getAttribute("data-legacy-thread-id") ||
      ""
    );
  }

  function rowSnippetText(row) {
    const raw = visibleText(row, [".y2"]);
    return normalizeSnippet(raw);
  }

  function snippetMatchesHint(rowSnippet, hintSnippet) {
    const left = normalizeSnippet(rowSnippet);
    const right = normalizeSnippet(hintSnippet);
    if (!left || !right) return false;
    return left === right || left.startsWith(right) || right.startsWith(left);
  }

  function assignOwnRecords(rowList, kind, nowMs) {
    const descriptors = rowList.map(row => {
      const subject = visibleText(row, [".bog", "[data-subject]"]) || "";
      const recipient = rowRecipient(row) || "";
      return {
        key: row,
        subject,
        recipient,
        dateText: rowDateText(row, subject, recipient, nowMs),
        threadId: rowThreadId(row),
        snippet: rowSnippetText(row)
      };
    });
    return assignFromDescriptors(descriptors, kind, nowMs);
  }

  function assignFromDescriptors(descriptors, kind, nowMs) {
    const assigned = new Map();
    const perRow = [];
    const FIVE_MIN = 5 * 60 * 1000;
    for (const descriptor of descriptors) {
      const needle = rowSubjectNeedle(descriptor.subject);
      const blank = !needle;
      const tokens = ownEmailTokens(descriptor.recipient);
      const recipientText = String(descriptor.recipient || "").toLowerCase();
      const info = {key: descriptor.key, blank, candidates: [], blocked: false};
      perRow.push(info);
      if (!tokens.size && !recipientText.trim()) continue;
      const rowDateMs = parseOwnRowDate(descriptor.dateText, nowMs);
      for (const record of ownRows) {
        if (!record || typeof record !== "object") continue;
        const meta = ownRecordMeta(record);
        if (meta.subject !== needle) continue;
        const sentMs = meta.sentMs;
        const createdMs = meta.createdMs;
        const pending = !Number.isFinite(sentMs);
        const effectiveMs = pending ? createdMs : sentMs;
        if (kind === "sent") {
          if (pending) {
            // A prepared but unsent record can only claim a Sent row when
            // it was created just before that row was sent. This shows the
            // double-gray tracked state in the brief window before the
            // sent confirmation lands, without letting an abandoned draft
            // prepared after the fact claim an older row.
            if (!Number.isFinite(createdMs) || createdMs > nowMs + FIVE_MIN) continue;
            if (!Number.isFinite(rowDateMs)) continue;
            if (createdMs > rowDateMs + FIVE_MIN) continue;
            if (rowDateMs - createdMs > 6 * 60 * 60 * 1000) continue;
          } else if (sentMs > nowMs) continue;
        }
        if (kind === "scheduled") {
          if (pending) {
            if (!Number.isFinite(createdMs) || createdMs > nowMs + FIVE_MIN) continue;
          } else if (sentMs <= nowMs) continue;
        }
        let score = 0;
        let nameOnly = false;
        const recipients = Array.isArray(record.recipients) ? record.recipients : [];
        for (const item of recipients) {
          if (typeof item !== "string" || !item.trim()) continue;
          const itemText = item.trim().toLowerCase();
          const itemTokens = ownEmailTokens(itemText);
          if (tokens.size && [...itemTokens].some(token => tokens.has(token))) { score = Math.max(score, 3); nameOnly = false; }
          else if (recipientText && recipientText.includes(itemText)) score = Math.max(score, 2);
        }
        // Display-name fallback: Gmail sometimes shows only a name such as
        // "Aryan" with no usable email token. When the row has no email
        // tokens at all, a bare record address whose local part appears as
        // a whole word in the row text earns score 2. Email-token evidence
        // (score 3) still wins whenever it exists.
        if (!score && !tokens.size && recipientText) {
          for (const item of recipients) {
            if (typeof item !== "string") continue;
            const itemText = item.trim().toLowerCase();
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(itemText)) continue;
            const localpart = itemText.split("@")[0];
            // Gmail often shows only a first name such as "Aryan" for
            // aryan.cs.app@gmail.com, so whole-word segments of the local
            // part count too. The blank-subject date window and the
            // one-to-one closest-pair assignment still gate this match.
            const candidates = [localpart, ...localpart.split(/[._%+-]+/)];
            let matchedName = false;
            for (const candidate of candidates) {
              if (!candidate || candidate.length < 3) continue;
              const pattern = new RegExp("(^|[^a-z0-9._%+-])" + escapeRegExp(candidate) + "([^a-z0-9._%+-]|$)");
              if (pattern.test(recipientText)) { matchedName = true; break; }
            }
            if (matchedName) { score = 2; nameOnly = true; break; }
          }
        }
        // Subject alone never matches. Recipient evidence is required.
        if (!score) continue;
        // Blank subjects need exact email evidence, or the gated name-only
        // fallback above (which still requires the date window below).
        if (blank && score < 3 && !nameOnly) continue;
        let distance;
        if (kind === "scheduled" && pending) {
          distance = Number.isFinite(rowDateMs) && Number.isFinite(effectiveMs) ? Math.abs(effectiveMs - rowDateMs) : 0;
        } else if (Number.isFinite(rowDateMs) && Number.isFinite(effectiveMs)) {
          // Gmail displays list and thread timestamps truncated to the floor
          // minute (e.g. 4:22:54 PM renders as "4:22 PM", parsed as 4:22:00).
          // Floor the record timestamp to its minute when comparing against a
          // minute-precision row date so a message sent at :54s never appears
          // closer to the next minute's row than to its own minute.
          const cmpMs = rowDateMs % 60_000 === 0 ? Math.floor(effectiveMs / 60_000) * 60_000 : effectiveMs;
          distance = Math.abs(cmpMs - rowDateMs);
        } else {
          distance = Infinity;
        }
        const hint = record.id ? ownHints[record.id] : null;
        if (hint && typeof hint === "object") {
          if (descriptor.threadId && hint.threadId && descriptor.threadId === hint.threadId) {
            score = Math.max(score, 6);
            distance = 0;
          } else if (descriptor.snippet && hint.snippet && snippetMatchesHint(descriptor.snippet, hint.snippet)) {
            score = Math.max(score, 5);
          }
        }
        // Blank subjects match only on strong recipient evidence plus a
        // row date that lines up with the send, within two days. Scheduled
        // pending records are exempt from the window only because Gmail
        // labels those rows with the future schedule date, not the
        // preparation time; they still need recipient evidence above.
        if (blank && !(kind === "scheduled" && pending) && distance > 2 * 24 * 60 * 60 * 1000) continue;
        // A record sent more than a week from the row date is a different
        // message that happens to share the subject and recipient.
        if (!blank && !(kind === "scheduled" && pending) && Number.isFinite(distance) && distance > 7 * 24 * 60 * 60 * 1000) continue;
        info.candidates.push({record, score, distance, stamp: Number.isFinite(effectiveMs) ? effectiveMs : 0});
      }
      info.candidates.sort((a, b) => (b.score - a.score) || (a.distance - b.distance) || (b.stamp - a.stamp));
      // Ambiguous when the two best candidates tie on score and date
      // distance: the row stays untracked rather than borrowing another
      // message's open state. Dates separate almost every real tie.
      if (info.candidates.length > 1) {
        const top = info.candidates[0];
        const next = info.candidates[1];
        if (top.score === next.score && top.distance === next.distance) info.blocked = true;
      }
    }
    // Closest pairs first, so an exact date match wins its record even
    // when an identical untracked row sits above it in the list.
    const pairs = [];
    for (const info of perRow) {
      if (info.blocked) continue;
      for (const candidate of info.candidates) pairs.push({key: info.key, ...candidate});
    }
    pairs.sort((a, b) => (b.score - a.score) || (a.distance - b.distance) || (b.stamp - a.stamp));
    const usedRecords = new Set();
    for (const pair of pairs) {
      if (assigned.has(pair.key) || usedRecords.has(pair.record)) continue;
      assigned.set(pair.key, pair.record);
      usedRecords.add(pair.record);
    }
    return assigned;
  }

  // Material Symbols glyphs, inlined so Gmail rows stay crisp: the full
  // done_all glyph (960 grid) in gray while tracked but not sent yet and in
  // green once opened or clicked, plus one muted Material check (24 grid)
  // once sent but unopened, so all three states read at the same size.
  const DONE_ALL_FULL_PATH = "M268-240 42-466l57-56 170 170 56 56-57 56Zm226 0L268-466l56-57 170 170 368-368 56 57-424 424Zm0-226-57-56 198-198 57 56-198 198Z";
  const DONE_ALL_LEFT_PATH = "M268-240 42-466l57-56 170 170 56 56-57 56Zm226-226-57-56 198-198 57 56-198 198Z";
  const DONE_ALL_RIGHT_PATH = "M494-240 268-466l56-57 170 170 368-368 56 57-424 424Z";
  const QUESTION_MARK_PATH = "M10.6 16Q10.6 13.97 10.96 13.09Q11.32 12.2 12.5 11.15Q13.53 10.25 14.06 9.59Q14.6 8.93 14.6 8.07Q14.6 7.05 13.91 6.38Q13.22 5.7 12 5.7Q10.72 5.7 10.06 6.47Q9.4 7.25 9.12 8.05L6.55 6.95Q7.08 5.35 8.47 4.17Q9.88 3 12 3Q14.62 3 16.04 4.46Q17.45 5.92 17.45 7.97Q17.45 9.22 16.91 10.11Q16.38 11 15.22 12.12Q14 13.3 13.74 13.91Q13.47 14.53 13.47 16ZM12 22Q11.18 22 10.59 21.41Q10 20.82 10 20Q10 19.18 10.59 18.59Q11.18 18 12 18Q12.82 18 13.41 18.59Q14 19.18 14 20Q14 20.82 13.41 21.41Q12.82 22 12 22Z";

  function ownCheckSvg(checks, state) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.classList.add("mail-view-own-check");
    const addPath = (d, className, transform) => {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      if (className) path.classList.add(className);
      if (transform) path.setAttribute("transform", transform);
      svg.append(path);
    };
    if (checks === "question" || state === "untracked") {
      addPath(QUESTION_MARK_PATH, "mv-check-current", "translate(12 12) scale(0.82) translate(-12 -12)");
    } else if (checks === "green-gray" || (state === "unopened" && checks !== "double-gray")) {
      // Sent and awaiting open: left checkmark green, right checkmark gray.
      svg.setAttribute("viewBox", "0 -960 960 960");
      addPath(DONE_ALL_LEFT_PATH, "mv-check-green");
      addPath(DONE_ALL_RIGHT_PATH, "mv-check-muted");
    } else if (checks === "double-gray" || state === "tracked") {
      // Pending send or future scheduled: both checkmarks gray.
      svg.setAttribute("viewBox", "0 -960 960 960");
      addPath(DONE_ALL_FULL_PATH, "mv-check-muted");
    } else {
      // Opened or clicked: both checkmarks green.
      svg.setAttribute("viewBox", "0 -960 960 960");
      addPath(DONE_ALL_FULL_PATH, "mv-check-green");
    }
    return svg;
  }

  function ownSurfaceLuminance(raw) {
    const match = typeof raw === "string" ? raw.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/) : null;
    if (!match) return null;
    const alpha = match[4] === undefined ? 1 : parseFloat(match[4]);
    if (!Number.isFinite(alpha) || alpha < 0.05) return null;
    const r = parseFloat(match[1]) / 255;
    const g = parseFloat(match[2]) / 255;
    const b = parseFloat(match[3]) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  // Badge colors follow the Gmail surface behind them, not the OS scheme.
  // A light Gmail theme under a dark OS otherwise renders pale gray checks
  // beside dark native icons. Walk ancestors like the compose popup does.
  function ownSurfaceLight(startEl) {
    let node = startEl;
    let guard = 0;
    while (node && guard < 12) {
      guard += 1;
      try {
        const lum = ownSurfaceLuminance(getComputedStyle(node).backgroundColor);
        if (lum !== null) return lum > 0.55;
      } catch (_) { break; }
      node = node.parentElement;
    }
    return null;
  }

  function applyOwnBadgeTheme(badgeEl, light) {
    if (!badgeEl || !badgeEl.classList) return;
    if (light === true) {
      badgeEl.classList.add("mv-force-light");
      badgeEl.classList.remove("mv-force-dark");
    } else if (light === false) {
      badgeEl.classList.add("mv-force-dark");
      badgeEl.classList.remove("mv-force-light");
    }
  }

  function ownBadgeFor(record) {
    if (!record || typeof record !== "object") return {state: "untracked", label: "Untracked", checks: "question"};
    const opens = Number(record.openCount);
    const clicks = Number(record.clickCount);
    if (Number.isFinite(clicks) && clicks > 0) return {state: "clicked", label: `Clicked ${clicks}x`, checks: "double-green"};
    if ((Number.isFinite(opens) && opens > 0) || record.firstOpenAt || record.lastOpenAt) {
      return {state: "opened", label: `Opened ${Number.isFinite(opens) && opens > 0 ? opens : 1}x`, checks: "double-green"};
    }
    if (!record.sentAt) return {state: "tracked", label: "Tracked", checks: "double-gray"};
    if (Date.parse(record.sentAt) > Date.now()) return {state: "tracked", label: "Tracked", checks: "double-gray"};
    return {state: "unopened", label: "Unopened", checks: "green-gray"};
  }

  async function refreshOwnRows() {
    if (ownFetchPromise) return ownFetchPromise;
    ownFetchPromise = (async () => {
      try {
        const response = await chrome.runtime.sendMessage({type: "SERVICE_LIST"});
        if (response?.ok && Array.isArray(response.data?.rows)) {
          ownRows = response.data.rows;
          ownFetchedAt = Date.now();
        }
      } catch (_) {
        // The service may not be configured yet; badges simply stay hidden.
      }
      ownFetchPromise = null;
      return ownRows;
    })();
    return ownFetchPromise;
  }

  function ownEl(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function ownModalDate(value) {
    if (!value) return "";
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    return date.toLocaleString([], {month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short"});
  }

  function ownTimelineLabel(entry) {
    switch (entry?.type) {
      case "created": return "Created";
      case "sent": return "Sent";
      case "opened": return "Opened";
      case "clicked": return "Link clicked";
      default: return "Event";
    }
  }

  function renderOwnDetail(body, detail) {
    body.replaceChildren();
    const badge = ownBadgeFor(detail);
    const opens = Number(detail.openCount);
    const clicks = Number(detail.clickCount);
    const stats = ownEl("div", "mail-view-own-stats");
    const badgeStat = ownEl("span", "mail-view-own-stats-badge");
    badgeStat.append(ownCheckSvg(badge.checks, badge.state), document.createTextNode(badge.label));
    stats.append(badgeStat);
    stats.append(ownEl("span", "", `${Number.isFinite(opens) ? opens : 0} opens`));
    stats.append(ownEl("span", "", `${Number.isFinite(clicks) ? clicks : 0} clicks`));
    body.append(stats);

    const hasLinks = Array.isArray(detail.links) && detail.links.length > 0;
    if (hasLinks) {
      body.append(ownEl("p", "mail-view-own-heading", "Links"));
      const list = ownEl("ul", "mail-view-own-links");
      for (const link of detail.links) {
        const item = ownEl("li");
        const urlEl = ownEl("span", "mail-view-own-link-url", typeof link.url === "string" ? link.url : "");
        urlEl.title = urlEl.textContent;
        item.append(urlEl);
        const count = Number(link.clickCount);
        const countText = `${Number.isFinite(count) ? count : 0} clicks` +
          (link.lastClickedAt ? ` · last ${ownModalDate(link.lastClickedAt)}` : "");
        item.append(ownEl("span", "mail-view-own-link-count", countText));
        list.append(item);
      }
      body.append(list);
    }

    if (Array.isArray(detail.timeline) && detail.timeline.length) {
      body.append(ownEl("p", "mail-view-own-heading", "Timeline"));
      const list = ownEl("ol", "mail-view-own-timeline");
      for (const entry of detail.timeline) {
        const item = ownEl("li");
        item.append(ownEl("span", "", ownTimelineLabel(entry)));
        const metaParts = [ownModalDate(entry.at)];
        const platform = typeof entry.platform === "string" ? entry.platform.trim() : "";
        const device = typeof entry.device === "string" ? entry.device.trim() : "";
        const clientPart = platform && device ? `${platform} on ${device}` : (platform || device);
        const context = [entry.location, clientPart, entry.network].filter(value => typeof value === "string" && value.trim()).join(" · ");
        if (context) metaParts.push(context);
        item.append(ownEl("span", "mail-view-own-time", metaParts.filter(Boolean).join(" · ")));
        if (entry.type === "clicked" && typeof entry.url === "string" && entry.url) {
          const urlEl = ownEl("span", "mail-view-own-eventurl", entry.url);
          urlEl.title = entry.url;
          item.append(urlEl);
        }
        list.append(item);
      }
      body.append(list);
    } else if (!hasLinks) {
      body.append(ownEl("p", "mail-view-own-empty", "No activity recorded yet."));
    }
  }

  function closeOwnModal() {
    if (ownModal) ownModal.remove();
    ownModal = null;
    document.removeEventListener("keydown", onOwnModalKey);
  }

  function onOwnModalKey(event) {
    if (event.key === "Escape") closeOwnModal();
  }

  async function openOwnModal(record, subject) {
    ensureOwnStyles();
    closeOwnModal();
    const overlay = ownEl("div", "mail-view-own-overlay");
    const panel = ownEl("div", "mail-view-own-panel");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", "Tracking details");
    const header = ownEl("div", "mail-view-own-head");
    header.append(ownEl("h2", "mail-view-own-title", subject || "Tracking details"));
    const closeButton = ownEl("button", "mail-view-own-close");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "Close tracking details");
    const closeSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    closeSvg.setAttribute("viewBox", "0 0 24 24");
    closeSvg.setAttribute("aria-hidden", "true");
    const closePath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    closePath.setAttribute("d", "M18 6 6 18M6 6l12 12");
    closeSvg.append(closePath);
    closeButton.append(closeSvg);
    closeButton.addEventListener("click", closeOwnModal);
    header.append(closeButton);
    const body = ownEl("div", "mail-view-own-body", "Loading details…");
    panel.append(header, body);
    overlay.append(panel);
    overlay.addEventListener("click", event => {
      if (event.target === overlay) closeOwnModal();
    });
    document.body.append(overlay);
    ownModal = overlay;
    document.addEventListener("keydown", onOwnModalKey);
    try {
      const response = await chrome.runtime.sendMessage({type: "SERVICE_DETAIL", id: record.id});
      if (!response?.ok || !response.data || typeof response.data !== "object") {
        throw new Error("Details unavailable");
      }
      if (ownModal !== overlay) return;
      renderOwnDetail(body, response.data);
    } catch (_) {
      if (ownModal === overlay) {
        body.replaceChildren(ownEl("p", "mail-view-own-empty", "Tracking details are unavailable right now. Check your service connection in the Mail Receipts panel."));
      }
    }
  }

  function alignBadgeCell(cell, badge, recipientCell, row) {
    try {
      // Reset our own geometry first so the measurement below is the
      // natural layout every time. That keeps repeated calls idempotent
      // and lets the badge move both up and down, unlike paddingTop
      // which can only push it down.
      cell.style.transform = "";
      cell.style.left = "";
      cell.style.paddingTop = "";
      cell.style.position = "";
      cell.style.verticalAlign = "";
      if (!recipientCell || !badge || !badge.isConnected) return;
      let recEl = null;
      for (const child of recipientCell.children) {
        if (child !== cell && child.getClientRects().length) { recEl = child; break; }
      }
      if (!recEl) recEl = recipientCell.querySelector(".yW, [email]");
      if (!recEl) return;
      const range = document.createRange();
      range.selectNodeContents(recEl);
      const rr = range.getBoundingClientRect();
      const br = badge.getBoundingClientRect();
      if (!rr.height || !br.height) return;
      let starRect = null;
      const considerSvg = (svgEl) => {
        if (cell.contains(svgEl) || badge.contains(svgEl)) return;
        const sr = svgEl.getBoundingClientRect();
        if (sr.width > 0 && sr.height >= 12 && sr.height <= 28 && sr.right < rr.left - 8) {
          if (!starRect || sr.right > starRect.right) starRect = sr;
        }
      };
      const prevCell = recipientCell.previousElementSibling;
      if (prevCell) for (const svgEl of prevCell.querySelectorAll("svg")) considerSvg(svgEl);
      if (!starRect && row) for (const svgEl of row.querySelectorAll("svg")) considerSvg(svgEl);
      const targetY = starRect ? starRect.top + starRect.height / 2 : rr.top + rr.height / 2;
      const desiredLeft = starRect ? starRect.right + ((rr.left - starRect.right) - br.width) / 2 : br.left;
      const dx = desiredLeft - br.left;
      const dy = targetY - (br.top + br.height / 2);
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        cell.style.transform = `translate(${dx}px, ${dy}px)`;
      }
    } catch (_) {}
  }

  function ownThreadContainers(main) {
    const out = [];
    for (const timeEl of main.querySelectorAll(".g3")) {
      if (!isVisible(timeEl)) continue;
      let container = timeEl;
      let found = null;
      for (let depth = 0; depth < 8 && container; depth++) {
        const times = container.querySelectorAll ? container.querySelectorAll(".g3") : [];
        if (times.length === 1 && container.querySelector(".gD, [email], .g2")) { found = container; break; }
        container = container.parentElement;
      }
      // In Gmail's expanded header the sender and time share one row.
      // The recipient lives in the next row of the same message table.
      const table = timeEl.closest("table");
      if (table && table.querySelectorAll(".g3").length === 1 && table.querySelector(".g2")) {
        found = table;
      }
      if (!found || out.includes(found)) continue;
      const recipText = Array.from(found.querySelectorAll(".hb, .g2, .yW")).map(el => el.textContent || "").join(" ");
      if (/\bto\s+me\b/i.test(recipText)) continue;
      const g2Texts = Array.from(found.querySelectorAll(".g2")).map(el => cleanText(el.textContent).toLowerCase()).filter(Boolean);
      if (g2Texts.length && g2Texts.every(t => t === "me")) continue;
      const viewer = currentGmailAccountEmail();
      if (viewer) {
        const senderEl = found.querySelector(".gD[email]");
        const senderEmail = senderEl ? cleanText(senderEl.getAttribute("email")).toLowerCase() : "";
        if (senderEmail && senderEmail !== viewer) continue;
      }
      out.push(found);
    }
    return out;
  }

  // Fail-safe for opened threads only: when date-based assignment found
  // nothing (for example a header date format Gmail changed), a record
  // may still claim the message if it is the ONLY record passing subject
  // plus recipient evidence. Several candidates stay untracked.


  // Final opened-thread fallback: if Gmail omits recipient evidence from the
  // collapsed header, but the normalized subject maps to exactly one record in
  // the relevant sent/scheduled set, use that one record instead of leaving the
  // thread untracked.
  function uniqueSubjectRecord(descriptor, kind, nowMs) {
    try {
      const needle = rowSubjectNeedle(descriptor.subject);
      const matches = ownRows.filter(record => {
        if (!record || typeof record !== 'object') return false;
        const meta = ownRecordMeta(record);
        if (meta.subject !== needle) return false;
        const sentMs = meta.sentMs;
        if (kind === 'scheduled') return !(Number.isFinite(sentMs) && sentMs <= nowMs);
        if (Number.isFinite(sentMs)) return sentMs <= nowMs;
        return Number.isFinite(meta.createdMs) && meta.createdMs <= nowMs + 5 * 60 * 1000;
      });
      if (matches.length === 1) return matches[0];
      if (!matches.length) return null;
      const container = descriptor.key instanceof Element ? descriptor.key : null;
      const permId = container ? gmailPermMsgIdFor(container) : null;
      if (permId) {
        const byPerm = matches.filter(r => r.id && ownHints[r.id]?.permMsgId === permId);
        if (byPerm.length === 1) return byPerm[0];
      }
      const snippetText = container ? normalizeSnippet(container.innerText || container.textContent || "") : "";
      if (snippetText) {
        const bySnippet = matches.filter(r => {
          const hint = r.id ? normalizeSnippet(ownHints[r.id]?.snippet || "") : "";
          return hint && hint.length >= 3 && snippetText.includes(hint);
        });
        if (bySnippet.length === 1) return bySnippet[0];
      }
      const rowDateMs = parseOwnRowDate(descriptor.dateText, nowMs);
      if (Number.isFinite(rowDateMs)) {
        const byMinute = matches.filter(r => {
          const meta = ownRecordMeta(r);
          const eff = Number.isFinite(meta.sentMs) ? meta.sentMs : meta.createdMs;
          if (!Number.isFinite(eff)) return false;
          const cmp = rowDateMs % 60_000 === 0 ? Math.floor(eff / 60_000) * 60_000 : eff;
          return Math.abs(cmp - rowDateMs) <= 60_000;
        });
        if (byMinute.length === 1) return byMinute[0];
      }
      return null;
    } catch (_) { return null; }
  }

  function uniqueThreadRecord(descriptor, kind, nowMs) {
    try {
      const needle = rowSubjectNeedle(descriptor.subject);
      const tokens = ownEmailTokens(descriptor.recipient);
      const recipientText = String(descriptor.recipient || "").toLowerCase();
      if (!tokens.size && !recipientText.trim()) return null;
      const matches = [];
      for (const record of ownRows) {
        if (!record || typeof record !== "object") continue;
        const meta = ownRecordMeta(record);
        if (meta.subject !== needle) continue;
        const sentMs = meta.sentMs;
        if (kind === "sent") {
          if (Number.isFinite(sentMs)) { if (sentMs > nowMs) continue; }
          else if (!Number.isFinite(meta.createdMs) || meta.createdMs > nowMs + 5 * 60 * 1000) continue;
        } else if (kind === "scheduled") {
          if (Number.isFinite(sentMs) && sentMs <= nowMs) continue;
          if (!Number.isFinite(sentMs) && (!Number.isFinite(meta.createdMs) || meta.createdMs > nowMs + 5 * 60 * 1000)) continue;
        }
        let evidence = false;
        const recipients = Array.isArray(record.recipients) ? record.recipients : [];
        for (const item of recipients) {
          if (typeof item !== "string" || !item.trim()) continue;
          const itemText = item.trim().toLowerCase();
          const itemTokens = ownEmailTokens(itemText);
          if (tokens.size && [...itemTokens].some(token => tokens.has(token))) evidence = true;
          else if (recipientText && recipientText.includes(itemText)) evidence = true;
          else if (!tokens.size && recipientText && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(itemText)) {
            const localpart = itemText.split("@")[0];
            for (const cand of [localpart, ...localpart.split(/[._%+-]+/)]) {
              if (!cand || cand.length < 3) continue;
              if (new RegExp("(^|[^a-z0-9._%+-])" + escapeRegExp(cand) + "([^a-z0-9._%+-]|$)").test(recipientText)) { evidence = true; break; }
            }
          }
          if (evidence) break;
        }
        if (evidence) matches.push(record);
      }
      if (matches.length === 1) return matches[0];
      if (kind === 'sent') {
        const sentMatches = matches.filter(record => {
          const sentMs = ownRecordMeta(record).sentMs;
          return Number.isFinite(sentMs) && sentMs <= nowMs;
        });
        if (sentMatches.length === 1) return sentMatches[0];
      }
      return null;
    } catch (_) { return null; }
  }

  function textExcluding(element, excluded) {
    let out = "";
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) { out += node.textContent || ""; return; }
      if (node.nodeType !== 1) return;
      if (excluded.has(node)) return;
      for (const child of node.childNodes) walk(child);
    };
    walk(element);
    return out;
  }

  // Every plausible subject for the opened thread, in order: visible
  // headings inside the message area, explicit data-subject values, then
  // the subject Gmail itself puts in the tab title. Trying more than the
  // first heading matters because Gmail can render other headings (panels,
  // accessibility text) before the thread subject; recipient and date
  // gates still decide every attempt, so a wrong candidate cannot match.
  function threadSubjectCandidates(main) {
    const candidates = [];
    const seen = new Set();
    const add = (value) => {
      const text = cleanText(value);
      const key = text.toLowerCase();
      if (text && !seen.has(key)) { seen.add(key); candidates.push(text); }
    };
    for (const el of main.querySelectorAll("h2")) {
      if (isVisible(el)) add(el.innerText || el.textContent);
    }
    for (const el of main.querySelectorAll("[data-subject]")) {
      add(el.getAttribute("data-subject"));
    }
    const title = cleanText(document.title)
      .replace(/\s*-\s*Gmail\s*$/i, "")
      .replace(/\s*-\s*[^\s@]+@[^\s@]+\s*$/i, "")
      .trim();
    add(title);
    return candidates;
  }

  // Last list assignment per record, so an opened thread can be reconciled
  // with the exact record its list row matched. Lookup still requires the
  // same normalized subject, a send time within two minutes, and shared
  // recipient evidence (email token or name word), and only ever returns
  // a record when exactly one cached entry qualifies.
  const ownListMatchCache = new Map();
  function rememberListMatch(record, subjectText, recipientTextValue, dateMs) {
    if (!record || !record.id || !Number.isFinite(dateMs)) return;
    const recipientLower = String(recipientTextValue || "").toLowerCase();
    const entry = {
      recordId: record.id,
      needle: rowSubjectNeedle(subjectText),
      ms: dateMs,
      tokens: ownEmailTokens(recipientLower),
      words: new Set(recipientLower.match(/[a-z][a-z0-9._%+-]*/g) || [])
    };
    ownListMatchCache.set(record.id + "|" + Math.round(dateMs / 60000), entry);
    while (ownListMatchCache.size > 300) {
      ownListMatchCache.delete(ownListMatchCache.keys().next().value);
    }
  }

  function lookupListMatch(descriptor, kind, nowMs) {
    try {
      const needle = rowSubjectNeedle(descriptor.subject);
      const threadMs = parseOwnRowDate(descriptor.dateText, nowMs);
      if (!Number.isFinite(threadMs)) return null;
      const threadTokens = ownEmailTokens(descriptor.recipient);
      const threadWords = new Set(String(descriptor.recipient || "").toLowerCase().match(/[a-z][a-z0-9._%+-]*/g) || []);
      const found = new Map();
      for (const entry of ownListMatchCache.values()) {
        if (entry.needle !== needle) continue;
        if (Math.abs(entry.ms - threadMs) > 2 * 60 * 1000) continue;
        const overlap = [...entry.tokens].some(token => threadTokens.has(token)) ||
          [...entry.words].some(word => word !== "to" && threadWords.has(word));
        if (!overlap) continue;
        const record = ownRows.find(item => item && item.id === entry.recordId);
        if (!record) continue;
        const meta = ownRecordMeta(record);
        if (kind === "sent" && Number.isFinite(meta.sentMs) && meta.sentMs > nowMs) continue;
        if (kind === "scheduled" && Number.isFinite(meta.sentMs) && meta.sentMs <= nowMs) continue;
        found.set(record.id, record);
      }
      return found.size === 1 ? [...found.values()][0] : null;
    } catch (_) { return null; }
  }

  // Descriptor for one opened message header. Date evidence comes from
  // the timestamp element title, aria-label and text, its parents, and
  // any time element in the header. Recipient evidence excludes the
  // sender: the sender name element, the first address element, and any
  // .go address display contribute their addresses to a sender set that
  // is stripped from recipient parts and texts, so a sender address can
  // never disable the display-name fallback for a name-only recipient.
  // A self-addressed send still matches through its "to <name>" text.
  function threadDescriptorFor(container, subject, nowMs) {
    const timeEl = container.querySelector(".g3");
    const dateCandidates = [];
    const pushDate = (value) => {
      if (value && String(value).trim()) dateCandidates.push(String(value).trim());
    };
    if (timeEl) {
      pushDate(timeEl.getAttribute("title"));
      pushDate(timeEl.getAttribute("aria-label"));
      pushDate(timeEl.textContent);
      let ancestor = timeEl.parentElement;
      for (let depth = 0; depth < 2 && ancestor; depth++) {
        pushDate(ancestor.getAttribute && ancestor.getAttribute("title"));
        pushDate(ancestor.getAttribute && ancestor.getAttribute("aria-label"));
        ancestor = ancestor.parentElement;
      }
    }
    const timeTag = container.querySelector("time");
    if (timeTag) {
      pushDate(timeTag.getAttribute("datetime"));
      pushDate(timeTag.textContent);
    }
    const dateText = dateCandidates.find(candidate => Number.isFinite(parseOwnRowDate(candidate, nowMs))) ||
      dateCandidates.find(Boolean) || "";

    const senderLead = container.querySelector(".gD") || container.querySelector("[email]");
    const senderExcluded = new Set();
    if (senderLead) {
      senderExcluded.add(senderLead);
      const leadEmailEl = senderLead.querySelector ? senderLead.querySelector("[email]") : null;
      if (leadEmailEl) senderExcluded.add(leadEmailEl);
    }
    const firstEmailEl = container.querySelector("[email]");
    if (firstEmailEl) senderExcluded.add(firstEmailEl);
    const senderEmails = new Set();
    const collectSender = (el) => {
      if (!el || !el.getAttribute) return;
      const attr = (el.getAttribute("email") || "").trim().toLowerCase();
      if (attr) senderEmails.add(attr);
      for (const token of ownEmailTokens(el.textContent || "")) senderEmails.add(token);
      if (el.querySelectorAll) {
        for (const sub of el.querySelectorAll("[email]")) {
          const subValue = (sub.getAttribute("email") || "").trim().toLowerCase();
          if (subValue) senderEmails.add(subValue);
        }
      }
    };
    collectSender(senderLead);
    collectSender(firstEmailEl);
    if (container.querySelectorAll) {
      for (const goEl of container.querySelectorAll(".go")) {
        senderExcluded.add(goEl);
        collectSender(goEl);
      }
    }

    const recipientParts = [];
    const seenAttr = new Set();
    for (const el of container.querySelectorAll("[email]")) {
      if (senderExcluded.has(el)) continue;
      const val = (el.getAttribute("email") || "").trim();
      if (!val) continue;
      const key = val.toLowerCase();
      if (senderEmails.has(key) || seenAttr.has(key)) continue;
      seenAttr.add(key);
      recipientParts.push(val);
    }
    for (const anchor of container.querySelectorAll('a[href^="mailto:"]')) {
      const match = (anchor.getAttribute("href") || "").match(/mailto:([^?]+)/i);
      if (!match) continue;
      let val = "";
      try { val = decodeURIComponent(match[1]).trim(); } catch (_) { val = match[1].trim(); }
      const key = val.toLowerCase();
      if (!val || senderEmails.has(key) || seenAttr.has(key)) continue;
      seenAttr.add(key);
      recipientParts.push(val);
    }

    const cleanRecipientText = (raw) => {
      let out = String(raw || "");
      for (const email of senderEmails) out = out.split(email).join(" ");
      return cleanText(out);
    };
    const textParts = [];
    const seenText = new Set();
    const pushText = (raw) => {
      const txt = cleanRecipientText(raw);
      const key = txt.toLowerCase();
      if (txt && !seenText.has(key)) { seenText.add(key); textParts.push(txt); }
    };
    for (const el of container.querySelectorAll(".g2, .yW, .gD")) {
      if (senderExcluded.has(el)) continue;
      pushText(textExcluding(el, senderExcluded));
    }
    const headerCell = (timeEl && timeEl.closest && timeEl.closest("tr") && timeEl.closest("tr").querySelector("td, th")) ||
      container.querySelector("td, th");
    if (headerCell) pushText(textExcluding(headerCell, senderExcluded));
    if (container.querySelectorAll) {
      for (const el of container.querySelectorAll("[aria-label]")) {
        const label = (el.getAttribute("aria-label") || "").trim();
        if (/^\s*to\b/i.test(label)) pushText(label);
      }
    }
    return {
      key: container,
      subject,
      recipient: (recipientParts.join(" ") + " " + textParts.join(" ")).trim(),
      dateText
    };
  }


  const ownRfcBackfillAttempts = new Set();
  function gmailPermMsgIdFor(container) {
    // A Gmail conversation has several messages. Only use the ID on this
    // message's header or a containing message element.
    const owner = container?.closest("[data-message-id], [data-legacy-message-id]");
    if (!owner || owner.querySelectorAll(".g3").length !== 1) return null;
    for (const attr of ["data-message-id", "data-legacy-message-id"]) {
      const value = (owner.getAttribute(attr) || "").replace(/^#/, "");
      if (/^msg-[af]:[\w.-]+$/i.test(value)) return value;
    }
    return null;
  }

  function originalHeaderId(text) {
    const header = String(text).trimStart().split(/\r?\n\r?\n/, 1)[0];
    return header.match(/^Message-ID:[ \t]*(?:\r?\n[ \t]+)?(<[^<>\s@]+@[^<>\s@]+>)[ \t]*\r?$/im)?.[1] || null;
  }

  function extractRfcMessageId(text) {
    if (!/^\s*</.test(text)) return originalHeaderId(text);
    const doc = new DOMParser().parseFromString(text, "text/html");
    for (const pre of doc.querySelectorAll("pre")) {
      const id = originalHeaderId(pre.textContent);
      if (id) return id;
    }
    for (const row of doc.querySelectorAll("tr")) {
      if (/^message[ -]id:?$/i.test(row.cells[0]?.textContent.trim() || "")) {
        const id = row.cells[1]?.textContent.trim();
        if (/^<[^<>\s@]+@[^<>\s@]+>$/.test(id)) return id;
      }
    }
    return null;
  }

  function extractGmailIkFromUrl(raw) {
    const value = String(raw || '');
    const direct = value.match(/[?&]ik=([a-z0-9]+)/i);
    if (direct) return direct[1];
    const token = value.match(/[?&]token=([^&#]+)/i);
    if (!token) return null;
    let decoded = token[1];
    try { decoded = decodeURIComponent(decoded); } catch (_) {}
    const match = decoded.match(/^\["cftp","([a-z0-9]+)"/i);
    return match ? match[1] : null;
  }

  function gmailIkValue() {
    try {
      const urls = [window.location.href];
      if (typeof performance !== 'undefined' && performance.getEntriesByType) {
        for (const entry of performance.getEntriesByType('resource')) {
          if (entry && entry.name) urls.push(entry.name);
        }
      }
      if (document && document.querySelectorAll) {
        for (const el of document.querySelectorAll('a[href], form[action], iframe[src], script[src]')) {
          const candidate = el.getAttribute && (el.getAttribute('href') || el.getAttribute('action') || el.getAttribute('src'));
          if (candidate) urls.push(candidate);
        }
      }
      for (const url of urls) {
        const ik = extractGmailIkFromUrl(url);
        if (ik) return ik;
      }
      const scriptText = Array.from(document.scripts || [])
        .map(script => script.textContent || '')
        .join('\n');
      const fromScript = scriptText.match(/[?&]ik=([a-z0-9]+)/i) ||
        scriptText.match(/["']ik["']\s*[:=]\s*["']([a-z0-9]+)["']/i);
      if (fromScript) return fromScript[1];
      const html = document.documentElement && document.documentElement.innerHTML || '';
      const fromHtml = html.match(/[?&]ik=([a-z0-9]+)/i) ||
        html.match(/["']ik["']\s*[:=]\s*["']([a-z0-9]+)["']/i);
      if (fromHtml) return fromHtml[1];
    } catch (_) {}
    return null;
  }





  function setRfcDebugStatus(step) {
    if (step) document.documentElement.dataset.mailViewLastRfcStep = step;
    else delete document.documentElement.dataset.mailViewLastRfcStep;
  }

  async function maybeBackfillThreadRfc(record, container) {
    if (!record?.sentAt || record.rfcMessageId) return;
    const permId = gmailPermMsgIdFor(container);
    if (!permId) { setRfcDebugStatus("no-message-id"); return; }
    const key = record.id + "|" + permId;
    if (ownRfcBackfillAttempts.has(key)) return;
    ownRfcBackfillAttempts.add(key);
    let confirmed = false;
    try {
      const url = new URL(window.location.href);
      url.hash = "";
      url.search = "";
      const ik = gmailIkValue();
      if (ik) url.searchParams.set("ik", ik);
      url.searchParams.set("view", "om");
      url.searchParams.set("permmsgid", permId);
      const response = await fetch(url.toString(), { credentials: "include" });
      if (!response.ok) { setRfcDebugStatus("original-unavailable"); return; }
      const id = extractRfcMessageId(await response.text());
      if (!id) { setRfcDebugStatus("original-no-header"); return; }
      const ack = await chrome.runtime.sendMessage({
        type: "SERVICE_SENT", id: record.id, subject: record.subject || "",
        recipients: record.recipients || [], rfcMessageId: id
      });
      confirmed = ack?.ok && ack.data?.id === record.id && ack.data?.rfcMessageId === id;
      if (confirmed) record.rfcMessageId = id;
      setRfcDebugStatus(confirmed ? "confirmed" : "pending-confirmation");
    } catch (_) {
      setRfcDebugStatus("request-failed");
    } finally {
      if (!confirmed) setTimeout(() => ownRfcBackfillAttempts.delete(key), 30000);
    }
  }

  function renderOwnThreadBadges(kind) {
    try {
      ensureOwnStyles();
      const main = document.querySelector('[role="main"]');
      if (!main) return;
      const containers = ownThreadContainers(main);
      if (!containers.length) return;
      const nowMs = Date.now();
      const subjectCandidates = threadSubjectCandidates(main);
      const primarySubject = subjectCandidates[0] || "";
      const descriptors = containers.map(container => threadDescriptorFor(container, primarySubject, nowMs));
      const assigned = assignFromDescriptors(descriptors, kind, nowMs);
      const usedThreadRecords = new Set();
      for (const record of assigned.values()) { if (record) usedThreadRecords.add(record); }
      descriptors.forEach(descriptor => {
        let record = assigned.get(descriptor.key) || null;
        let resolvedSubject = descriptor.subject;
        if (!record) {
          const attempts = [descriptor];
          for (const candidate of subjectCandidates) {
            if (candidate !== descriptor.subject) attempts.push({...descriptor, subject: candidate});
          }
          for (const attempt of attempts) {
            let found = null;
            if (attempt !== descriptor) {
              const altAssigned = assignFromDescriptors([attempt], kind, nowMs);
              found = altAssigned.get(attempt.key) || null;
            }
            if (!found) found = uniqueThreadRecord(attempt, kind, nowMs);
            if (!found) found = lookupListMatch(attempt, kind, nowMs);
            if (!found) found = uniqueSubjectRecord(attempt, kind, nowMs);
            if (found && !usedThreadRecords.has(found)) {
              record = found;
              resolvedSubject = attempt.subject;
              usedThreadRecords.add(found);
              break;
            }
          }
        }
        // A tracked message can later be opened from Inbox or a search result,
        // especially for self-sends. Backfill the RFC Message-ID anywhere we
        // positively matched the tracked record, not only in Sent.
        if (record) void maybeBackfillThreadRfc(record, descriptor.key);
        let badgeInfo;
        if (!record) badgeInfo = {state: "untracked", label: "Untracked", checks: "question"};
        else if (kind === "scheduled") badgeInfo = {state: "tracked", label: "Tracked", checks: "double-gray"};
        else badgeInfo = ownBadgeFor(record);
        const signature = "thread|" + kind + "|" + (record ? record.id : "none") + "|" + badgeInfo.state + "|" + badgeInfo.label + "|" + (badgeInfo.checks || "double");
        const timeEl = descriptor.key.querySelector(".g3");
        if (!timeEl || !timeEl.parentNode) return;
        const host = timeEl.parentNode;
        const existing = host.querySelector(":scope > .mail-view-own-thread-badge");
        if (existing && existing.dataset.mailViewSignature === signature) {
          applyOwnBadgeTheme(existing, ownSurfaceLight(timeEl));
          if (existing.previousSibling !== timeEl) timeEl.after(existing);
          return;
        }
        if (existing && existing.tagName === (record ? "BUTTON" : "SPAN")) {
          updateOwnBadgeEl(existing, badgeInfo, record, resolvedSubject, signature, true);
          applyOwnBadgeTheme(existing, ownSurfaceLight(timeEl));
          if (existing.previousSibling !== timeEl) timeEl.after(existing);
          return;
        }
        const badgeEl = makeOwnBadgeEl(badgeInfo, record, resolvedSubject, signature, true);
        if (existing) existing.replaceWith(badgeEl);
        else timeEl.after(badgeEl);
        applyOwnBadgeTheme(badgeEl, ownSurfaceLight(timeEl));
      });
    } catch (_) {}
  }

  function onOwnBadgeClick(event) {
    event.stopPropagation();
    const el = event.currentTarget;
    if (el && el._mvRecord) void openOwnModal(el._mvRecord, el._mvSubject || "");
  }

  function updateOwnBadgeEl(badgeEl, badgeInfo, record, subject, signature, thread) {
    if (thread) badgeEl.classList.add("mail-view-own-thread-badge");
    badgeEl._mvRecord = record || null;
    badgeEl._mvSubject = subject || "";
    badgeEl.dataset.state = badgeInfo.state;
    badgeEl.dataset.checks = badgeInfo.checks || "double-green";
    badgeEl.dataset.mailViewSignature = signature;
    badgeEl.removeAttribute("style");
    if (badgeEl.tagName === "BUTTON") {
      badgeEl.type = "button";
      badgeEl.removeAttribute("role");
      badgeEl.title = badgeInfo.label + " \u00b7 View tracking details";
      badgeEl.setAttribute("aria-label", badgeInfo.label + ". View tracking details");
    } else {
      badgeEl.setAttribute("role", "img");
      badgeEl.title = badgeInfo.label + " \u00b7 No Mail Receipts tracking record for this message";
      badgeEl.setAttribute("aria-label", badgeInfo.label);
    }
    const hiddenLabel = ownEl("span", "mail-view-own-visually-hidden", badgeInfo.label);
    badgeEl.replaceChildren(ownCheckSvg(badgeEl.dataset.checks, badgeInfo.state), hiddenLabel);
    return badgeEl;
  }

  function makeOwnBadgeEl(badgeInfo, record, subject, signature, thread) {
    const badgeEl = document.createElement(record ? "button" : "span");
    badgeEl.className = thread ? "mail-view-own-badge mail-view-own-thread-badge" : "mail-view-own-badge";
    if (record) badgeEl.addEventListener("click", onOwnBadgeClick);
    return updateOwnBadgeEl(badgeEl, badgeInfo, record, subject, signature, thread);
  }

  // Gmail does not expose a clean unread flag on list rows. Unread rows
  // carry bold subject text (and a yO class in some builds), so use both
  // signals; anything else is treated as read.
  function ownRowIsUnread(row) {
    try {
      if (!row || !row.classList) return false;
      if (row.classList.contains("yO")) return true;
      const subjectEl = row.querySelector(".bog, [data-subject]") || row;
      const weight = getComputedStyle(subjectEl).fontWeight || "";
      if (weight === "bold" || weight === "bolder") return true;
      const numeric = parseInt(weight, 10);
      return Number.isFinite(numeric) && numeric >= 600;
    } catch (_) {
      return false;
    }
  }

  async function renderOwnBadges(force) {
    const kind = ownPageKind();
    if (!kind) {
      stripOwnBadges();
      const main = document.querySelector('[role="main"]');
      if (!main || !ownThreadContainers(main).length) return;
      ensureOwnStyles();
      if (Date.now() - ownFetchedAt > OWN_CACHE_MS && !ownFetchPromise) {
        const rowsBefore = ownRows;
        void refreshOwnRows().then(() => {
          if (ownRows !== rowsBefore) void renderOwnBadges();
        });
      }
      renderOwnThreadBadges(ownThreadRenderKind());
      return;
    }
    ensureOwnStyles();
    // Render badges from the cached rows right away, then refresh in the
    // background and re-render once fresh rows land. A slow or unreachable
    // service must never leave Sent/Scheduled rows with no status at all.
    if (Date.now() - ownFetchedAt > OWN_CACHE_MS && !ownFetchPromise) {
      const rowsBefore = ownRows;
      void refreshOwnRows().then(() => {
        if (ownRows !== rowsBefore) void renderOwnBadges();
      });
    }
    const main = document.querySelector('[role="main"]');
    if (!main) return;
    const nowMs = Date.now();
    const visibleRows = Array.from(main.querySelectorAll("tr.zA")).filter(isVisible);
    const assignedByRow = assignOwnRecords(visibleRows, kind, nowMs);
    for (const row of visibleRows) {
      const subject = visibleText(row, [".bog", "[data-subject]"]) || "";
      let record = assignedByRow.get(row) || null;
      if (record) {
        try {
          const cacheRecipient = rowRecipient(row) || "";
          const cacheDateMs = parseOwnRowDate(rowDateText(row, subject, cacheRecipient, nowMs), nowMs);
          rememberListMatch(record, subject, cacheRecipient, cacheDateMs);
        } catch (_) {}
      }
      let badgeInfo;
      if (!record) badgeInfo = {state: "untracked", label: "Untracked", checks: "question"};
      else if (kind === "scheduled") badgeInfo = {state: "tracked", label: "Tracked", checks: "double-gray"};
      else badgeInfo = ownBadgeFor(record);
      const signature = kind + "|" + (record ? record.id : "none") + "|" + badgeInfo.state + "|" + badgeInfo.label + "|" + (badgeInfo.checks || "double");
      const existingCell = row.querySelector(".mail-view-own-cell");
      const existing = existingCell ? existingCell.querySelector(".mail-view-own-badge") : null;
      const recipientEl = row.querySelector(".yW, [email]");
      const recipientCell = recipientEl ? recipientEl.closest("td, th") : null;
      const dateCell = row.querySelector(".xW");
      // Correct placement is inside the recipient cell itself. Gmail keeps a
      // hidden copy of the recipient inside a display:none container in the
      // same cell, so hugging the recipient element can land the badge in
      // that hidden container where it never renders.
      const placedInline = Boolean(existingCell && recipientCell && existingCell.parentNode === recipientCell);
      const placedByRecipient = !recipientCell || placedInline;
      const placedOk = placedByRecipient || Boolean(existingCell && existingCell.parentNode === row);
      if (!force && placedOk && existingCell && existing && existing.dataset.mailViewSignature === signature) {
        existing.dataset.unread = ownRowIsUnread(row) ? "true" : "false";
        applyOwnBadgeTheme(existing, ownSurfaceLight(row));
        if (recipientCell && existingCell.parentElement === recipientCell) alignBadgeCell(existingCell, existing, recipientCell, row);
        continue;
      }
      let ownCell;
      let badgeEl;
      let needsInsert = true;
      if (placedOk && existingCell) {
        // Retain the cell node across signature changes and forced rerenders
        // so Gmail churn cannot blink the icon. Only contents update.
        ownCell = existingCell;
        ownCell.removeAttribute("style");
        ownCell.className = ownCell.parentNode === recipientCell ? "mail-view-own-cell mail-view-own-inline-cell" : "mail-view-own-cell";
        needsInsert = false;
        const wantTag = record ? "BUTTON" : "SPAN";
        if (existing && existing.tagName === wantTag) {
          badgeEl = existing;
          if (existing.dataset.mailViewSignature !== signature) updateOwnBadgeEl(badgeEl, badgeInfo, record, subject, signature, false);
          else { badgeEl._mvRecord = record || null; badgeEl._mvSubject = subject || ""; }
        } else {
          badgeEl = makeOwnBadgeEl(badgeInfo, record, subject, signature, false);
          ownCell.replaceChildren(badgeEl);
        }
      } else {
        if (existingCell) existingCell.remove();
        const cellTag = dateCell && dateCell.tagName === "TD" ? "td" : (row.querySelector("td") ? "td" : "div");
        ownCell = document.createElement(recipientCell ? "span" : cellTag);
        ownCell.className = recipientCell ? "mail-view-own-cell mail-view-own-inline-cell" : "mail-view-own-cell";
        badgeEl = makeOwnBadgeEl(badgeInfo, record, subject, signature, false);
        ownCell.appendChild(badgeEl);
      }
      // Sit inline inside the recipient cell, right before the visible "To:"
      // container, so the icon shares the text line box in tall Gmail rows
      // instead of centering in the row. Never insert beside the recipient
      // element itself: Gmail duplicates it inside a display:none container.
      if (needsInsert && recipientCell) {
        let ref = null;
        for (const child of recipientCell.children) {
          if (child.getClientRects().length) { ref = child; break; }
        }
        recipientCell.insertBefore(ownCell, ref || recipientCell.firstChild);
        // Safety net: if Gmail's recipient cell hides this insertion too,
        // fall back to a dedicated cell before the date.
        if (!badgeEl.getClientRects().length && dateCell && dateCell.parentNode === row) {
          ownCell.remove();
          const fallbackCell = document.createElement("td");
          fallbackCell.className = "mail-view-own-cell";
          fallbackCell.appendChild(badgeEl);
          row.insertBefore(fallbackCell, dateCell);
          ownCell = fallbackCell;
        }
      }
      else if (needsInsert && dateCell && dateCell.parentNode === row) row.insertBefore(ownCell, dateCell);
      else if (needsInsert && dateCell && dateCell.parentNode) dateCell.parentNode.insertBefore(ownCell, dateCell);
      else if (needsInsert) row.appendChild(ownCell);
      badgeEl.dataset.unread = ownRowIsUnread(row) ? "true" : "false";
      applyOwnBadgeTheme(badgeEl, ownSurfaceLight(row));
      alignBadgeCell(ownCell, badgeEl, recipientCell, row);
    }
    renderOwnThreadBadges(kind);
  }

  chrome.runtime.onMessage.addListener(message => {
    const type = message?.type;
    if (type !== "SERVICE_OPEN_EVENT" &&
        type !== "SERVICE_CLICK_EVENT" &&
        type !== "SERVICE_SENT_CONFIRMED") return;
    const event = message.event && typeof message.event === "object" ? message.event : null;
    const id = event?.id || message.id;
    const record = id ? ownRows.find(item => item && item.id === id) : null;
    let patched = false;
    if (record) {
      if (type === "SERVICE_OPEN_EVENT") {
        const count = Number(event?.openCount);
        if (Number.isFinite(count) && count > 0) record.openCount = count;
        if (event?.firstOpenAt) record.firstOpenAt = event.firstOpenAt;
        if (event?.lastOpenAt) record.lastOpenAt = event.lastOpenAt;
        if (!record.firstOpenAt && !record.lastOpenAt) {
          const stamp = new Date().toISOString();
          record.firstOpenAt = stamp;
          record.lastOpenAt = stamp;
        }
        if (!(Number(record.openCount) > 0)) record.openCount = 1;
        patched = true;
      } else if (type === "SERVICE_CLICK_EVENT") {
        const count = Number(event?.clickCount);
        record.clickCount = Number.isFinite(count) && count > 0
          ? count
          : (Number(record.clickCount) || 0) + 1;
        patched = true;
      } else if (message.sentAt) {
        record.sentAt = message.sentAt;
        if (message.rfcMessageId) { record.rfcMessageId = message.rfcMessageId; setRfcDebugStatus(null); }
        ownMetaByRecord.delete(record);
        patched = true;
      }
    }
    if (patched) {
      // The event payload is authoritative for this record, so an
      // already-open list updates now instead of waiting out the cache.
      ownFetchedAt = Date.now();
      void renderOwnBadges();
    } else {
      ownFetchedAt = 0;
      void refreshOwnRows().then(() => {
        void renderOwnBadges();
      });
      void renderOwnBadges();
    }
  });

  let ownResizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(ownResizeTimer);
    ownResizeTimer = setTimeout(() => {
      void renderOwnBadges(true);
    }, 150);
  });


  // Gmail top-bar Mail Receipts toggle and anchored panel.
  // Visual tokens reimplemented from measured reference values (272px panel,
  // 16px radius, 36px top-bar button, 40x22 switch). Identity, icon, data and
  // transports are the extension's own (SERVICE_* messages over serviceConfig).

  const TOPBAR_STYLES = `#mail-view-global-toggle{--mv-bg:#f6f8fc;--mv-surface:#e8f0fe;--mv-surface-2:#d3e3fd;--mv-surface-low:#ffffff;--mv-on:#202124;--mv-on-dim:#444746;--mv-on-mute:#5f6368;--mv-inverse:#202124;--mv-primary:#1a73e8;--mv-on-primary:#ffffff;--mv-primary-hover:#1765cc;--mv-primary-container:#d3e3fd;--mv-on-primary-container:#041e49;--mv-secondary-container:#e8f0fe;--mv-border:#dadce0;--mv-ring:#1a73e8;--mv-track-off:#dadce0;--mv-on-error:#ffffff;--mv-error:#b3261e;--mv-error-container:#f9dedc;--mv-on-error-container:#410e0b;--mv-halo:rgba(26,115,232,.55);display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:50%;cursor:pointer;margin:0 4px;position:relative;flex-shrink:0;background:var(--mv-surface);border:none;padding:0;font-family:inherit;color:var(--mv-on);transition:background-color 200ms cubic-bezier(.2,0,0,1)}
#mail-view-global-toggle:hover{background:var(--mv-surface-2)}
#mail-view-global-toggle:focus-visible{outline:none;box-shadow:0 0 0 2px var(--mv-surface-low),0 0 0 4px var(--mv-halo)}
.mail-view-top-logo{width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;color:var(--mv-on)}
.mail-view-top-dot{position:absolute;bottom:5px;right:5px;width:8px;height:8px;border-radius:50%;background:var(--mv-primary);box-shadow:0 0 0 2px var(--mv-surface);transition:background-color 200ms cubic-bezier(.2,0,0,1)}
.mail-view-top-panel{--mv-bg:#f6f8fc;--mv-surface:#e8f0fe;--mv-surface-2:#d3e3fd;--mv-surface-low:#ffffff;--mv-on:#202124;--mv-on-dim:#444746;--mv-on-mute:#5f6368;--mv-inverse:#202124;--mv-primary:#1a73e8;--mv-on-primary:#ffffff;--mv-primary-hover:#1765cc;--mv-primary-container:#d3e3fd;--mv-on-primary-container:#041e49;--mv-secondary-container:#e8f0fe;--mv-border:#dadce0;--mv-ring:#1a73e8;--mv-track-off:#dadce0;--mv-on-error:#ffffff;--mv-error:#b3261e;--mv-error-container:#f9dedc;--mv-on-error-container:#410e0b;--mv-halo:rgba(26,115,232,.55);position:fixed;width:272px;max-width:calc(100vw - 16px);background:var(--mv-bg);color:var(--mv-on);border:none;border-radius:28px;box-shadow:0 24px 48px rgba(0,0,0,.5),0 4px 12px rgba(0,0,0,.4);z-index:2147483647;overflow:hidden;font-family:"Google Sans Text","Google Sans",Roboto,-apple-system,BlinkMacSystemFont,Arial,sans-serif;animation:mail-view-top-in 200ms cubic-bezier(.2,0,0,1)}
@keyframes mail-view-top-in{from{opacity:0;transform:translateY(-6px) scale(.97)}to{opacity:1;transform:none}}
.mail-view-top-head{display:flex;align-items:center;justify-content:space-between;padding:16px 16px 10px}
.mail-view-top-brand{display:flex;align-items:center;gap:9px;min-width:0}
.mail-view-top-logo28{width:40px;height:40px;border-radius:50%;background:var(--mv-surface);color:var(--mv-on);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}
.mail-view-top-name{font-size:13px;font-weight:700;color:var(--mv-on);line-height:1.2}
.mail-view-top-close{width:32px;height:32px;margin-right:-4px;background:transparent;border:none;cursor:pointer;color:var(--mv-on-dim);display:flex;align-items:center;justify-content:center;padding:0;border-radius:50%;flex-shrink:0;font-family:inherit;line-height:0;transition:background-color 200ms cubic-bezier(.2,0,0,1),color 200ms cubic-bezier(.2,0,0,1)}
.mail-view-top-close:hover{background:var(--mv-surface);color:var(--mv-on)}
.mail-view-top-close:focus-visible{outline:none;box-shadow:0 0 0 2px var(--mv-bg),0 0 0 4px var(--mv-halo)}
.mail-view-top-stats{display:flex;padding:10px 16px 12px;gap:8px}
.mail-view-top-card{flex:1;display:flex;flex-direction:column;align-items:center;background:var(--mv-surface);border:none;border-radius:28px;padding:12px 8px 10px;gap:4px;text-align:center}
.mail-view-top-card-icon{display:flex;color:var(--mv-on-dim)}
.mail-view-top-card-rate .mail-view-top-card-icon{color:var(--mv-on)}
.mail-view-top-card-value{font-size:18px;font-weight:700;color:var(--mv-on);line-height:1}
.mail-view-top-card-label{font-size:10px;color:var(--mv-on-mute);font-weight:500;line-height:1.3}
.mail-view-top-card-rate .mail-view-top-card-label{color:var(--mv-on-dim)}
.mail-view-top-toggle-row{display:flex;align-items:center;justify-content:space-between;padding:12px 16px}
.mail-view-top-toggle-title{font-size:13px;font-weight:600;color:var(--mv-on)}
.mail-view-top-toggle-sub{font-size:11px;color:var(--mv-on-mute);margin-top:1px}
.mail-view-top-toggle-sub[data-on="true"]{color:var(--mv-on)}
.mail-view-top-switch{position:relative;display:inline-block;width:40px;height:22px;cursor:pointer;flex-shrink:0}
.mail-view-top-switch input{opacity:0;width:0;height:0;position:absolute}
.mail-view-top-switch:focus-within{outline:none}
.mail-view-top-slider{position:absolute;top:0;left:0;right:0;bottom:0;background:var(--mv-track-off);border-radius:999px;transition:background-color 200ms cubic-bezier(.2,0,0,1),box-shadow 200ms cubic-bezier(.2,0,0,1)}
.mail-view-top-switch:focus-within .mail-view-top-slider{box-shadow:0 0 0 2px var(--mv-bg),0 0 0 4px var(--mv-halo)}
.mail-view-top-sliderknob{position:absolute;height:18px;width:18px;left:2px;bottom:2px;background:var(--mv-surface-low);border-radius:50%;transition:transform 200ms cubic-bezier(.2,0,0,1),background-color 200ms cubic-bezier(.2,0,0,1);box-shadow:0 1px 3px rgba(0,0,0,.4)}
.mail-view-top-switch[data-on="true"] .mail-view-top-slider{background:var(--mv-primary)}
.mail-view-top-switch[data-on="true"] .mail-view-top-sliderknob{transform:translateX(18px);background:var(--mv-on-primary)}
.mail-view-top-switch[data-disabled="true"]{opacity:.55;cursor:default}
.mail-view-top-links{padding:6px 8px 10px}
.mail-view-top-link{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;box-sizing:border-box;min-height:40px;padding:9px 12px;border:none;border-radius:999px;background:transparent;color:var(--mv-on-dim);font-size:13px;font-weight:500;cursor:pointer;font-family:inherit;text-align:left;transition:background-color 200ms cubic-bezier(.2,0,0,1),color 200ms cubic-bezier(.2,0,0,1)}
.mail-view-top-link:hover{background:var(--mv-surface);color:var(--mv-on)}
.mail-view-top-link:focus-visible{outline:none;box-shadow:0 0 0 2px var(--mv-bg),0 0 0 4px var(--mv-halo)}
.mail-view-top-link-left{display:flex;align-items:center;gap:9px}
.mail-view-top-link-ext{color:var(--mv-on-mute);display:flex}
.mail-view-top-status{display:none;margin:0 16px 10px;padding:10px 14px;border-radius:28px;font-size:11px;line-height:1.4;color:var(--mv-on-error-container);background:var(--mv-error-container)}
.mail-view-top-status[data-show="true"]{display:block}
.mail-view-top-foot{padding:10px 16px 14px;display:flex;align-items:center;justify-content:space-between}
.mail-view-top-foot-name{font-size:11px;color:var(--mv-on-mute)}
.mail-view-top-foot-ver{font-size:10px;color:var(--mv-on-mute)}
@media (prefers-color-scheme: dark){.mail-view-top-panel,#mail-view-global-toggle{--mv-bg:#111111;--mv-surface:#2c2c2c;--mv-surface-2:#3a3a3a;--mv-surface-low:#1c1c1c;--mv-on:#f5f5f5;--mv-on-dim:#c7c9c7;--mv-on-mute:#a8aba8;--mv-inverse:#111111;--mv-primary:#a8c7fa;--mv-on-primary:#0a305f;--mv-primary-hover:#d3e3fd;--mv-primary-container:#004a77;--mv-on-primary-container:#d3e3fd;--mv-secondary-container:#2c2c2c;--mv-border:#444746;--mv-ring:#a8c7fa;--mv-track-off:#4a4a4a;--mv-on-error:#690005;--mv-error:#ffb4ab;--mv-error-container:#93000a;--mv-on-error-container:#ffdad6;--mv-halo:rgba(168,199,250,.65)}}`;

  let topSettings = null;
  let topSettingsLoaded = false;
  let topPanel = null;
  let topPanelRefs = null;
  let topOutsideHandler = null;
  let topKeyHandler = null;
  let topButtonEl = null;

  function topSvg(name, size) {
    const pathsTop = {
      mail: '<path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/>',
      eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
      grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
      external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
      x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'
    };
    const span = document.createElement("span");
    span.setAttribute("aria-hidden", "true");
    span.style.display = "inline-flex";
    if (name === "mailbox") {
      span.innerHTML = '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="' + MAILBOX_PATH + '"/></svg>';
      return span;
    }
    span.innerHTML = '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (pathsTop[name] || "") + "</svg>";
    return span;
  }

  function ensureTopStyles() {
    if (document.getElementById("mail-view-topbar-styles")) return;
    const style = document.createElement("style");
    style.id = "mail-view-topbar-styles";
    style.textContent = TOPBAR_STYLES;
    document.head.append(style);
  }

  function topLogoUrl() {
    try { return chrome.runtime.getURL("icons/icon48.png"); } catch (_) { return ""; }
  }

  const MAILBOX_PATH = "M6 14V10H4Q4 10 4 10Q4 10 4 10V20Q4 20 4 20Q4 20 4 20H20Q20 20 20 20Q20 20 20 20V10Q20 10 20 10Q20 10 20 10H10V8H20Q20.825 8 21.413 8.587Q22 9.175 22 10V20Q22 20.825 21.413 21.413Q20.825 22 20 22H4Q3.175 22 2.588 21.413Q2 20.825 2 20V10Q2 9.175 2.588 8.587Q3.175 8 4 8H6V2H14V6H8V14ZM4 10V14V10Q4 10 4 10Q4 10 4 10V20Q4 20 4 20Q4 20 4 20Q4 20 4 20Q4 20 4 20V10Q4 10 4 10Q4 10 4 10Z";

  function makeTopLogo(sizeClass) {
    const big = sizeClass === "mail-view-top-logo28";
    const wrap = ownEl("span", sizeClass);
    wrap.style.display = "inline-flex";
    wrap.style.alignItems = "center";
    wrap.style.justifyContent = "center";
    wrap.style.flexShrink = "0";
    const px = big ? 28 : 22;
    wrap.innerHTML = '<svg width="' + px + '" height="' + px + '" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="' + MAILBOX_PATH + '"/></svg>';
    return wrap;
  }

  function topDotColor() {
    if (!topSettingsLoaded || !topSettings) return "var(--mv-error)";
    return topSettings.globalTrackingEnabled ? "var(--mv-primary)" : "var(--mv-on-mute)";
  }

  function paintTopButton() {
    if (!topButtonEl) return;
    const dot = topButtonEl.querySelector(".mail-view-top-dot");
    if (dot) dot.style.background = topDotColor();
    topButtonEl.title = !topSettingsLoaded
      ? "Mail Receipts (connecting...)"
      : topSettings.globalTrackingEnabled ? "Mail Receipts - tracking on" : "Mail Receipts - tracking off";
  }

  function paintTopPanelToggle() {
    if (!topPanelRefs || !topSettings) return;
    const on = Boolean(topSettings.globalTrackingEnabled);
    topPanelRefs.toggleInput.checked = on;
    topPanelRefs.switch.dataset.on = String(on);
    topPanelRefs.sub.textContent = on ? "Tracking is active" : "Tracking is paused";
    topPanelRefs.sub.dataset.on = String(on);
  }

  function topPanelStatus(message) {
    if (!topPanelRefs) return;
    if (message) {
      topPanelRefs.status.textContent = message;
      topPanelRefs.status.dataset.show = "true";
    } else {
      topPanelRefs.status.textContent = "";
      topPanelRefs.status.dataset.show = "false";
    }
  }

  function applyTopSettings(data) {
    if (!data || typeof data !== "object") return;
    const next = {};
    for (const key of ["globalTrackingEnabled", "linkTrackingEnabled", "reminder24Enabled", "reminder48Enabled", "reminder72Enabled", "autoTrackEnabled"]) {
      if (typeof data[key] === "boolean") next[key] = data[key];
    }
    if (!Object.keys(next).length) return;
    topSettings = Object.assign({}, topSettings || {}, next);
    topSettingsLoaded = true;
    paintTopButton();
    paintTopPanelToggle();
  }

  async function refreshTopSettings() {
    try {
      const response = await chrome.runtime.sendMessage({ type: "SERVICE_GET_SETTINGS" });
      if (response?.ok) {
        applyTopSettings(response.data);
        return true;
      }
      throw new Error(response?.error || "Settings unavailable");
    } catch (error) {
      topSettingsLoaded = false;
      paintTopButton();
      if (topPanelRefs) {
        topPanelRefs.toggleInput.disabled = true;
        topPanelRefs.switch.dataset.disabled = "true";
        topPanelRefs.sub.textContent = "Connect Mail Receipts in the side panel";
        topPanelRefs.sub.dataset.on = "false";
        topPanelStatus("Could not reach the Mail Receipts service. Open the side panel to connect it, then reopen this menu.");
      }
      return false;
    }
  }

  function topStats(rows) {
    if (!Array.isArray(rows)) return { tracked: "-", rate: "-" };
    const sent = rows.filter(row => row && row.sentAt && Date.parse(row.sentAt) <= Date.now());
    const opened = sent.filter(row => {
      const opens = Number(row.openCount);
      const clicks = Number(row.clickCount);
      return (Number.isFinite(opens) && opens > 0) || (Number.isFinite(clicks) && clicks > 0) || row.firstOpenAt || row.lastOpenAt;
    });
    return {
      tracked: String(sent.length),
      rate: sent.length ? Math.round((opened.length / sent.length) * 100) + "%" : "-"
    };
  }

  async function refreshTopStats() {
    if (!topPanelRefs) return;
    try {
      const response = await chrome.runtime.sendMessage({ type: "SERVICE_LIST" });
      if (!response?.ok) throw new Error("list unavailable");
      const stats = topStats(response.data?.rows);
      topPanelRefs.tracked.textContent = stats.tracked;
      topPanelRefs.rate.textContent = stats.rate;
    } catch (_) {
      topPanelRefs.tracked.textContent = "-";
      topPanelRefs.rate.textContent = "-";
    }
  }

  function closeTopPanel() {
    if (topPanel) topPanel.remove();
    topPanel = null;
    topPanelRefs = null;
    if (topOutsideHandler) {
      document.removeEventListener("click", topOutsideHandler, true);
      topOutsideHandler = null;
    }
    if (topKeyHandler) {
      document.removeEventListener("keydown", topKeyHandler);
      topKeyHandler = null;
    }
  }

  async function openPanelFromTop() {
    topPanelStatus("");
    try {
      const response = await chrome.runtime.sendMessage({ type: "SERVICE_OPEN_PANEL" });
      if (!response?.ok) throw new Error(response?.error || "Could not open the side panel.");
      closeTopPanel();
      return true;
    } catch (error) {
      topPanelStatus((error?.message || "Could not open the side panel.") + " Use the Mail Receipts toolbar icon to open it.");
      return false;
    }
  }

  function toggleTopPanel(anchor) {
    if (topPanel) {
      closeTopPanel();
      return;
    }
    ensureTopStyles();
    const rect = anchor.getBoundingClientRect();
    const panel = ownEl("div", "mail-view-top-panel");
    panel.id = "mail-view-global-panel";
    panel.style.top = Math.round(rect.bottom + 6) + "px";
    panel.style.right = Math.round(Math.max(8, window.innerWidth - rect.right)) + "px";

    const head = ownEl("div", "mail-view-top-head");
    const brand = ownEl("div", "mail-view-top-brand");
    brand.append(makeTopLogo("mail-view-top-logo28"));
    const nameBox = ownEl("div");
    nameBox.append(ownEl("div", "mail-view-top-name", "Mail Receipts"));
    brand.append(nameBox);
    const closeBtn = ownEl("button", "mail-view-top-close");
    closeBtn.type = "button";
    closeBtn.title = "Close";
    closeBtn.setAttribute("aria-label", "Close Mail Receipts menu");
    closeBtn.append(topSvg("x", 20));
    closeBtn.addEventListener("click", event => { event.stopPropagation(); closeTopPanel(); });
    head.append(brand, closeBtn);

    const statsRow = ownEl("div", "mail-view-top-stats");
    const trackedCard = ownEl("div", "mail-view-top-card");
    const trackedIcon = ownEl("div", "mail-view-top-card-icon");
    trackedIcon.append(topSvg("mailbox", 18));
    const trackedValue = ownEl("div", "mail-view-top-card-value", "-");
    const trackedLabel = ownEl("div", "mail-view-top-card-label", "Emails Tracked");
    trackedCard.append(trackedIcon, trackedValue, trackedLabel);
    const rateCard = ownEl("div", "mail-view-top-card mail-view-top-card-rate");
    const rateIcon = ownEl("div", "mail-view-top-card-icon");
    rateIcon.append(topSvg("eye", 18));
    const rateValue = ownEl("div", "mail-view-top-card-value", "-");
    const rateLabel = ownEl("div", "mail-view-top-card-label", "Opening Rate");
    rateCard.append(rateIcon, rateValue, rateLabel);
    statsRow.append(trackedCard, rateCard);

    const toggleRow = ownEl("div", "mail-view-top-toggle-row");
    const toggleTexts = ownEl("div");
    toggleTexts.append(ownEl("div", "mail-view-top-toggle-title", "Email Tracking"));
    const sub = ownEl("div", "mail-view-top-toggle-sub", topSettingsLoaded && topSettings
      ? (topSettings.globalTrackingEnabled ? "Tracking is active" : "Tracking is paused")
      : "Tracking is paused");
    toggleTexts.append(sub);
    const switchLabel = ownEl("label", "mail-view-top-switch");
    switchLabel.dataset.on = String(Boolean(topSettings?.globalTrackingEnabled));
    const toggleInput = document.createElement("input");
    toggleInput.type = "checkbox";
    toggleInput.checked = Boolean(topSettings?.globalTrackingEnabled);
    toggleInput.setAttribute("aria-label", "Email Tracking");
    toggleInput.setAttribute("role", "switch");
    const slider = ownEl("span", "mail-view-top-slider");
    slider.append(ownEl("span", "mail-view-top-sliderknob"));
    switchLabel.append(toggleInput, slider);
    toggleInput.addEventListener("change", () => {
      const next = toggleInput.checked;
      const previous = Boolean(topSettings?.globalTrackingEnabled);
      topPanelStatus("");
      toggleInput.disabled = true;
      switchLabel.dataset.disabled = "true";
      toggleInput.checked = next;
      switchLabel.dataset.on = String(next);
      sub.textContent = next ? "Tracking is active" : "Tracking is paused";
      sub.dataset.on = String(next);
      (async () => {
        try {
          const response = await chrome.runtime.sendMessage({
            type: "SERVICE_UPDATE_SETTINGS",
            settings: { globalTrackingEnabled: next }
          });
          if (!response?.ok) throw new Error(response?.error || "Could not update tracking.");
          applyTopSettings(response.data || { globalTrackingEnabled: next });
          try {
            window.dispatchEvent(new CustomEvent("mail-view-settings-changed", {
              detail: { settings: Object.assign({}, topSettings || {}) }
            }));
          } catch (_) {}
        } catch (error) {
          toggleInput.checked = previous;
          switchLabel.dataset.on = String(previous);
          sub.textContent = previous ? "Tracking is active" : "Tracking is paused";
          sub.dataset.on = String(previous);
          topPanelStatus(error?.message || "Could not update tracking. The setting was not changed.");
        } finally {
          toggleInput.disabled = false;
          switchLabel.dataset.disabled = "false";
        }
      })();
    });
    toggleRow.append(toggleTexts, switchLabel);

    const status = ownEl("div", "mail-view-top-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");

    const links = ownEl("div", "mail-view-top-links");
    const dashboardBtn = ownEl("button", "mail-view-top-link");
    dashboardBtn.type = "button";
    const dashLeft = ownEl("span", "mail-view-top-link-left");
    const dashIcon = ownEl("span");
    dashIcon.style.color = "var(--mv-on-dim)";
    dashIcon.style.display = "flex";
    dashIcon.append(topSvg("grid", 18));
    dashLeft.append(dashIcon, ownEl("span", "", "Open Dashboard"));
    const dashExt = ownEl("span", "mail-view-top-link-ext");
    dashExt.append(topSvg("external", 11));
    dashboardBtn.append(dashLeft, dashExt);
    dashboardBtn.addEventListener("click", event => { event.stopPropagation(); void openPanelFromTop(); });
    links.append(dashboardBtn);

    const foot = ownEl("div", "mail-view-top-foot");
    foot.append(ownEl("span", "mail-view-top-foot-name", "Mail Receipts"));
    let version = "";
    try { version = chrome.runtime.getManifest?.().version || ""; } catch (_) { version = ""; }
    foot.append(ownEl("span", "mail-view-top-foot-ver", version ? "v" + version : ""));

    panel.append(head, statsRow, toggleRow, status, links, foot);
    document.body.append(panel);
    topPanel = panel;
    topPanelRefs = {
      tracked: trackedValue,
      rate: rateValue,
      sub,
      toggleInput,
      switch: switchLabel,
      status
    };
    paintTopPanelToggle();

    topOutsideHandler = event => {
      if (!panel.contains(event.target) && !anchor.contains(event.target)) closeTopPanel();
    };
    topKeyHandler = event => {
      if (event.key === "Escape") closeTopPanel();
    };
    setTimeout(() => {
      if (topPanel === panel) {
        document.addEventListener("click", topOutsideHandler, true);
        document.addEventListener("keydown", topKeyHandler);
      }
    }, 0);
    void refreshTopSettings();
    void refreshTopStats();
  }

  function findTopBarSlot() {
    const anchorSelectors = [
      '[aria-label*="Google Account" i]',
      '[data-email]',
      'img[alt*="Google Account" i]'
    ];
    const anchors = [];
    for (const selector of anchorSelectors) {
      for (const element of document.querySelectorAll(selector)) {
        if (isVisible(element) && !anchors.includes(element)) anchors.push(element);
      }
    }
    for (const anchor of anchors) {
      const anchorLabel = [anchor.getAttribute("aria-label"), anchor.getAttribute("data-email"), anchor.getAttribute("alt")]
        .filter(Boolean).join(" ");
      const isAccount = /google account/i.test(anchorLabel) || /@/.test(anchorLabel);
      if (!isAccount) continue;
      let child = anchor;
      let node = anchor.parentElement;
      let depth = 0;
      while (node && depth < 7) {
        depth += 1;
        const rect = node.getBoundingClientRect();
        if (rect.top < 140 && node.children.length >= 2 && rect.width > 80) {
          let display = "";
          try { display = getComputedStyle(node).display; } catch (_) { display = ""; }
          const flexLike = display === "flex" || display === "inline-flex";
          const interactiveAncestor = node.closest('button, a, [role="button"], [role="menu"], [role="menuitem"], [role="dialog"]');
          const selfInteractive = node.matches && node.matches('button, a, [role="button"], [role="menuitem"]');
          if (flexLike && !interactiveAncestor && !selfInteractive) {
            const labels = new Set();
            for (const el of node.querySelectorAll('button, [role="button"], a, [aria-label]')) {
              const label = [el.getAttribute("aria-label"), el.getAttribute("data-tooltip"), el.title, el.innerText, el.textContent]
                .filter(Boolean).join(" ").toLowerCase();
              for (const marker of ["google account", "google apps", "help", "settings", "support", "chat", "calendar", "drive", "meet"]) {
                if (label.includes(marker)) labels.add(marker);
              }
            }
            if (labels.size >= 2) {
              return { container: node, before: child };
            }
          }
        }
        child = node;
        node = node.parentElement;
      }
    }
    return null;
  }

  function ensureTopBarToggle() {
    if (document.getElementById("mail-view-global-toggle")) {
      topButtonEl = document.getElementById("mail-view-global-toggle");
      return;
    }
    if (!document.body) return;
    const slot = findTopBarSlot();
    if (!slot || !slot.container.isConnected) return;
    ensureTopStyles();
    const button = document.createElement("button");
    button.type = "button";
    button.id = "mail-view-global-toggle";
    button.setAttribute("aria-label", "Mail Receipts");
    button.append(makeTopLogo("mail-view-top-logo"));
    button.append(ownEl("span", "mail-view-top-dot"));
    button.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      toggleTopPanel(button);
    });
    slot.container.insertBefore(button, slot.before || null);
    topButtonEl = button;
    paintTopButton();
    if (!topSettingsLoaded) void refreshTopSettings();
  }

  function currentGmailAccountEmail() {
    try {
      const nodes = document.querySelectorAll('[aria-label*="Google Account" i], a[href*="SignOutOptions"], [data-email]');
      for (const node of nodes) {
        const raw = [
          node.getAttribute("data-email"),
          node.getAttribute("aria-label"),
          node.getAttribute("title")
        ].filter(Boolean).join(" ");
        const match = raw.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
        if (match) return match[0].toLowerCase();
      }
      const titleMatch = String(document.title || "").match(/-\s*([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})\s*-/i);
      if (titleMatch) return titleMatch[1].toLowerCase();
    } catch (_) {}
    return "";
  }

  function stripOwnPixels() {
    try {
      const main = document.querySelector('[role="main"]');
      if (!main) return;
      const inOwnFolder = isSentView() || isScheduledView();
      if (!inOwnFolder && !ownFetchedAt) {
        void refreshOwnRows();
        return;
      }
      const viewer = inOwnFolder ? "" : currentGmailAccountEmail();
      for (const img of main.querySelectorAll('img[src*="/p/"]')) {
        const src = img.getAttribute("src") || img.src || "";
        const match = src.match(/\/p\/([0-9a-f-]{36})\.gif(?:[?#]|$)/i);
        if (!match) continue;
        if (inOwnFolder) {
          img.remove();
          continue;
        }
        const record = ownRows.find(item => item && item.id === match[1]);
        if (!record) continue;
        const recipients = Array.isArray(record.recipients)
          ? record.recipients.map(r => String(r || "").trim().toLowerCase()).filter(Boolean)
          : [];
        // If this Gmail tab belongs to one of the message's recipients (e.g. a
        // secondary account open in the same browser), leave the pixel intact
        // so opening the received email records the open.
        if (viewer && recipients.includes(viewer)) continue;
        if (viewer) img.remove();
      }
    } catch (_) {}
  }

  window.addEventListener("mail-view-settings-changed", event => {
    const settings = event.detail?.settings;
    if (settings) {
      applyTopSettings(settings);
      if (topPanelRefs) {
        topPanelRefs.toggleInput.disabled = false;
        topPanelRefs.switch.dataset.disabled = "false";
        topPanelRefs.status.dataset.show = "false";
      }
    }
  });


  publishIfChanged();
})();
