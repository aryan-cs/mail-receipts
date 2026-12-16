const SERVICE_CONFIG_KEY = "serviceConfig";
const PENDING_SENT_KEY = "pendingSentMarks";
const LIVE_ALARM_NAME = "mail-view-service-live";
const SENT_ALARM_NAME = "mail-view-pending-sent";
const LIVE_HEARTBEAT_MS = 20_000;
const LIVE_RETRY_BASE_MS = 1_500;
const LIVE_RETRY_MAX_MS = 30_000;

let liveSocket = null;
let liveSocketConfigKey = "";
let liveHeartbeat = null;
let liveReconnectTimer = null;
let liveRetryMs = LIVE_RETRY_BASE_MS;
let liveConnected = false;
let liveConnectGeneration = 0;
let sentQueue = Promise.resolve();
let lastSyncedLocaleKey = "";

if (chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(() => {});
}

function extensionPage(sender) {
  return sender.id === chrome.runtime.id &&
    typeof sender.url === "string" &&
    sender.url.startsWith(chrome.runtime.getURL(""));
}

function gmailPage(sender) {
  if (sender.id !== chrome.runtime.id || typeof sender.url !== "string") return false;
  try {
    const url = new URL(sender.url);
    return url.protocol === "https:" && url.hostname === "mail.google.com";
  } catch {
    return false;
  }
}

function normalizeServiceUrl(value) {
  let url;
  try {
    url = new URL(String(value || "").trim());
  } catch {
    throw new Error("Enter a valid service URL.");
  }
  if (url.protocol !== "https:" && !isLocalHttp(url)) {
    throw new Error("Use HTTPS, or HTTP on localhost or 127.0.0.1.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("The service URL cannot include credentials, a query, or a fragment.");
  }
  if (url.pathname !== "/") {
    throw new Error("Enter the Worker URL without a path.");
  }
  return url.origin;
}

function isLocalHttp(url) {
  return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
}

function deliverySupported(serviceUrl) {
  return !isLocalHttp(new URL(serviceUrl));
}

function servicePermissionPattern(serviceUrl) {
  const url = new URL(serviceUrl);
  return `${url.protocol}//${url.hostname}/*`;
}

async function readServiceConfig() {
  const stored = await chrome.storage.local.get(SERVICE_CONFIG_KEY);
  const config = stored[SERVICE_CONFIG_KEY];
  if (!config || typeof config.serviceUrl !== "string" || typeof config.apiToken !== "string") {
    return null;
  }
  let serviceUrl;
  try {
    serviceUrl = normalizeServiceUrl(config.serviceUrl);
  } catch {
    return null;
  }
  // Return the validated origin, not the raw stored string. A stored
  // trailing slash would otherwise produce double-slash request paths
  // (//api/...) that the Worker answers with 404. Storage is left
  // untouched; this only normalizes the in-memory copy.
  return { ...config, serviceUrl };
}

async function hasServicePermission(serviceUrl) {
  if (!serviceUrl) return false;
  return chrome.permissions.contains({ origins: [servicePermissionPattern(serviceUrl)] });
}

async function safeConfigStatus() {
  const config = await readServiceConfig();
  if (!config) {
    return {
      serviceUrl: "",
      hasApiToken: false,
      permissionGranted: false,
      connected: false,
      deliverySupported: false
    };
  }
  return {
    serviceUrl: config.serviceUrl,
    hasApiToken: Boolean(config.apiToken),
    permissionGranted: await hasServicePermission(config.serviceUrl),
    connected: liveConnected,
    deliverySupported: deliverySupported(config.serviceUrl),
    deliveryWarning: deliverySupported(config.serviceUrl) ? "" :
      "Local services cannot receive tracking pixels from recipients. Sending tracked emails is disabled."
  };
}

function configKey(config) {
  return `${config.serviceUrl}\n${config.apiToken}`;
}

function clearLiveTimers() {
  if (liveHeartbeat !== null) clearInterval(liveHeartbeat);
  if (liveReconnectTimer !== null) clearTimeout(liveReconnectTimer);
  liveHeartbeat = null;
  liveReconnectTimer = null;
}

function reportConnection(connected) {
  if (liveConnected === connected) return;
  liveConnected = connected;
  try {
    const pending = chrome.runtime.sendMessage({
      type: "SERVICE_CONNECTION_STATUS",
      connected
    });
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  } catch (_) {
    // The side panel may be closed.
  }
}

function closeCurrentLiveSocket() {
  clearLiveTimers();
  liveSocketConfigKey = "";
  const socket = liveSocket;
  liveSocket = null;
  reportConnection(false);
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    try {
      socket.close(1000, "Service configuration changed");
    } catch (_) {}
  }
}

function stopLiveSocket() {
  liveConnectGeneration += 1;
  closeCurrentLiveSocket();
}

function scheduleReconnect(expectedKey) {
  if (liveReconnectTimer !== null || !expectedKey) return;
  const delay = liveRetryMs;
  liveRetryMs = Math.min(liveRetryMs * 2, LIVE_RETRY_MAX_MS);
  liveReconnectTimer = setTimeout(() => {
    liveReconnectTimer = null;
    connectLiveSocket();
  }, delay);
}

async function ensureLiveAlarm() {
  await chrome.alarms.create(LIVE_ALARM_NAME, { periodInMinutes: 1 });
}

async function connectLiveSocket() {
  const generation = ++liveConnectGeneration;
  const config = await readServiceConfig();
  if (generation !== liveConnectGeneration) return;
  if (!config?.apiToken || !(await hasServicePermission(config.serviceUrl))) {
    if (generation !== liveConnectGeneration) return;
    closeCurrentLiveSocket();
    await chrome.alarms.clear(LIVE_ALARM_NAME);
    return;
  }
  if (generation !== liveConnectGeneration) return;

  const key = configKey(config);
  if (
    liveSocketConfigKey === key &&
    liveSocket &&
    (liveSocket.readyState === WebSocket.OPEN || liveSocket.readyState === WebSocket.CONNECTING)
  ) {
    await ensureLiveAlarm();
    return;
  }

  closeCurrentLiveSocket();
  liveSocketConfigKey = key;
  await ensureLiveAlarm();
  if (generation !== liveConnectGeneration) return;

  let socketUrl;
  try {
    socketUrl = new URL(`${config.serviceUrl}/api/live`);
    socketUrl.protocol = new URL(config.serviceUrl).protocol === "https:" ? "wss:" : "ws:";
  } catch {
    reportConnection(false);
    scheduleReconnect(key);
    return;
  }

  let socket;
  try {
    socket = new WebSocket(socketUrl.toString());
  } catch (_) {
    reportConnection(false);
    scheduleReconnect(key);
    return;
  }
  liveSocket = socket;

  socket.addEventListener("open", () => {
    if (liveSocket !== socket) return;
    try {
      socket.send(JSON.stringify({ type: "auth", token: config.apiToken }));
    } catch (_) {
      socket.close();
      return;
    }
    liveHeartbeat = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return;
      try {
        socket.send(JSON.stringify({ type: "ping" }));
      } catch (_) {
        socket.close();
      }
    }, LIVE_HEARTBEAT_MS);
  });

  socket.addEventListener("message", event => {
    if (liveSocket !== socket || typeof event.data !== "string") return;
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch (_) {
      return;
    }
    if (payload?.type === "ready") {
      liveRetryMs = LIVE_RETRY_BASE_MS;
      reportConnection(true);
      return;
    }
    if (!liveConnected || !payload || typeof payload.id !== "string") return;
    if (payload.type === "click") {
      publishClickEvent(payload);
      return;
    }
    if (payload.type !== "open") return;
    publishOpenEvent(payload);
  });

  socket.addEventListener("close", () => {
    if (liveSocket !== socket) return;
    clearLiveTimers();
    liveSocket = null;
    reportConnection(false);
    scheduleReconnect(key);
  });

  socket.addEventListener("error", () => {
    if (liveSocket === socket) {
      try {
        socket.close();
      } catch (_) {}
    }
  });
}

function eventCount(value) {
  const count = Number(value);
  return Number.isFinite(count) && count >= 1 ? Math.trunc(count) : 1;
}

function publishOpenEvent(payload) {
  const event = {
    id: payload.id,
    subject: typeof payload.subject === "string" ? payload.subject.slice(0, 120) : "",
    firstOpenAt: payload.firstOpenAt ?? null,
    lastOpenAt: payload.lastOpenAt ?? null,
    openCount: eventCount(payload.openCount),
    first: Boolean(payload.first)
  };

  try {
    const pending = chrome.runtime.sendMessage({
      type: "SERVICE_OPEN_EVENT",
      event
    });
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  } catch (_) {
    // The side panel may be closed; the next list refresh remains authoritative.
  }

  const notificationId = `mail-view-open-${event.id}`;
  const message = event.subject
    ? `${event.subject}${event.openCount > 1 ? ` · ${event.openCount} opens` : ""}`
    : event.openCount > 1 ? `Open count: ${event.openCount}` : "A tracked email was opened.";
  chrome.notifications.create(notificationId, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: "Email opened",
    message
  }, () => void chrome.runtime.lastError);
}

function publishClickEvent(payload) {
  const event = {
    id: payload.id,
    linkId: typeof payload.linkId === "string" ? payload.linkId : null,
    url: typeof payload.url === "string" ? payload.url.slice(0, 2048) : "",
    subject: typeof payload.subject === "string" ? payload.subject.slice(0, 120) : "",
    clickedAt: payload.clickedAt ?? null,
    clickCount: eventCount(payload.clickCount)
  };

  try {
    const pending = chrome.runtime.sendMessage({
      type: "SERVICE_CLICK_EVENT",
      event
    });
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  } catch (_) {
    // The side panel may be closed; the next list refresh remains authoritative.
  }

  // Per-message id like opens, so repeat clicks replace the count in the
  // same alert instead of stacking one alert per click.
  const notificationId = `mail-view-click-${event.id}`;
  const message = event.subject
    ? `${event.subject}${event.clickCount > 1 ? ` \u00b7 ${event.clickCount} clicks` : ""}`
    : event.clickCount > 1 ? `Click count: ${event.clickCount}` : "A tracked link was clicked.";
  chrome.notifications.create(notificationId, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: "Link clicked",
    message
  }, () => void chrome.runtime.lastError);
}

chrome.notifications.onClicked.addListener(async (notificationId) => {
  if (!/^mail-view-(open|click)-/.test(notificationId)) return;
  chrome.notifications.clear(notificationId);
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const windowId = activeTab?.windowId;
    if (windowId !== undefined && windowId !== null) {
      await chrome.sidePanel.open({ windowId });
      return;
    }
  } catch (_) { /* Fall through to the focused-window attempt below. */ }
  try {
    const windows = await chrome.windows.getAll({ populate: false });
    const target = windows.find((w) => w.focused) || windows[0];
    if (target) await chrome.sidePanel.open({ windowId: target.id });
  } catch (_) {
    // Opening the panel can require a fresher user gesture than a
    // notification click provides; the toolbar icon remains the fallback.
  }
});

function isValidTimeZoneName(value) {
  if (typeof value !== "string" || !value) return false;
  try { Intl.DateTimeFormat("en-US", { timeZone: value }); return true; } catch (_) { return false; }
}
function isValidLocaleTag(value) {
  if (typeof value !== "string" || !value || value.length > 35) return false;
  if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(value)) return false;
  try { Intl.DateTimeFormat(value); return true; } catch (_) { return false; }
}
// Query suffix carrying the browser IANA zone so the Worker buckets
// historical opens with per-event daylight saving rules instead of one
// fixed offset for the whole year.
function analyticsZoneParam() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === "string" && isValidTimeZoneName(zone) ? `&tz=${encodeURIComponent(zone)}` : "";
  } catch (_) { return ""; }
}

function detectedLocaleSettings(explicit = null) {
  let locale = "";
  let timezone = "";
  if (explicit && typeof explicit === "object") {
    if (typeof explicit.locale === "string" && isValidLocaleTag(explicit.locale.trim())) locale = explicit.locale.trim();
    if (typeof explicit.timezone === "string" && isValidTimeZoneName(explicit.timezone.trim())) timezone = explicit.timezone.trim();
  }
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions();
    if (!locale && typeof resolved.locale === "string" && isValidLocaleTag(resolved.locale)) locale = resolved.locale;
    if (!timezone && typeof resolved.timeZone === "string" && isValidTimeZoneName(resolved.timeZone)) timezone = resolved.timeZone;
  } catch (_) {}
  return { locale, timezone };
}
async function syncLocaleSettings(force = false, explicit = null) {
  try {
    const detected = detectedLocaleSettings(explicit);
    const { locale, timezone } = detected;
    if (!locale && !timezone) return null;
    const key = `${locale}\n${timezone}`;
    if (!force && key === lastSyncedLocaleKey) return detected;
    const config = await readServiceConfig();
    if (!config?.serviceUrl || !config.apiToken) return detected;
    if (!(await hasServicePermission(config.serviceUrl))) return detected;
    const patch = {};
    if (locale) patch.locale = locale;
    if (timezone) patch.timezone = timezone;
    if (!Object.keys(patch).length) return detected;
    await serviceRequest("/api/settings", { method: "PUT", body: JSON.stringify(patch) });
    lastSyncedLocaleKey = key;
    return detected;
  } catch (_) {
    return null;
  }
}

async function serviceRequest(path, options = {}, savedConfig = null) {
  const config = savedConfig || await readServiceConfig();
  if (!config?.serviceUrl || !config.apiToken) throw new Error("Configure your tracking service first.");
  if (!(await hasServicePermission(config.serviceUrl))) throw new Error("Grant this service host permission in the side panel.");

  // Normalize again for saved-config callers (queued sent-mark snapshots),
  // so a trailing slash can never produce a double-slash request path.
  let baseUrl;
  try {
    baseUrl = normalizeServiceUrl(config.serviceUrl);
  } catch (_) {
    throw new Error("Configure your tracking service first.");
  }
  const url = `${baseUrl}${path}`;
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${config.apiToken}`);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");

  let response;
  const timeout = AbortSignal.timeout ? AbortSignal.timeout(8000) : null;
  try {
    response = await fetch(url, {
      ...options,
      headers,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: options.signal || timeout || undefined
    });
  } catch (_) {
    throw new Error("Could not reach the configured tracking service.");
  }

  let payload = null;
  const responseText = await response.text();
  if (responseText) {
    try {
      payload = JSON.parse(responseText);
    } catch (_) {
      if (response.ok) throw new Error("The tracking service returned an invalid response.");
    }
  }
  if (!response.ok) {
    const detail = typeof payload?.error === "string" ? payload.error : `Service request failed (${response.status}).`;
    const error = new Error(detail.slice(0, 240));
    error.status = response.status;
    throw error;
  }
  return payload || {};
}

function serializeSentQueue(task) {
  const next = sentQueue.then(task, task);
  sentQueue = next.catch(() => {});
  return next;
}

async function pendingSentMarks() {
  const stored = await chrome.storage.local.get(PENDING_SENT_KEY);
  const value = stored[PENDING_SENT_KEY];
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

async function setSentAlarm(hasPending) {
  if (hasPending) await chrome.alarms.create(SENT_ALARM_NAME, { periodInMinutes: 1 });
  else await chrome.alarms.clear(SENT_ALARM_NAME);
}

function publishSentConfirmation(id, sentAt, rfcMessageId) {
  try {
    const result = chrome.runtime.sendMessage({ type: "SERVICE_SENT_CONFIRMED", id, sentAt, ...(rfcMessageId ? { rfcMessageId } : {}) });
    if (result && typeof result.catch === "function") result.catch(() => {});
  } catch (_) {
    // The panel may be closed; the next list refresh remains authoritative.
  }
}

async function flushSentMarks() {
  return serializeSentQueue(async () => {
    const marks = await pendingSentMarks();
    const results = {};
    for (const [key, mark] of Object.entries(marks)) {
      try {
        // Prefer the current saved config for the same service URL, so a
        // token updated in the panel is picked up instead of retrying a
        // stale snapshot forever. The stored snapshot is only a fallback
        // for a service URL that is no longer the configured one.
        const current = await readServiceConfig();
        const config = current?.serviceUrl === mark.config?.serviceUrl && current.apiToken ? current : mark.config;
        const payload = await serviceRequest(`/api/messages/${encodeURIComponent(mark.id)}/sent`, {
          method: "POST",
          body: JSON.stringify({ subject: mark.subject, recipients: mark.recipients, ...(mark.scheduledAt ? { scheduledAt: mark.scheduledAt } : {}), ...(mark.rfcMessageId ? { rfcMessageId: mark.rfcMessageId } : {}) })
        }, config);
        results[key] = { id: payload.id || mark.id, sentAt: payload.sentAt ?? null, rfcMessageId: payload.rfcMessageId ?? mark.rfcMessageId ?? null };
        // Persist the removal before dropping the in-memory mark. If the
        // storage write throws, the outer catch keeps the mark queued in
        // both places and the retry alarm below stays set.
        const remaining = { ...marks };
        delete remaining[key];
        await chrome.storage.local.set({ [PENDING_SENT_KEY]: remaining });
        delete marks[key];
        publishSentConfirmation(mark.id, results[key].sentAt, results[key].rfcMessageId);
      } catch (error) {
        if (error?.status === 400 || error?.status === 404) {
          // Definitive rejection: this marker will never be accepted, so
          // drop it instead of retrying every minute forever. Transient
          // failures (offline, 401 after a config change, 5xx) keep the
          // marker for the next alarm or startup retry. A failed storage
          // write also keeps the mark queued so the flush can finish and
          // keep the retry alarm instead of aborting mid-loop.
          try {
            const remaining = { ...marks };
            delete remaining[key];
            await chrome.storage.local.set({ [PENDING_SENT_KEY]: remaining });
            delete marks[key];
          } catch (_) {}
        }
      }
    }
    await setSentAlarm(Object.keys(marks).length > 0);
    return results;
  });
}

async function queueSentMark(message) {
  const config = await readServiceConfig();
  if (!config?.serviceUrl || !config.apiToken) throw new Error("Configure your tracking service first.");
  const subject = typeof message.subject === "string" ? message.subject.slice(0, 998) : "";
  const recipients = Array.isArray(message.recipients)
    ? message.recipients.filter(value => typeof value === "string").map(value => value.slice(0, 320)).slice(0, 100)
    : [];
  let scheduledAt = null;
  if (typeof message.scheduledAt === "string" && message.scheduledAt) {
    const parsed = Date.parse(message.scheduledAt);
    if (Number.isFinite(parsed)) scheduledAt = new Date(parsed).toISOString();
  }
  const rfcMessageId = typeof message.rfcMessageId === "string" ? message.rfcMessageId.trim() : "";
  const key = `${config.serviceUrl}\n${message.id}`;
  await serializeSentQueue(async () => {
    const marks = await pendingSentMarks();
    marks[key] = { id: message.id, subject, recipients, config, ...(scheduledAt ? { scheduledAt } : {}), ...(rfcMessageId ? { rfcMessageId } : {}) };
    await chrome.storage.local.set({ [PENDING_SENT_KEY]: marks });
    await setSentAlarm(true);
  });
  const results = await flushSentMarks();
  return results[key] || { id: message.id, sentAt: null, queued: true };
}

async function configureService(message) {
  const serviceUrl = normalizeServiceUrl(message.serviceUrl);
  const existing = await readServiceConfig();
  const enteredToken = typeof message.apiToken === "string" ? message.apiToken.trim() : "";
  const sameUrl = existing?.serviceUrl === serviceUrl;
  const apiToken = enteredToken || (sameUrl ? existing.apiToken : "");
  if (!apiToken) throw new Error("Enter an API token when configuring a new service URL.");

  if (!(await hasServicePermission(serviceUrl))) {
    throw new Error("Grant the service host permission from the side panel before saving.");
  }

  await serviceRequest("/api/messages", { method: "GET" }, { serviceUrl, apiToken });
  await chrome.storage.local.set({
    [SERVICE_CONFIG_KEY]: { serviceUrl, apiToken }
  });
  stopLiveSocket();
  liveRetryMs = LIVE_RETRY_BASE_MS;
  await connectLiveSocket();
  syncLocaleSettings(true).catch(() => {});
  return await safeConfigStatus();
}

async function handleServiceMessage(message) {
  switch (message.type) {
    case "SERVICE_GET_CONFIG":
      return await safeConfigStatus();
    case "SERVICE_CONFIGURE":
      return await configureService(message);
    case "SERVICE_LIST": {
      // The Worker pages at 1,000 rows. Follow pages until a short one
      // arrives so records behind the first page still match their rows.
      const pageSize = 1000;
      const rows = [];
      const seenIds = new Set();
      for (let page = 0; page < 20; page += 1) {
        const payload = await serviceRequest(`/api/messages?limit=${pageSize}&offset=${page * pageSize}`, { method: "GET" });
        const batch = Array.isArray(payload.rows) ? payload.rows : [];
        for (const row of batch) {
          // An older Worker ignores limit/offset and returns the same
          // first page every time. Dedupe by id so that case cannot
          // duplicate records before the Worker is redeployed.
          const key = row && typeof row.id === "string" ? row.id : null;
          if (key) {
            if (seenIds.has(key)) continue;
            seenIds.add(key);
          }
          rows.push(row);
        }
        if (batch.length < pageSize) break;
      }
      return { rows };
    }
    case "SERVICE_CREATE": {
      const config = await readServiceConfig();
      if (config?.serviceUrl && !deliverySupported(config.serviceUrl)) {
        throw new Error("Local services cannot receive recipient tracking pixels. Use an HTTPS service to send tracked email.");
      }
      const subject = typeof message.subject === "string" ? message.subject.slice(0, 998) : "";
      const recipients = Array.isArray(message.recipients)
        ? message.recipients.filter(value => typeof value === "string").map(value => value.slice(0, 320)).slice(0, 100)
        : [];
      if (!recipients.length) throw new Error("Add at least one recipient before tracking this message.");
      // Drop links over the Worker limit instead of truncating them: a
      // truncated URL would store a destination nobody can match, while a
      // dropped link simply stays untracked in compose.
      const links = Array.isArray(message.links)
        ? message.links.filter(value => typeof value === "string" && value.length <= 2048).slice(0, 50)
        : [];
      const clientRequestId = typeof message.clientRequestId === "string" && message.clientRequestId
        ? message.clientRequestId.slice(0, 128)
        : null;
      const payload = await serviceRequest("/api/messages", {
        method: "POST",
        body: JSON.stringify(clientRequestId ? { subject, recipients, links, clientRequestId } : { subject, recipients, links })
      });
      if (typeof payload.id !== "string" || typeof payload.pixelUrl !== "string") {
        throw new Error("The service did not return a tracking pixel.");
      }
      const returnedLinks = Array.isArray(payload.links)
        ? payload.links.filter(link => link && typeof link.id === "string" &&
            typeof link.url === "string" && typeof link.redirectUrl === "string")
            .map(link => ({ id: link.id, url: link.url, redirectUrl: link.redirectUrl }))
        : [];
      return { id: payload.id, pixelUrl: payload.pixelUrl, links: returnedLinks };
    }
    case "SERVICE_DETAIL": {
      if (typeof message.id !== "string" || !message.id) throw new Error("Missing tracking record id.");
      return await serviceRequest(`/api/messages/${encodeURIComponent(message.id)}`, { method: "GET" });
    }
    case "SERVICE_LINKS": {
      if (typeof message.id !== "string" || !message.id) throw new Error("Missing tracking record id.");
      const payload = await serviceRequest(`/api/messages/${encodeURIComponent(message.id)}/links`, { method: "GET" });
      return { links: Array.isArray(payload.links) ? payload.links : [] };
    }
    case "SERVICE_GET_SETTINGS": {
      syncLocaleSettings().catch(() => {});
      const payload = await serviceRequest("/api/settings", { method: "GET" });
      return payload.settings && typeof payload.settings === "object" ? payload.settings : {};
    }
    case "SERVICE_UPDATE_SETTINGS": {
      const allowed = ["globalTrackingEnabled", "linkTrackingEnabled", "reminder24Enabled", "reminder48Enabled", "reminder72Enabled", "autoTrackEnabled"];
      const patch = {};
      for (const key of allowed) {
        if (typeof message.settings?.[key] === "boolean") patch[key] = message.settings[key];
      }
      if (typeof message.settings?.timezone === "string") {
        const timezone = message.settings.timezone.trim();
        if (timezone && !isValidTimeZoneName(timezone)) throw new Error("Invalid timezone.");
        patch.timezone = timezone;
      }
      if (typeof message.settings?.locale === "string") {
        const locale = message.settings.locale.trim();
        if (locale && !isValidLocaleTag(locale)) throw new Error("Invalid locale.");
        patch.locale = locale;
      }
      if (!Object.keys(patch).length) throw new Error("No valid settings supplied.");
      const payload = await serviceRequest("/api/settings", {
        method: "PUT",
        body: JSON.stringify(patch)
      });
      return payload.settings && typeof payload.settings === "object" ? payload.settings : patch;
    }
    case "SERVICE_SYNC_LOCALE": {
      const detected = await syncLocaleSettings(true, message);
      return detected || detectedLocaleSettings(message);
    }
    case "SERVICE_BEST_TIME": {
      const rawOffset = Number(message.utcOffsetMinutes);
      const offset = Number.isFinite(rawOffset) ? Math.max(-720, Math.min(840, Math.trunc(rawOffset))) : 0;
      const tzParam = analyticsZoneParam();
      const payload = await serviceRequest(`/api/analytics/best-time?utcOffsetMinutes=${offset}${tzParam}`, { method: "GET" });
      return {
        source: payload.source === "history" ? "history" : "fallback",
        sampleSize: Number.isFinite(Number(payload.sampleSize)) ? Number(payload.sampleSize) : 0,
        suggestions: Array.isArray(payload.suggestions)
          ? payload.suggestions.filter(item => item && typeof item.date === "string" && Number.isFinite(Number(item.hour)))
              .map(item => ({
                date: item.date,
                hour: Math.max(0, Math.min(23, Math.trunc(Number(item.hour)))),
                minute: Number.isFinite(Number(item.minute)) ? Number(item.minute) : 0,
                weekday: Number.isFinite(Number(item.weekday)) ? Number(item.weekday) : null,
                opens: Number.isFinite(Number(item.opens)) ? Number(item.opens) : null,
                source: item.source === "history" ? "history" : "fallback",
                label: typeof item.label === "string" ? item.label.slice(0, 120) : ""
              })).slice(0, 5)
          : []
      };
    }
    case "SERVICE_BEST_TIME_CALENDAR": {
      const rawOffset = Number(message.utcOffsetMinutes);
      const offset = Number.isFinite(rawOffset) ? Math.max(-720, Math.min(840, Math.trunc(rawOffset))) : 0;
      const dateParam = typeof message.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(message.date) ? message.date : "";
      const tzParam = analyticsZoneParam();
      const payload = await serviceRequest(`/api/analytics/best-time-calendar?utcOffsetMinutes=${offset}${tzParam}${dateParam ? `&date=${encodeURIComponent(dateParam)}` : ""}`, { method: "GET" });
      const numArr = (v) => Array.isArray(v) ? Array.from({length:24},(_,i)=>{const n=Number(v[i]); return Number.isFinite(n)&&n>0?Math.min(9999,Math.trunc(n)):0;}) : new Array(24).fill(0);
      const days = Array.isArray(payload.days) ? payload.days.filter(d=>d&&typeof d.date==="string").slice(0,7).map(d=>({
        date:d.date, weekday:Number.isFinite(Number(d.weekday))?Number(d.weekday):null,
        sentCount:Math.max(0,Math.trunc(Number(d.sentCount)||0)), scheduledCount:Math.max(0,Math.trunc(Number(d.scheduledCount)||0)),
        openCount:Math.max(0,Math.trunc(Number(d.openCount)||0)),
        sentByHour:numArr(d.sentByHour), scheduledByHour:numArr(d.scheduledByHour), opensByHour:numArr(d.opensByHour)
      })) : [];
      const cleanSug = (arr,max) => Array.isArray(arr) ? arr.filter(i=>i&&typeof i.date==="string"&&Number.isFinite(Number(i.hour))).slice(0,max).map(i=>({
        date:i.date, hour:Math.max(0,Math.min(23,Math.trunc(Number(i.hour)))), minute:Number.isFinite(Number(i.minute))?Number(i.minute):0,
        weekday:Number.isFinite(Number(i.weekday))?Number(i.weekday):null,
        opens:Number.isFinite(Number(i.opens))?Number(i.opens):null,
        source:i.source==="history"?"history":"fallback", label:typeof i.label==="string"?i.label.slice(0,120):""
      })) : [];
      return {
        source: payload.source==="history"?"history":"fallback",
        sampleSize:Number.isFinite(Number(payload.sampleSize))?Number(payload.sampleSize):0,
        utcOffsetMinutes:offset, weekStart:typeof payload.weekStart==="string"?payload.weekStart:"",
        days, bestCombos:cleanSug([],0),
        suggestions:cleanSug(payload.suggestions,5),
        combos:Array.isArray(payload.bestCombos)?payload.bestCombos.slice(0,10).map(c=>({weekday:Number(c.weekday)||0,hour:Math.max(0,Math.min(23,Math.trunc(Number(c.hour)||0))),opens:Math.max(0,Math.trunc(Number(c.opens)||0))})):[],
        byWeekday:Array.isArray(payload.byWeekday)?payload.byWeekday:[], byHour:Array.isArray(payload.byHour)?payload.byHour:[]
      };
    }
    case "SERVICE_SENT": {
      if (typeof message.id !== "string" || !message.id) throw new Error("Missing tracking record id.");
      return await queueSentMark(message);
    }
    default:
      throw new Error("Unknown service request.");
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const type = message?.type;
  const isServiceType = typeof type === "string" && type.startsWith("SERVICE_");
  if (!isServiceType) return false;

  const sidePanelOnly = new Set([
    "SERVICE_GET_CONFIG", "SERVICE_CONFIGURE",
    "SERVICE_LINKS"
  ]);
  const gmailOnly = new Set(["SERVICE_CREATE", "SERVICE_SENT", "SERVICE_OPEN_PANEL"]);
  const sharedContexts = new Set([
    "SERVICE_LIST", "SERVICE_DETAIL", "SERVICE_GET_SETTINGS",
    "SERVICE_UPDATE_SETTINGS", "SERVICE_BEST_TIME", "SERVICE_BEST_TIME_CALENDAR",
    "SERVICE_SYNC_LOCALE"
  ]);
  if (sidePanelOnly.has(type) && !extensionPage(sender)) {
    sendResponse({ ok: false, error: "This request is only available from the extension panel." });
    return false;
  }
  if (gmailOnly.has(type) && !gmailPage(sender)) {
    sendResponse({ ok: false, error: "This request is only available from Gmail." });
    return false;
  }
  if (sharedContexts.has(type) && !extensionPage(sender) && !gmailPage(sender)) {
    sendResponse({ ok: false, error: "This request is only available from the extension panel or Gmail." });
    return false;
  }

  if (type === "SERVICE_OPEN_PANEL") {
    if (!gmailPage(sender)) {
      sendResponse({ ok: false, error: "This request is only available from Gmail." });
      return false;
    }
    (async () => {
      try {
        const windowId = sender.tab?.windowId;
        if (windowId === undefined || windowId === null) throw new Error("Could not find this Chrome window.");
        await chrome.sidePanel.open({ windowId });
        sendResponse({ ok: true, data: { opened: true } });
      } catch (error) {
        sendResponse({ ok: false, error: String(error?.message || "Could not open the side panel. Use the Mail Receipts toolbar icon.").slice(0, 240) });
      }
    })();
    return true;
  }

  handleServiceMessage(message)
    .then(data => sendResponse({ ok: true, data }))
    .catch(error => sendResponse({
      ok: false,
      error: String(error?.message || "Service request failed.").slice(0, 240),
      status: Number.isFinite(error?.status) ? error.status : null
    }));
  return true;
});

chrome.permissions.onRemoved.addListener(permissions => {
  if (permissions.origins?.length) {
    readServiceConfig().then(async config => {
      if (config && !(await hasServicePermission(config.serviceUrl))) stopLiveSocket();
    });
  }
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === LIVE_ALARM_NAME) { connectLiveSocket(); syncLocaleSettings().catch(() => {}); }
  if (alarm.name === SENT_ALARM_NAME) flushSentMarks();
});

chrome.runtime.onStartup.addListener(() => { connectLiveSocket(); flushSentMarks(); syncLocaleSettings().catch(() => {}); });
chrome.runtime.onInstalled.addListener(() => { connectLiveSocket(); flushSentMarks(); syncLocaleSettings(true).catch(() => {}); });
connectLiveSocket();
flushSentMarks();
syncLocaleSettings().catch(() => {});
