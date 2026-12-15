(() => {
  "use strict";

  const MESSAGE_GET_SNAPSHOT = "GET_SNAPSHOT";
  const MESSAGE_SNAPSHOT_UPDATED = "SNAPSHOT_UPDATED";
  const SENT_ROUTE = /^#sent(?:[/?]|$)/i;
  const MAX_FIELD_LENGTH = 300;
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
    const dateElement = row.querySelector(".xW [title], .xW");
    if (!dateElement || !isVisible(dateElement)) return "";
    return cleanText(dateElement.getAttribute("title") || dateElement.innerText || dateElement.textContent);
  }

  function isSentView() {
    return SENT_ROUTE.test(window.location.hash || "");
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
    return `${window.location.origin}${window.location.pathname}${view === "sent" ? "#sent" : ""}`;
  }

  function buildSnapshot() {
    const view = isSentView() ? "sent" : "other";
    const snapshot = {
      type: "SNAPSHOT",
      url: getPageUrl(view),
      view,
      capturedAt: Date.now(),
      rows: []
    };

    // Never inspect message rows outside Gmail's Sent view.
    if (view !== "sent") return snapshot;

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
        recipient: visibleText(row, [".yW", '[email]']) || null,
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

  function publishIfChanged() {
    const snapshot = buildSnapshot();
    const fingerprint = JSON.stringify({
      url: snapshot.url,
      view: snapshot.view,
      rows: snapshot.rows
    });
    if (fingerprint === lastPublishedFingerprint) return;
    lastPublishedFingerprint = fingerprint;
    sendSnapshotUpdate(snapshot);
  }

  function schedulePublish() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(publishIfChanged, MUTATION_DEBOUNCE_MS);
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || message?.type !== MESSAGE_GET_SNAPSHOT) return false;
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

  publishIfChanged();
})();
