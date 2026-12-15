(() => {
  "use strict";

  const MESSAGE_GET_SNAPSHOT = "GET_SNAPSHOT";
  const MESSAGE_SNAPSHOT_UPDATED = "SNAPSHOT_UPDATED";
  const SENT_ROUTE = /^#sent(?:[/?]|$)/i;
  const SCHEDULED_ROUTE = /^#scheduled(?:[/?]|$)/i;
  const SENT_SEARCH_ROUTE = /^#search\/(?:[^#]*?[\s+/])?in:sent(?:$|[\s+/?&])/i;
  const SCHEDULED_SEARCH_ROUTE = /^#search\/(?:[^#]*?[\s+/])?in:scheduled(?:$|[\s+/?&])/i;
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

  function stripOwnBadges() {
    document.querySelectorAll(".mail-view-own-cell").forEach(cell => cell.remove());
    document.querySelectorAll(".mail-view-own-badge").forEach(badge => badge.remove());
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
    stripOwnPixels();
    if (!isSentView() && !isScheduledView()) stripOwnBadges();
    ensureTopBarToggle();
    const snapshot = buildSnapshot();
    const fingerprint = JSON.stringify({
      url: snapshot.url,
      view: snapshot.view,
      rows: snapshot.rows
    });
    if (fingerprint === lastPublishedFingerprint) return;
    lastPublishedFingerprint = fingerprint;
    sendSnapshotUpdate(snapshot);
    void renderOwnBadges();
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

  // Own tracking service: Sent badges and detail timeline.
  const OWN_CACHE_MS = 30000;
  const OWN_STYLES = `
.mail-view-own-badge{font-family:inherit;font-size:11px;font-weight:600;line-height:1;padding:4px 10px;margin-right:8px;border-radius:9999px;border:1px solid transparent;cursor:pointer;vertical-align:middle;white-space:nowrap}
.mail-view-own-badge[data-state="opened"]{background:#dcfce7;color:#166534}
.mail-view-own-badge[data-state="clicked"]{background:#dbeafe;color:#1e40af}
.mail-view-own-badge[data-state="unopened"]{background:#e2e8f0;color:#475569;border-color:#cbd5e1}
.mail-view-own-badge[data-state="untracked"]{background:#f8fafc;color:#94a3b8;border-color:#cbd5e1;border-style:dashed}
.mail-view-own-badge[data-state="tracked"]{background:#dcfce7;color:#166534}
.mail-view-own-cell{white-space:nowrap;padding:6px 4px;vertical-align:middle}
.mail-view-own-cell .mail-view-own-badge{margin-right:0}
.mail-view-own-overlay{position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;font-family:inherit}
.mail-view-own-panel{background:#fff;color:#0f172a;width:90%;max-width:560px;max-height:80vh;overflow:auto;border-radius:16px;box-shadow:0 20px 50px rgba(15,23,42,.25)}
.mail-view-own-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:20px 24px;border-bottom:1px solid #e2e8f0}
.mail-view-own-title{margin:0;font-size:16px;font-weight:650;line-height:1.35;overflow-wrap:anywhere}
.mail-view-own-close{flex:0 0 auto;width:30px;height:30px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;color:#475569;font-size:15px;cursor:pointer;line-height:1}
.mail-view-own-body{padding:16px 24px 22px;font-size:13px}
.mail-view-own-stats{display:flex;flex-wrap:wrap;gap:6px 14px;color:#475569;font-weight:600}
.mail-view-own-heading{margin:16px 0 6px;font-size:11px;font-weight:700;letter-spacing:.03em;color:#64748b;text-transform:uppercase}
.mail-view-own-links{margin:0;padding:0;list-style:none;display:grid;gap:5px}
.mail-view-own-link-url{display:block;color:#2563eb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mail-view-own-link-count{color:#94a3b8;font-size:11px}
.mail-view-own-timeline{margin:0;padding-left:18px;display:grid;gap:6px}
.mail-view-own-time{margin-left:8px;color:#94a3b8}
.mail-view-own-eventurl{display:block;color:#2563eb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mail-view-own-empty{color:#64748b;margin:0}
@media (prefers-color-scheme:dark){.mail-view-own-panel{background:#1e293b;color:#f1f5f9}.mail-view-own-head{border-bottom-color:#334155}.mail-view-own-close{background:#0f172a;color:#cbd5e1;border-color:#334155}.mail-view-own-stats{color:#cbd5e1}}
`;

  let ownRows = [];
  let ownFetchedAt = 0;
  let ownFetchPromise = null;
  let ownModal = null;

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
      .replace(/^((re|aw|fwd?)\s*:\s*)+/i, "")
      .trim();
  }

  function ownEmailTokens(value) {
    return new Set(String(value || "").toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) || []);
  }

  function matchOwnRecord(subject, recipient) {
    const needle = normalizeOwnSubject(subject);
    if (!needle) return null;
    const tokens = ownEmailTokens(recipient);
    const recipientText = String(recipient || "").toLowerCase();
    let best = null;
    let bestScore = -1;
    let bestStamp = -1;
    for (const record of ownRows) {
      if (!record || typeof record !== "object") continue;
      if (normalizeOwnSubject(record.subject) !== needle) continue;
      let score = 1;
      const recipients = Array.isArray(record.recipients) ? record.recipients : [];
      for (const item of recipients) {
        const itemTokens = ownEmailTokens(item);
        if (tokens.size && [...itemTokens].some(token => tokens.has(token))) score = Math.max(score, 3);
        else if (recipientText && typeof item === "string" && item.trim() &&
          recipientText.includes(item.trim().toLowerCase())) score = Math.max(score, 2);
      }
      const stamp = Date.parse(record.sentAt || record.createdAt || "") || 0;
      if (score > bestScore || (score === bestScore && stamp > bestStamp)) {
        best = record;
        bestScore = score;
        bestStamp = stamp;
      }
    }
    return best;
  }

  function ownBadgeFor(record) {
    const opens = Number(record.openCount);
    const clicks = Number(record.clickCount);
    if (Number.isFinite(clicks) && clicks > 0) return {state: "clicked", label: `Clicked ${clicks}x`};
    if ((Number.isFinite(opens) && opens > 0) || record.firstOpenAt || record.lastOpenAt) {
      return {state: "opened", label: `Opened ${Number.isFinite(opens) && opens > 0 ? opens : 1}x`};
    }
    if (!record.sentAt) return {state: "untracked", label: "Untracked"};
    if (Date.parse(record.sentAt) > Date.now()) return {state: "tracked", label: "Tracked"};
    return {state: "unopened", label: "Unopened"};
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
    return date.toLocaleString([], {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"});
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
    stats.append(ownEl("span", "", badge.label));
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
        item.append(ownEl("span", "mail-view-own-time", ownModalDate(entry.at)));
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
    const closeButton = ownEl("button", "mail-view-own-close", "×");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "Close tracking details");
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
        body.replaceChildren(ownEl("p", "mail-view-own-empty", "Tracking details are unavailable right now. Check your service connection in the Mail View panel."));
      }
    }
  }

  async function renderOwnBadges() {
    const kind = ownPageKind();
    if (!kind) { stripOwnBadges(); return; }
    ensureOwnStyles();
    if (Date.now() - ownFetchedAt > OWN_CACHE_MS) await refreshOwnRows();
    const main = document.querySelector('[role="main"]');
    if (!main) return;
    const nowMs = Date.now();
    for (const row of main.querySelectorAll("tr.zA")) {
      if (!isVisible(row)) continue;
      const subject = visibleText(row, [".bog", "[data-subject]"]) || "";
      const recipient = visibleText(row, [".yW", "[email]"]) || "";
      let record = matchOwnRecord(subject, recipient);
      // Eligibility by page: Sent matches only records already sent; Scheduled only future-dated.
      if (record) {
        const sentMs = record.sentAt ? Date.parse(record.sentAt) : NaN;
        if (kind === "sent" && !(Number.isFinite(sentMs) && sentMs <= nowMs)) record = null;
        if (kind === "scheduled" && !(Number.isFinite(sentMs) && sentMs > nowMs)) record = null;
      }
      let badgeInfo;
      if (!record) badgeInfo = {state: "untracked", label: "Untracked"};
      else if (kind === "scheduled") badgeInfo = {state: "tracked", label: "Tracked"};
      else badgeInfo = ownBadgeFor(record);
      const signature = kind + "|" + (record ? record.id : "none") + "|" + badgeInfo.state + "|" + badgeInfo.label;
      const existingCell = row.querySelector(".mail-view-own-cell");
      const existing = existingCell ? existingCell.querySelector(".mail-view-own-badge") : null;
      if (existingCell && existing && existing.dataset.mailViewSignature === signature) continue;
      if (existingCell) existingCell.remove();
      const dateCell = row.querySelector(".xW");
      const cellTag = dateCell && dateCell.tagName === "TD" ? "td" : (row.querySelector("td") ? "td" : "div");
      const ownCell = document.createElement(cellTag);
      ownCell.className = "mail-view-own-cell";
      let badgeEl;
      if (record) {
        badgeEl = document.createElement("button");
        badgeEl.type = "button";
        badgeEl.title = "View tracking details";
        badgeEl.addEventListener("click", event => {
          event.stopPropagation();
          void openOwnModal(record, subject);
        });
      } else {
        badgeEl = document.createElement("span");
        badgeEl.title = "No Mail View tracking record for this message";
      }
      badgeEl.className = "mail-view-own-badge";
      badgeEl.dataset.state = badgeInfo.state;
      badgeEl.dataset.mailViewSignature = signature;
      badgeEl.textContent = badgeInfo.label;
      ownCell.appendChild(badgeEl);
      if (dateCell && dateCell.parentNode === row) row.insertBefore(ownCell, dateCell);
      else if (dateCell && dateCell.parentNode) dateCell.parentNode.insertBefore(ownCell, dateCell);
      else row.appendChild(ownCell);
    }
  }

  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === "SERVICE_OPEN_EVENT" ||
        message?.type === "SERVICE_CLICK_EVENT" ||
        message?.type === "SERVICE_SENT_CONFIRMED") {
      ownFetchedAt = 0;
      void renderOwnBadges();
    }
  });


  // Gmail top-bar Mail View toggle and anchored panel.
  // Visual tokens reimplemented from measured reference values (272px panel,
  // 16px radius, 36px top-bar button, 40x22 switch). Identity, icon, data and
  // transports are Mail View's own (SERVICE_* messages over serviceConfig).

  const TOPBAR_STYLES = `
#mail-view-global-toggle{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:50%;cursor:pointer;margin:0 4px;position:relative;flex-shrink:0;background:transparent;border:none;padding:0;font-family:inherit}
#mail-view-global-toggle:hover{background:#f1f3f4}
.mail-view-top-logo{width:22px;height:22px;border-radius:4px;display:block;object-fit:contain}
.mail-view-top-fallback{width:22px;height:22px;border-radius:5px;background:#0f172a;color:#fff;display:none;align-items:center;justify-content:center;font-size:9px;font-weight:700;letter-spacing:.02em}
.mail-view-top-dot{position:absolute;bottom:4px;right:4px;width:8px;height:8px;border-radius:50%;background:#f59e0b;border:1.5px solid #fff;transition:background .2s ease}
.mail-view-top-panel{position:fixed;width:272px;max-width:calc(100vw - 16px);background:#fff;color:#0f172a;border:1px solid #e2e8f0;border-radius:16px;box-shadow:0 8px 32px rgba(15,23,42,.13),0 2px 8px rgba(15,23,42,.07);z-index:2147483647;overflow:hidden;font-family:'Google Sans',Roboto,-apple-system,BlinkMacSystemFont,Arial,sans-serif;animation:mail-view-top-in .15s ease-out}
@keyframes mail-view-top-in{from{opacity:0;transform:translateY(-6px) scale(.97)}to{opacity:1;transform:none}}
.mail-view-top-head{display:flex;align-items:center;justify-content:space-between;padding:14px 16px 12px;border-bottom:1px solid #f1f5f9}
.mail-view-top-brand{display:flex;align-items:center;gap:9px;min-width:0}
.mail-view-top-logo28{width:28px;height:28px;object-fit:contain;flex-shrink:0;display:block}
.mail-view-top-fallback28{width:28px;height:28px;border-radius:6px;background:#0f172a;color:#fff;display:none;align-items:center;justify-content:center;font-size:11px;font-weight:700;flex-shrink:0}
.mail-view-top-name{font-size:13px;font-weight:700;color:#0f172a;line-height:1.2}
.mail-view-top-close{background:none;border:none;cursor:pointer;color:#94a3b8;display:flex;align-items:center;justify-content:center;padding:5px;border-radius:6px;flex-shrink:0;font-family:inherit}
.mail-view-top-close:hover{background:#f8fafc;color:#475569}
.mail-view-top-stats{display:flex;padding:12px 16px;gap:8px;border-bottom:1px solid #f1f5f9}
.mail-view-top-card{flex:1;display:flex;flex-direction:column;align-items:center;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px 8px 8px;gap:3px;text-align:center}
.mail-view-top-card-rate{background:#f0fdf4;border-color:#bbf7d0}
.mail-view-top-card-icon{display:flex;color:#64748b}
.mail-view-top-card-rate .mail-view-top-card-icon{color:#22c55e}
.mail-view-top-card-value{font-size:18px;font-weight:700;color:#0f172a;line-height:1}
.mail-view-top-card-rate .mail-view-top-card-value{color:#166534}
.mail-view-top-card-label{font-size:10px;color:#94a3b8;font-weight:500;line-height:1.3}
.mail-view-top-card-rate .mail-view-top-card-label{color:#4ade80}
.mail-view-top-toggle-row{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #f1f5f9}
.mail-view-top-toggle-title{font-size:13px;font-weight:600;color:#0f172a}
.mail-view-top-toggle-sub{font-size:11px;color:#94a3b8;margin-top:1px}
.mail-view-top-toggle-sub[data-on="true"]{color:#22c55e}
.mail-view-top-switch{position:relative;display:inline-block;width:40px;height:22px;cursor:pointer;flex-shrink:0}
.mail-view-top-switch input{opacity:0;width:0;height:0;position:absolute}
.mail-view-top-slider{position:absolute;top:0;left:0;right:0;bottom:0;background:#cbd5e1;border-radius:22px;transition:background-color .2s ease}
.mail-view-top-sliderknob{position:absolute;height:18px;width:18px;left:2px;bottom:2px;background:#fff;border-radius:50%;transition:transform .2s ease;box-shadow:0 1px 3px rgba(0,0,0,.15)}
.mail-view-top-switch[data-on="true"] .mail-view-top-slider{background:#22c55e}
.mail-view-top-switch[data-on="true"] .mail-view-top-sliderknob{transform:translateX(18px)}
.mail-view-top-switch[data-disabled="true"]{opacity:.55;cursor:default}
.mail-view-top-links{padding:6px 8px}
.mail-view-top-link{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;box-sizing:border-box;padding:9px 10px;border:none;border-radius:8px;background:transparent;color:#334155;font-size:13px;font-weight:500;cursor:pointer;font-family:inherit;text-align:left}
.mail-view-top-link:hover{background:#f8fafc}
.mail-view-top-link-left{display:flex;align-items:center;gap:9px}
.mail-view-top-link-ext{color:#cbd5e1;display:flex}
.mail-view-top-status{display:none;padding:8px 16px;font-size:11px;line-height:1.4;color:#b3261e;background:#fef2f2;border-bottom:1px solid #fee2e2}
.mail-view-top-status[data-show="true"]{display:block}
.mail-view-top-foot{padding:10px 16px;border-top:1px solid #f1f5f9;display:flex;align-items:center;justify-content:space-between}
.mail-view-top-foot-name{font-size:11px;color:#94a3b8}
.mail-view-top-foot-ver{font-size:10px;color:#cbd5e1}
@media (prefers-color-scheme:dark){.mail-view-top-panel{background:#fff}}
`;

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
      file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
      external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
      x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'
    };
    const span = document.createElement("span");
    span.setAttribute("aria-hidden", "true");
    span.style.display = "inline-flex";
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

  function makeTopLogo(sizeClass) {
    const wrap = ownEl("span");
    wrap.style.display = "inline-flex";
    wrap.style.flexShrink = "0";
    const img = document.createElement("img");
    img.className = sizeClass;
    img.alt = "";
    const fallback = ownEl("span", sizeClass === "mail-view-top-logo28" ? "mail-view-top-fallback28" : "mail-view-top-fallback", "MV");
    img.addEventListener("error", () => {
      img.style.display = "none";
      fallback.style.display = "inline-flex";
    });
    const url = topLogoUrl();
    if (url) img.src = url;
    else { img.style.display = "none"; fallback.style.display = "inline-flex"; }
    wrap.append(img, fallback);
    return wrap;
  }

  function topDotColor() {
    if (!topSettingsLoaded || !topSettings) return "#f59e0b";
    return topSettings.globalTrackingEnabled ? "#22c55e" : "#94a3b8";
  }

  function paintTopButton() {
    if (!topButtonEl) return;
    const dot = topButtonEl.querySelector(".mail-view-top-dot");
    if (dot) dot.style.background = topDotColor();
    topButtonEl.title = !topSettingsLoaded
      ? "Mail View (connecting...)"
      : topSettings.globalTrackingEnabled ? "Mail View - tracking on" : "Mail View - tracking off";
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
        topPanelRefs.sub.textContent = "Connect Mail View in the side panel";
        topPanelRefs.sub.dataset.on = "false";
        topPanelStatus("Could not reach the Mail View service. Open the side panel to connect it, then reopen this menu.");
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

  async function openPanelFromTop(section) {
    topPanelStatus("");
    try {
      const response = await chrome.runtime.sendMessage({ type: "SERVICE_OPEN_PANEL", section });
      if (!response?.ok) throw new Error(response?.error || "Could not open the side panel.");
      closeTopPanel();
      return true;
    } catch (error) {
      topPanelStatus((error?.message || "Could not open the side panel.") + " Use the Mail View toolbar icon to open it.");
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
    nameBox.append(ownEl("div", "mail-view-top-name", "Mail View"));
    brand.append(nameBox);
    const closeBtn = ownEl("button", "mail-view-top-close");
    closeBtn.type = "button";
    closeBtn.title = "Close";
    closeBtn.setAttribute("aria-label", "Close Mail View menu");
    closeBtn.append(topSvg("x", 15));
    closeBtn.addEventListener("click", event => { event.stopPropagation(); closeTopPanel(); });
    head.append(brand, closeBtn);

    const statsRow = ownEl("div", "mail-view-top-stats");
    const trackedCard = ownEl("div", "mail-view-top-card");
    const trackedIcon = ownEl("div", "mail-view-top-card-icon");
    trackedIcon.append(topSvg("mail", 14));
    const trackedValue = ownEl("div", "mail-view-top-card-value", "-");
    const trackedLabel = ownEl("div", "mail-view-top-card-label", "Emails Tracked");
    trackedCard.append(trackedIcon, trackedValue, trackedLabel);
    const rateCard = ownEl("div", "mail-view-top-card mail-view-top-card-rate");
    const rateIcon = ownEl("div", "mail-view-top-card-icon");
    rateIcon.append(topSvg("eye", 14));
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
    dashIcon.style.color = "#6366f1";
    dashIcon.style.display = "flex";
    dashIcon.append(topSvg("grid", 15));
    dashLeft.append(dashIcon, ownEl("span", "", "Open Dashboard"));
    const dashExt = ownEl("span", "mail-view-top-link-ext");
    dashExt.append(topSvg("external", 11));
    dashboardBtn.append(dashLeft, dashExt);
    dashboardBtn.addEventListener("click", event => { event.stopPropagation(); void openPanelFromTop("dashboard"); });

    const templatesBtn = ownEl("button", "mail-view-top-link");
    templatesBtn.type = "button";
    const tplLeft = ownEl("span", "mail-view-top-link-left");
    const tplIcon = ownEl("span");
    tplIcon.style.color = "#f59e0b";
    tplIcon.style.display = "flex";
    tplIcon.append(topSvg("file", 15));
    tplLeft.append(tplIcon, ownEl("span", "", "Templates"));
    const tplExt = ownEl("span", "mail-view-top-link-ext");
    tplExt.append(topSvg("external", 11));
    templatesBtn.append(tplLeft, tplExt);
    templatesBtn.addEventListener("click", event => { event.stopPropagation(); void openPanelFromTop("templates"); });
    links.append(dashboardBtn, templatesBtn);

    const foot = ownEl("div", "mail-view-top-foot");
    foot.append(ownEl("span", "mail-view-top-foot-name", "Mail View"));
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
      '[aria-label*="account" i]',
      'img[alt*="Google Account" i]',
      '[data-email]'
    ];
    const anchors = [];
    for (const selector of anchorSelectors) {
      for (const element of document.querySelectorAll(selector)) {
        if (isVisible(element) && !anchors.includes(element)) anchors.push(element);
      }
    }
    for (const anchor of anchors) {
      let child = anchor;
      let node = anchor.parentElement;
      let depth = 0;
      while (node && depth < 7) {
        depth += 1;
        const rect = node.getBoundingClientRect();
        if (rect.top < 140 && node.children.length >= 2) {
          let display = "";
          try { display = getComputedStyle(node).display; } catch (_) { display = ""; }
          const flexLike = display === "flex" || display === "inline-flex" || display === "grid";
          if (flexLike || node.children.length >= 3) {
            return { container: node, before: child };
          }
        }
        child = node;
        node = node.parentElement;
      }
    }
    const headers = Array.from(document.querySelectorAll('header, [role="banner"]')).filter(isVisible);
    for (const header of headers) {
      const descendants = Array.from(header.querySelectorAll("div, span")).filter(element => {
        if (!isVisible(element) || element.children.length < 2) return false;
        const rect = element.getBoundingClientRect();
        if (rect.top >= 140) return false;
        let display = "";
        try { display = getComputedStyle(element).display; } catch (_) { display = ""; }
        return display === "flex" || display === "inline-flex";
      });
      descendants.sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        return (br.right - br.left) * (br.bottom - br.top) - (ar.right - ar.left) * (ar.bottom - ar.top);
      });
      const best = descendants[descendants.length - 1] || descendants[0];
      if (best) {
        const before = best.children[1] || best.children[0] || null;
        if (before) return { container: best, before };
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
    button.setAttribute("aria-label", "Mail View");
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

  function stripOwnPixels() {
    try {
      const main = document.querySelector('[role="main"]');
      if (!main) return;
      for (const img of main.querySelectorAll('img[src*="/p/"]')) {
        const src = img.getAttribute("src") || img.src || "";
        if (/\/p\/[0-9a-f-]+\.gif(?:[?#]|$)/i.test(src)) img.remove();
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
