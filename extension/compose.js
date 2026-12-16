(() => {
  "use strict";

  const CREATE_MESSAGE = "SERVICE_CREATE";
  const SENT_MESSAGE = "SERVICE_SENT";
  const GET_SETTINGS_MESSAGE = "SERVICE_GET_SETTINGS";
  const UPDATE_SETTINGS_MESSAGE = "SERVICE_UPDATE_SETTINGS";
  const BEST_TIME_MESSAGE = "SERVICE_BEST_TIME";
  const BEST_TIME_CALENDAR_MESSAGE = "SERVICE_BEST_TIME_CALENDAR";
  const OPEN_PANEL_MESSAGE = "SERVICE_OPEN_PANEL";
  const CONTROL_CLASS = "mail-view-compose-tracker";
  const PIXEL_CLASS = "mail-view-tracking-pixel";
  const PREPARE_DEBOUNCE_MS = 600;
  const PREPARE_TIMEOUT_MS = 10_000;
  const SEND_CONFIRM_TIMEOUT_MS = 45_000;
  const FONT = "'Google Sans Text', 'Google Sans', Roboto, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";

  const paths = {
    mail: '<path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline>',
    check: '<polyline points="20 6 9 17 4 12"></polyline>',
    alert: '<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line>',
    clock: '<circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline>',
    loader: '<circle cx="12" cy="12" r="9" opacity="0.25"></circle><path d="M12 3a9 9 0 1 1-9 9"></path>',
    x: '<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>',
  };

  const MAILBOX_PATH = "M6 14V10H4Q4 10 4 10Q4 10 4 10V20Q4 20 4 20Q4 20 4 20H20Q20 20 20 20Q20 20 20 20V10Q20 10 20 10Q20 10 20 10H10V8H20Q20.825 8 21.413 8.587Q22 9.175 22 10V20Q22 20.825 21.413 21.413Q20.825 22 20 22H4Q3.175 22 2.588 21.413Q2 20.825 2 20V10Q2 9.175 2.588 8.587Q3.175 8 4 8H6V2H14V6H8V14ZM4 10V14V10Q4 10 4 10Q4 10 4 10V20Q4 20 4 20Q4 20 4 20Q4 20 4 20Q4 20 4 20V10Q4 10 4 10Q4 10 4 10Z";

  const WEB_TRAFFIC_PATH = "M2 12L2 10L5 10L5 12ZM5.4 17.55L4 16.1L6.1 14L7.55 15.4ZM6.1 8L4 5.9L5.4 4.45L7.55 6.6ZM18 20L13.25 15.25L12 19L9 9L19 12L15.3 13.3L20 18ZM10 6L10 3L12 3L12 6ZM15.9 8L14.45 6.6L16.6 4.45L18 5.85Z";
  const RECEIPT_LONG_PATH = "M6 22Q4.75 22 3.88 21.12Q3 20.25 3 19V16H6V2L7.5 3.5L9 2L10.5 3.5L12 2L13.5 3.5L15 2L16.5 3.5L18 2L19.5 3.5L21 2V19Q21 20.25 20.12 21.12Q19.25 22 18 22ZM18 20Q18.43 20 18.71 19.71Q19 19.43 19 19V5H8V16H17V19Q17 19.43 17.29 19.71Q17.57 20 18 20ZM9 9V7H15V9ZM9 12V10H15V12ZM17 9Q16.57 9 16.29 8.71Q16 8.43 16 8Q16 7.58 16.29 7.29Q16.57 7 17 7Q17.43 7 17.71 7.29Q18 7.58 18 8Q18 8.43 17.71 8.71Q17.43 9 17 9ZM17 12Q16.57 12 16.29 11.71Q16 11.43 16 11Q16 10.57 16.29 10.29Q16.57 10 17 10Q17.43 10 17.71 10.29Q18 10.57 18 11Q18 11.43 17.71 11.71Q17.43 12 17 12ZM6 20H15V18H5V19Q5 19.43 5.29 19.71Q5.58 20 6 20ZM5 20Q5 20 5 19.71Q5 19.43 5 19V18V20Z";

  function svgIcon(name, size) {
    const span = document.createElement("span");
    span.className = "mail-view-icon";
    span.setAttribute("aria-hidden", "true");
    if (name === "mailbox" || name === "webtraffic" || name === "receipt") {
      const iconPath = name === "mailbox" ? MAILBOX_PATH : name === "webtraffic" ? WEB_TRAFFIC_PATH : RECEIPT_LONG_PATH;
      span.innerHTML = '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="' + iconPath + '"/></svg>';
    } else {
      span.innerHTML = '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (name === "loader" ? "2.5" : "2") + '" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] || "") + "</svg>";
    }
    return span;
  }

  const statesByRoot = new WeakMap();
  const liveStates = new Set();
  const liveByDraftKey = new Map();
  let draftCounter = 0;
  const pendingSends = [];
  const pendingRfcCaptures = [];
  let observer;
  let scanTimer;
  let sendMonitorTimer;
  let styleAdded = false;
  let settingsLoadPromise = null;
  const sharedSettings = {
    globalTrackingEnabled: true,
    linkTrackingEnabled: true,
    reminder24Enabled: true,
    reminder48Enabled: true,
    reminder72Enabled: true,
    autoTrackEnabled: true
  };
  let sharedSettingsLoaded = false;

  function cleanText(value, limit) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit || 500);
  }


  function extractRfcMessageId(text) {
    const value = String(text || "");
    const direct = value.match(/message-id[^A-Za-z0-9@<]*<?([^<>\s"']+@[^<>\s"']+)>?/i);
    const jsonish = value.match(/rfc822msgid["']?\s*[:=]\s*["'](<[^>\r\n]+>)["']/i);
    const picked = (direct && direct[1]) || (jsonish && jsonish[1]) || "";
    if (!picked) return null;
    return /^<[^>\r\n]+>$/.test(picked) ? picked : `<${picked}>`;
  }

  function extractPermMsgId(text) {
    const match = String(text || "").match(/\b(msg-[af]:[A-Za-z0-9._:-]+)\b/i);
    return match ? match[1] : null;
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
      for (const url of urls) {
        const ik = extractGmailIkFromUrl(url);
        if (ik) return ik;
      }
    } catch (_) {}
    return null;
  }

  function prunePendingRfcCaptures() {
    const now = Date.now();
    for (let i = pendingRfcCaptures.length - 1; i >= 0; i -= 1) {
      const item = pendingRfcCaptures[i];
      if (!item || item.resolved || item.cancelled || now - item.startedAt > 2 * 60 * 1000) pendingRfcCaptures.splice(i, 1);
    }
    if (document.documentElement) {
      if (pendingRfcCaptures.length) document.documentElement.setAttribute('data-mail-view-expect-send-meta-until', String(now + 2 * 60 * 1000));
      else document.documentElement.removeAttribute('data-mail-view-expect-send-meta-until');
    }
  }

  function queuePendingRfcCapture(payload) {
    pendingRfcCaptures.push({ ...payload, startedAt: Date.now(), resolved: false, cancelled: false });
    prunePendingRfcCaptures();
  }

  function cancelPendingRfcCapture(id) {
    for (const item of pendingRfcCaptures) {
      if (item && item.id === id && !item.resolved) item.cancelled = true;
    }
    prunePendingRfcCaptures();
  }

  function nextPendingRfcCapture() {
    prunePendingRfcCaptures();
    return pendingRfcCaptures.find(item => item && !item.resolved && !item.cancelled) || null;
  }

  async function fetchRfcMessageIdFromPermMsgId(permMsgId, forcedIk) {
    try {
      if (!permMsgId) return null;
      const current = new URL(window.location.href);
      const ik = forcedIk || gmailIkValue();
      if (ik) current.searchParams.set('ik', ik);
      current.searchParams.set('view', 'om');
      current.searchParams.set('permmsgid', permMsgId);
      const response = await fetch(current.toString(), { credentials: 'include' });
      if (!response || !response.ok) return null;
      return extractRfcMessageId(await response.text());
    } catch (_) {
      return null;
    }
  }

  async function applyGmailSendMetadata(payload) {
    try {
      const pending = nextPendingRfcCapture();
      if (!pending) return;
      let rfcMessageId = extractRfcMessageId(payload && payload.text) || (payload && payload.rfcMessageId) || null;
      if (!rfcMessageId) {
        const permMsgId = extractPermMsgId(payload && payload.text) || (payload && payload.permMsgId) || null;
        if (permMsgId) rfcMessageId = await fetchRfcMessageIdFromPermMsgId(permMsgId, payload && payload.ik);
      }
      if (!rfcMessageId) return;
      pending.resolved = true;
      await messageRuntime(SENT_MESSAGE, {
        id: pending.id,
        subject: pending.subject,
        recipients: pending.recipients,
        rfcMessageId
      });
    } catch (_) {
      // Best-effort enrichment only.
    } finally {
      prunePendingRfcCaptures();
    }
  }

  function ensureGmailSendObserver() {
    if (document.getElementById('mail-view-send-observer')) return;
    const script = document.createElement('script');
    script.id = 'mail-view-send-observer';
    script.textContent = `(function(){
      if (window.__mailViewSendObserverInstalled) return;
      window.__mailViewSendObserverInstalled = true;
      const POST_TYPE = '__MAIL_VIEW_GMAIL_SEND_META';
      const shouldWatch = () => {
        const el = document.documentElement;
        const until = el ? Number(el.getAttribute('data-mail-view-expect-send-meta-until') || 0) : 0;
        return Number.isFinite(until) && until > Date.now();
      };
      let lastIk = null;
      const extractIkFromUrl = (raw) => {
        const value = String(raw || '');
        const direct = value.match(/[?&]ik=([a-z0-9]+)/i);
        if (direct) return direct[1];
        const token = value.match(/[?&]token=([^&#]+)/i);
        if (!token) return null;
        let decoded = token[1];
        try { decoded = decodeURIComponent(decoded); } catch (_) {}
        const match = decoded.match(/^\[\"cftp\",\"([a-z0-9]+)\"/i);
        return match ? match[1] : null;
      };
      const emit = (text, extra) => {
        if (!shouldWatch()) return;
        const body = String(text || '');
        const ik = (extra && extra.ik) || extractIkFromUrl(extra && extra.url) || extractIkFromUrl(body) || lastIk || null;
        if (ik) lastIk = ik;
        if (!/msg-[af]:|message-id|rfc822msgid/i.test(body)) return;
        window.postMessage({ type: POST_TYPE, text: body.slice(0, 200000), ...(ik ? { ik } : {}), ...(extra || {}) }, '*');
      };
      const wrapFetch = async (orig, input, init) => {
        const response = await orig(input, init);
        try {
          if (shouldWatch() && response && response.ok) {
            const clone = response.clone();
            const text = await clone.text();
            emit(text, { url: String(input && input.url ? input.url : input || '') });
          }
        } catch (_) {}
        return response;
      };
      const origFetch = window.fetch && window.fetch.bind(window);
      if (origFetch) window.fetch = (input, init) => wrapFetch(origFetch, input, init);
      const origOpen = XMLHttpRequest.prototype.open;
      const origSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function(method, url) {
        this.__mailViewUrl = url;
        return origOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function(body) {
        this.addEventListener('load', function() {
          try {
            if (!shouldWatch()) return;
            if (typeof this.responseText !== 'string' || !this.responseText) return;
            emit(this.responseText, { url: String(this.__mailViewUrl || '') });
          } catch (_) {}
        });
        return origSend.apply(this, arguments);
      };
    })();`;
    (document.documentElement || document.head || document.body).appendChild(script);
    script.remove();
  }

  function visible(element) {
    if (!(element instanceof Element) || !element.isConnected) return false;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function addStyle() {
    if (styleAdded || !document.head) return;
    styleAdded = true;
    const style = document.createElement("style");
    style.id = "mail-view-compose-styles";
    style.textContent = [
      ".mail-view-compose-ui,.mail-view-calendar,.mail-view-best-pop,.mail-view-schedule-notice{--mv-bg:#f6f8fc;--mv-surface:#e8f0fe;--mv-surface-2:#d3e3fd;--mv-surface-low:#ffffff;--mv-on:#202124;--mv-on-dim:#444746;--mv-on-mute:#5f6368;--mv-inverse:#202124;--mv-primary:#2656c9;--mv-on-primary:#ffffff;--mv-primary-hover:#1d4eb8;--mv-primary-container:#d3e3fd;--mv-on-primary-container:#041e49;--mv-secondary-container:#e8f0fe;--mv-border:#dadce0;--mv-ring:#2656c9;--mv-track-off:#dadce0;--mv-on-error:#ffffff;--mv-error:#b3261e;--mv-error-container:#f9dedc;--mv-on-error-container:#410e0b;--mv-halo:rgba(38,86,201,.55)}",
      "@media (prefers-color-scheme: dark){.mail-view-compose-ui,.mail-view-calendar,.mail-view-best-pop,.mail-view-schedule-notice{--mv-bg:#111111;--mv-surface:#2c2c2c;--mv-surface-2:#3a3a3a;--mv-surface-low:#1c1c1c;--mv-on:#f5f5f5;--mv-on-dim:#c7c9c7;--mv-on-mute:#a8aba8;--mv-inverse:#111111;--mv-primary:#a8c7fa;--mv-on-primary:#0a305f;--mv-primary-hover:#d3e3fd;--mv-primary-container:#004a77;--mv-on-primary-container:#d3e3fd;--mv-secondary-container:#2c2c2c;--mv-border:#444746;--mv-ring:#a8c7fa;--mv-track-off:#4a4a4a;--mv-on-error:#690005;--mv-error:#ffb4ab;--mv-error-container:#93000a;--mv-on-error-container:#ffdad6;--mv-halo:rgba(168,199,250,.65)}}",
      ".mail-view-compose-ui.mv-force-light,.mail-view-calendar.mv-force-light{--mv-bg:#f6f8fc;--mv-surface:#e8f0fe;--mv-surface-2:#d3e3fd;--mv-surface-low:#ffffff;--mv-on:#202124;--mv-on-dim:#444746;--mv-on-mute:#5f6368;--mv-inverse:#202124;--mv-primary:#2656c9;--mv-on-primary:#ffffff;--mv-primary-hover:#1d4eb8;--mv-primary-container:#d3e3fd;--mv-on-primary-container:#041e49;--mv-secondary-container:#e8f0fe;--mv-border:#dadce0;--mv-ring:#2656c9;--mv-track-off:#dadce0;--mv-on-error:#ffffff;--mv-error:#b3261e;--mv-error-container:#f9dedc;--mv-on-error-container:#410e0b;--mv-halo:rgba(38,86,201,.55)}",
      ".mail-view-compose-ui.mv-force-dark,.mail-view-calendar.mv-force-dark{--mv-bg:#111111;--mv-surface:#2c2c2c;--mv-surface-2:#3a3a3a;--mv-surface-low:#1c1c1c;--mv-on:#f5f5f5;--mv-on-dim:#c7c9c7;--mv-on-mute:#a8aba8;--mv-inverse:#111111;--mv-primary:#a8c7fa;--mv-on-primary:#0a305f;--mv-primary-hover:#d3e3fd;--mv-primary-container:#004a77;--mv-on-primary-container:#d3e3fd;--mv-secondary-container:#2c2c2c;--mv-border:#444746;--mv-ring:#a8c7fa;--mv-track-off:#4a4a4a;--mv-on-error:#690005;--mv-error:#ffb4ab;--mv-error-container:#93000a;--mv-on-error-container:#ffdad6;--mv-halo:rgba(168,199,250,.65)}",
      ".mail-view-compose-ui{display:block;width:100%;box-sizing:border-box;font-family:" + FONT + ";color:var(--mv-on)}",
      ".mail-view-compose-ui .mail-view-icon,.mail-view-controls-row .mail-view-icon{display:inline-flex;align-items:center;flex-shrink:0}",
      ".mail-view-controls-row{position:relative;display:flex;width:100%;align-items:center;justify-content:flex-start;flex-wrap:wrap;gap:6px;margin:0;box-sizing:border-box;z-index:100}",
      ".mail-view-controls-row-native{display:inline-flex;width:auto;max-width:none;height:28px;align-self:center;align-items:center;justify-content:flex-start;flex:0 0 auto;flex-wrap:nowrap;gap:0;margin:0;padding:0;vertical-align:middle;z-index:auto}",
      ".mail-view-native-scroll{min-inline-size:0;max-inline-size:100%;overflow-x:auto;overscroll-behavior-inline:contain}",
      ".mail-view-native-cell{width:1%;white-space:nowrap;vertical-align:middle;padding:0}",
      ".mail-view-controls-row-native .mail-view-pill,.mail-view-controls-row-native .mail-view-best-pill{width:32px;min-width:32px;height:32px;min-height:32px;padding:0;gap:0;justify-content:center;position:relative;isolation:isolate;flex:0 0 32px;border-radius:8px;background:transparent;color:var(--mv-native-ink,#444746)}",
      ".mail-view-controls-row-native :is(.mail-view-pill,.mail-view-best-pill)::before{content:'';position:absolute;inset:2px;border-radius:8px;z-index:-1;pointer-events:none;background:var(--mv-button-surface,transparent)}",
      ".mail-view-controls-row-native .mail-view-pill[data-enabled='true']{--mv-button-surface:#d3e3fd;background:transparent;color:#3c4043}",
      ".mail-view-controls-row-native .mail-view-pill[data-enabled='false']:hover,.mail-view-controls-row-native .mail-view-best-pill:hover{--mv-button-surface:var(--mv-native-hover,#f1f3f4);background:transparent;color:var(--mv-native-ink,#444746)}",
      ".mail-view-controls-row-native.mv-force-dark{--mv-native-ink:#c7c9c7;--mv-native-hover:#2c2c2c}",
      ".mail-view-controls-row-native .mail-view-pill[data-enabled='true']:hover{--mv-button-surface:#c2d7fa;background:transparent}",
      ".mail-view-controls-row-native .mail-view-icon svg{width:20px;height:20px}",
      ".mail-view-controls-row-native .mail-view-pill:focus-within,.mail-view-controls-row-native .mail-view-best-pill:focus-visible{outline:none;box-shadow:none}",
      ".mail-view-controls-row-native .mail-view-pill:has(input:focus-visible)::before,.mail-view-controls-row-native .mail-view-best-pill:focus-visible::before{background-color:color-mix(in srgb,currentColor 18%,var(--mv-button-surface,transparent))}",
      ".mail-view-pill{position:relative;display:inline-flex;align-items:center;gap:8px;height:40px;min-height:40px;padding:0 14px;box-sizing:border-box;border-radius:999px;border:none;background:transparent;color:var(--mv-on-dim);cursor:pointer;user-select:none;flex-shrink:0;font-family:inherit;font-size:14px;font-weight:500;line-height:20px;white-space:nowrap;transition:background-color 200ms cubic-bezier(.2,0,0,1),color 200ms cubic-bezier(.2,0,0,1)}",
      ".mail-view-pill:focus-within{outline:none;box-shadow:0 0 0 2px var(--mv-bg),0 0 0 4px var(--mv-halo)}",
      ".mail-view-pill input{position:absolute;inset:0;width:100%;height:100%;opacity:0;margin:0;cursor:pointer}",
      ".mail-view-pill[data-enabled='true']{background:var(--mv-primary-container);color:var(--mv-on-primary-container)}",
      ".mail-view-pill[data-enabled='true']:hover{background:var(--mv-surface-2)}",
      ".mail-view-pill[data-enabled='false']:hover{background:var(--mv-surface-2);color:var(--mv-on)}",
      ".mail-view-pill[data-disabled='true'] input{cursor:default}",
      ".mail-view-pill[data-disabled='true']{opacity:.55;cursor:default}",
      ".mail-view-best-pill{display:inline-flex;align-items:center;gap:8px;height:40px;min-height:40px;padding:0 14px;box-sizing:border-box;background:var(--mv-surface);color:var(--mv-on-dim);border:none;border-radius:999px;font-family:inherit;font-size:14px;font-weight:500;line-height:20px;white-space:nowrap;cursor:pointer;flex-shrink:0;transition:background-color 200ms cubic-bezier(.2,0,0,1),color 200ms cubic-bezier(.2,0,0,1)}",
      ".mail-view-best-pill:hover{background:var(--mv-surface-2);color:var(--mv-on)}",
      ".mail-view-best-pill:focus-visible{outline:none;box-shadow:0 0 0 2px var(--mv-bg),0 0 0 4px var(--mv-halo)}",
      ".mail-view-state-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;box-sizing:border-box;padding:4px;margin:4px 0;background:#d3e2fd;color:#202124;border:none;border-radius:999px;transition:background-color 200ms cubic-bezier(.2,0,0,1)}",
      ".mail-view-state-bar[data-state='enabled']{background:#d3e2fd}",
      ".mail-view-state-bar[data-state='error']{background:var(--mv-error-container)}",
      ".mail-view-state-left{display:flex;align-items:center;gap:12px;min-width:0}",
      ".mail-view-state-icon{width:32px;height:32px;border-radius:50%;background:#ffffff;color:#3c4043;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:background-color 200ms cubic-bezier(.2,0,0,1),color 200ms cubic-bezier(.2,0,0,1)}",
      ".mail-view-state-bar[data-state='enabled'] .mail-view-state-icon{background:#ffffff;color:#28d166}",
      ".mail-view-state-bar[data-state='error'] .mail-view-state-icon{background:var(--mv-error);color:var(--mv-on-error)}",
      ".mail-view-state-icon .mv-spin svg{animation:mail-view-spin 1s linear infinite}",
      "@keyframes mail-view-spin{to{transform:rotate(360deg)}}",
      ".mail-view-state-texts{display:flex;align-items:center;min-width:0;flex:1;position:relative}",
      ".mail-view-state-title{font-size:13px;font-weight:600;color:#202124;line-height:1.3;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".mail-view-state-bar[data-state='enabled'] .mail-view-state-title{color:#202124}",
      ".mail-view-state-bar[data-state='error'] .mail-view-state-title{color:var(--mv-on-error-container)}",
      ".mail-view-state-desc{position:absolute;left:0;top:0;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap}",
      ".mail-view-state-bar[data-state='error'] .mail-view-state-desc{color:var(--mv-on-error-container)}",
      ".mail-view-state-actions{display:flex;align-items:center;gap:8px;flex-shrink:0}",
      ".mail-view-state-action{display:inline-flex;align-items:center;gap:8px;height:32px;min-height:32px;padding:0 14px;box-sizing:border-box;background:#ffffff;color:#202124;border:none;border-radius:999px;font-family:inherit;font-size:13px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background-color 200ms cubic-bezier(.2,0,0,1),transform 200ms cubic-bezier(.2,0,0,1)}",
      ".mail-view-state-action:hover:not(:disabled){background:#e8f0fe}",
      ".mail-view-state-action:active:not(:disabled){transform:scale(.98)}",
      ".mail-view-state-action:focus-visible{outline:none;box-shadow:0 0 0 2px #d3e2fd,0 0 0 4px rgba(32,33,36,.6)}",
      ".mail-view-state-action:disabled{background:rgba(255,255,255,.55);color:#5f6368;cursor:default}",
      ".mail-view-state-action[hidden]{display:none!important}",
      ".mail-view-vendor-notice{display:block;font-size:11px;line-height:16px;color:var(--mv-on-mute);margin:4px 0}",
      ".mail-view-best-backdrop{position:fixed;inset:0;z-index:2147483646;background:transparent}",
      ".mail-view-best-pop{position:fixed;width:360px;max-width:calc(100vw - 16px);max-height:82vh;overflow:auto;background:var(--mv-bg);color:var(--mv-on);border:none;border-radius:28px;box-shadow:0 24px 48px rgba(0,0,0,.5),0 4px 12px rgba(0,0,0,.4);z-index:2147483647;font-family:" + FONT + "}",
      ".mail-view-best-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:16px 16px 6px}",
      ".mail-view-best-title{font-size:13px;font-weight:700;color:var(--mv-on);line-height:1.3}",
      ".mail-view-best-sub{font-size:11px;color:var(--mv-on-dim);line-height:1.4;margin-top:2px}",
      ".mail-view-best-close{flex:0 0 auto;width:40px;height:40px;border:none;border-radius:50%;background:var(--mv-surface);color:var(--mv-on-dim);cursor:pointer;display:flex;align-items:center;justify-content:center;transition:background-color 200ms cubic-bezier(.2,0,0,1),color 200ms cubic-bezier(.2,0,0,1)}",
      ".mail-view-best-close:hover{background:var(--mv-surface-2);color:var(--mv-on)}",
      ".mail-view-best-close:focus-visible{outline:none;box-shadow:0 0 0 2px var(--mv-bg),0 0 0 4px var(--mv-halo)}",
      ".mail-view-best-list{display:grid}",
      ".mail-view-best-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 16px}",
      ".mail-view-best-when{font-size:12px;font-weight:600;color:var(--mv-on)}",
      ".mail-view-best-meta{display:flex;align-items:center;gap:6px;margin-top:3px}",
      ".mail-view-best-badge{font-size:10px;font-weight:600;padding:3px 10px;border-radius:999px;border:none}",
      ".mail-view-best-badge-history{background:var(--mv-primary);color:var(--mv-on-primary)}",
      ".mail-view-best-badge-fallback{background:var(--mv-surface);color:var(--mv-on-dim)}",
      ".mail-view-best-opens{font-size:11px;color:var(--mv-on-mute)}",
      ".mail-view-best-schedule{flex:0 0 auto;min-height:36px;padding:6px 14px;background:var(--mv-primary);color:var(--mv-on-primary);border:none;border-radius:999px;font-size:11px;font-weight:600;cursor:pointer;font-family:inherit;transition:background-color 200ms cubic-bezier(.2,0,0,1)}",
      ".mail-view-best-schedule:hover{background:var(--mv-primary-hover)}",
      ".mail-view-best-schedule:focus-visible{outline:none;box-shadow:0 0 0 2px var(--mv-bg),0 0 0 4px var(--mv-halo)}",
      ".mail-view-best-schedule:disabled{background:var(--mv-surface-2);color:var(--mv-on-mute);cursor:default}",
      ".mail-view-best-status{padding:8px 16px;font-size:11px;line-height:1.4;color:var(--mv-on-dim)}",
      ".mail-view-best-status-error{color:var(--mv-error)}",
      ".mail-view-best-foot{padding:10px 16px 14px;font-size:11px;color:var(--mv-on-mute);line-height:1.4}",
      ".mail-view-state-actions .mail-view-pill-links{border-radius:999px;padding:0 14px;height:40px;min-height:40px;background:transparent;color:var(--mv-on-dim)}",
      ".mail-view-state-actions .mail-view-pill-links[data-enabled='false']:hover{background:var(--mv-surface-2);color:var(--mv-on)}",
      ".mail-view-state-actions .mail-view-pill-links[data-enabled='true']:hover{background:var(--mv-surface-2)}",
      ".mail-view-state-actions .mail-view-pill-links[data-enabled='true']{background:var(--mv-primary-container);color:var(--mv-on-primary-container)}",
      ".mail-view-state-actions .mail-view-pill-links[data-enabled='false']{background:transparent;color:var(--mv-on-dim)}",
      ".mail-view-calendar{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:760px;height:580px;max-width:94vw;max-height:92vh;background:var(--mv-bg);color:var(--mv-on);border:none;border-radius:28px;box-shadow:0 24px 56px rgba(0,0,0,.55);z-index:2147483647;overflow:hidden;font-family:" + FONT + ";display:flex;flex-direction:column}",
      ".mail-view-cal-head{display:flex;align-items:center;gap:8px;padding:12px 16px 8px;flex-wrap:wrap}",
      ".mail-view-cal-title{font-size:14px;font-weight:600;color:var(--mv-on);margin-right:4px}",
      ".mail-view-cal-navbtn{min-height:40px;padding:8px 16px;border:none;border-radius:999px;background:var(--mv-surface);color:var(--mv-on-dim);font-size:12px;font-weight:500;cursor:pointer;font-family:inherit;transition:background-color 200ms cubic-bezier(.2,0,0,1),color 200ms cubic-bezier(.2,0,0,1)}",
      ".mail-view-cal-navbtn:hover{background:var(--mv-surface-2);color:var(--mv-on)}",
      ".mail-view-cal-navbtn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--mv-bg),0 0 0 4px var(--mv-halo)}",
      ".mail-view-cal-month{font-size:14px;font-weight:600;color:var(--mv-on);min-width:130px;text-align:center}",
      ".mail-view-cal-chip{display:inline-flex;align-items:center;gap:4px;padding:4px 10px;border-radius:999px;font-size:10px;font-weight:600}",
      ".mail-view-cal-chip-sent{background:var(--mv-primary);color:var(--mv-on-primary)}",
      ".mail-view-cal-chip-sched{background:var(--mv-surface);color:var(--mv-on)}",
      ".mail-view-cal-trend{color:var(--mv-on-dim);font-size:11px;font-weight:600}",
      ".mail-view-cal-dot{width:8px;height:8px;border-radius:50%;background:var(--mv-on);display:inline-block}",
      ".mail-view-cal-help{width:40px;height:40px;border-radius:50%;border:none;background:var(--mv-surface);color:var(--mv-on-dim);cursor:pointer;font-size:12px;font-weight:700;transition:background-color 200ms cubic-bezier(.2,0,0,1),color 200ms cubic-bezier(.2,0,0,1)}",
      ".mail-view-cal-help:hover{background:var(--mv-surface-2);color:var(--mv-on)}",
      ".mail-view-cal-help:focus-visible{outline:none;box-shadow:0 0 0 2px var(--mv-bg),0 0 0 4px var(--mv-halo)}",
      ".mail-view-cal-legend{padding:2px 16px 8px;font-size:11px;line-height:1.5;color:var(--mv-on-dim)}",
      ".mail-view-cal-sub{padding:2px 16px 8px;font-size:11px;color:var(--mv-on-mute)}",
      ".mail-view-cal-body{flex:1;overflow:auto;min-height:0;padding:0 8px 8px}",
      ".mail-view-cal-grid{display:grid;grid-template-columns:56px repeat(7,minmax(78px,1fr));gap:2px;min-width:640px}",
      ".mail-view-cal-dh{position:sticky;top:0;background:var(--mv-bg);z-index:2;text-align:center;padding:6px 2px;font-size:11px;color:var(--mv-on-mute);font-weight:600}",
      ".mail-view-cal-dh-num{display:block;font-size:14px;color:var(--mv-on)}",
      ".mail-view-cal-dh-today .mail-view-cal-dh-num{display:inline-block;background:var(--mv-primary);color:var(--mv-on-primary);border-radius:999px;padding:1px 9px}",
      ".mail-view-cal-th{font-size:11px;color:var(--mv-on-mute);text-align:right;padding:4px 8px 0 0;height:32px;box-sizing:border-box}",
      ".mail-view-cal-cell{height:32px;border:none;border-radius:999px;background:var(--mv-surface-low);padding:0;margin:0;font-family:inherit;font-size:10px;color:var(--mv-on-dim);cursor:default;text-align:center;overflow:hidden;white-space:nowrap;transition:background-color 200ms cubic-bezier(.2,0,0,1),color 200ms cubic-bezier(.2,0,0,1)}",
      "button.mail-view-cal-cell{cursor:pointer}",
      "button.mail-view-cal-cell:hover{background:var(--mv-surface);color:var(--mv-on)}",
      "button.mail-view-cal-cell:focus-visible{outline:none;box-shadow:inset 0 0 0 2px var(--mv-halo)}",
      ".mail-view-cal-cell[data-past='true']{color:var(--mv-on-mute);opacity:.55}",
      ".mail-view-cal-cell[data-suggested='true']{box-shadow:inset 0 0 0 2px var(--mv-primary);background:var(--mv-surface-2);color:var(--mv-on);font-weight:700}",
      ".mail-view-cal-cell[data-selected='true']{background:var(--mv-primary)!important;color:var(--mv-on-primary)!important;box-shadow:inset 0 0 0 2px var(--mv-primary)}",
      ".mail-view-cal-foot{display:flex;align-items:center;gap:10px;padding:12px 16px 16px;flex-wrap:wrap}",
      ".mail-view-cal-chosen{font-size:12px;font-weight:600;color:var(--mv-on);flex:1;min-width:160px}",
      ".mail-view-cal-schedule-btn{min-height:40px;padding:8px 18px;background:var(--mv-primary);color:var(--mv-on-primary);border:none;border-radius:999px;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit;transition:background-color 200ms cubic-bezier(.2,0,0,1)}",
      ".mail-view-cal-schedule-btn:hover:not(:disabled){background:var(--mv-primary-hover)}",
      ".mail-view-cal-schedule-btn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--mv-bg),0 0 0 4px var(--mv-halo)}",
      ".mail-view-cal-schedule-btn:disabled{background:var(--mv-surface-2);color:var(--mv-on-mute);cursor:default}",
      ".mail-view-cal-nowline{box-shadow:inset 0 0 0 2px var(--mv-error)}",
      "@media (max-width:680px){.mail-view-cal-grid{grid-template-columns:44px repeat(7,minmax(46px,1fr));min-width:0}.mail-view-cal-cell{font-size:8px}.mail-view-cal-month{min-width:100px}}",
      "@media (prefers-reduced-motion:reduce){.mail-view-compose-ui *,.mail-view-calendar *,.mail-view-best-pop *{transition-duration:.01ms!important;animation-duration:.01ms!important}}"
    ].join("\n");
    document.head.appendChild(style);
  }

  const PROTECTED_SELECTOR = ".gmail_signature, .gmail_quote, .gmail_attr";
  function isProtectedElement(element) {
    if (!(element instanceof Element)) return false;
    return Boolean(element.closest(PROTECTED_SELECTOR));
  }
  function isProtectedTopLevel(node, editor) {
    if (!node || node.parentNode !== editor || node.nodeType !== 1) return false;
    return node.matches(".gmail_signature") || node.matches(".gmail_quote") || node.matches(".gmail_attr") ||
      isProtectedElement(node);
  }
  function topLevelChild(editor, node) {
    let current = node;
    while (current && current.parentNode !== editor) current = current.parentNode;
    return current;
  }
  function firstProtectedChild(editor) {
    for (const child of editor.childNodes) {
      if (isProtectedTopLevel(child, editor)) return child;
    }
    const found = editor.querySelector(".gmail_signature, .gmail_quote");
    return found ? topLevelChild(editor, found) : null;
  }
  function dispatchEditorInput(state, suppress) {
    const editor = state.editor;
    if (!editor) return;
    if (suppress) {
      state.suppressInputCount = (state.suppressInputCount || 0) + 1;
      state.ownMutationGuardUntil = Date.now() + 1200;
    }
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    if (suppress) state.suppressInputCount = Math.max(0, (state.suppressInputCount || 1) - 1);
  }
  function noteOwnEditorMutation(state) {
    state.ownMutationGuardUntil = Date.now() + 1200;
  }

  function findEditor(root) {
    return root.querySelector('.Am.Al.editable.LW-avf[contenteditable="true"]') ||
      root.querySelector('[role="textbox"][contenteditable="true"][aria-label="Message Body" i]') ||
      root.querySelector('[role="textbox"][contenteditable="true"]:not([aria-label="Describe your message" i])');
  }

  function composeRootFor(element) {
    return element.closest('[role="dialog"]') ||
      element.closest(".M9") ||
      element.closest(".AD") ||
      element.closest("[data-mt-composer]") ||
      element.parentElement;
  }

  function labelOf(element) {
    return cleanText([
      element.getAttribute("aria-label"),
      element.getAttribute("data-tooltip"),
      element.getAttribute("title"),
      element.innerText,
      element.textContent
    ].filter(Boolean).join(" "), 180).toLowerCase();
  }

  function getSendButton(root) {
    const candidates = Array.from(root.querySelectorAll('button, [role="button"]'))
      .filter(visible)
      .map(element => ({ element, label: labelOf(element) }))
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
    const subject = cleanText(subjectInput?.value || "", 998);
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

  function trackerPresence(root) {
    const scope = root || document;
    const trackmailbox = Boolean(scope.querySelector("#nomos-global-toggle, .nomos-status-badge, .nomos-tracking-pixel"));
    const mailsuite = Boolean(scope.querySelector("[data-mt-composer], .mt-tool-button, .mt-send"));
    return { trackmailbox, mailsuite };
  }

  function activeTrackerReason(state) {
    const editor = state.editor;
    const root = state.root;
    const rootTracked = root.getAttribute && root.getAttribute("data-tracking-enabled") === "true";
    if (rootTracked || (root.matches && root.matches("[data-tracking-enabled='true']"))) {
      return "TrackMailBox already added tracking to this message. Turn it off before using Mail Receipts.";
    }
    if (editor.querySelector(".nomos-tracking-pixel") || root.querySelector("[data-tracking-enabled='true']")) {
      return "TrackMailBox already added tracking to this message. Turn it off before using Mail Receipts.";
    }
    if (editor.querySelector(".mt-signature, .mt-old-signature, img[src*='mailtrack.io/trace'], img[src*='mailsuite.com/trace']")) {
      return "Mailtrack already added tracking to this message. Turn it off before using Mail Receipts.";
    }
    const checkedMailtrackToggle = Array.from(root.querySelectorAll(".mt-track-opens-item"))
      .some(item => visible(item) && Boolean(
        item.querySelector("input#trackingEnabled")?.checked ||
        item.querySelector("[role='checkbox'][aria-checked='true']")
      ));
    if (checkedMailtrackToggle) {
      return "Mailtrack open tracking is enabled for this message. Turn it off before using Mail Receipts.";
    }
    return "";
  }

  function messageRuntime(type, details) {
    return chrome.runtime.sendMessage(Object.assign({ type }, details || {}));
  }

  function withTimeout(promise, timeoutMs, message) {
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  function collectLinks(state) {
    const seen = new Set();
    const links = [];
    for (const anchor of state.editor.querySelectorAll("a[href]")) {
      if (anchor.dataset.mailViewLink) continue;
      if (isProtectedElement(anchor)) continue;
      let parsed;
      try { parsed = new URL(anchor.href); } catch { continue; }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      if (parsed.username || parsed.password) continue;
      const value = parsed.toString();
      if (seen.has(value)) continue;
      seen.add(value);
      links.push(value);
      if (links.length >= 50) break;
    }
    return links;
  }

  function collectCurrentOriginalLinks(state) {
    const seen = new Set();
    const links = [];
    const rewriteByAnchor = new Map((state.linkRewrites || []).map(item => [item.anchor, item]));
    for (const anchor of state.editor.querySelectorAll("a[href]")) {
      if (isProtectedElement(anchor)) continue;
      let value = null;
      const rewrite = anchor.dataset.mailViewLink ? rewriteByAnchor.get(anchor) : null;
      if (rewrite && anchor.href === rewrite.redirect) {
        value = rewrite.original;
      } else {
        try {
          const parsed = new URL(anchor.href);
          if ((parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.username && !parsed.password) {
            value = parsed.toString();
          }
        } catch { value = null; }
      }
      if (!value || seen.has(value)) continue;
      seen.add(value);
      links.push(value);
      if (links.length >= 50) break;
    }
    return links;
  }

  function restoreLinkRewrites(state) {
    for (const item of state.linkRewrites || []) {
      if (item.anchor.isConnected) {
        item.anchor.href = item.original;
        delete item.anchor.dataset.mailViewLink;
      }
    }
    state.linkRewrites = [];
  }

  function applyLinkRewrites(state, returnedLinks) {
    restoreLinkRewrites(state);
    const byUrl = new Map();
    for (const link of returnedLinks || []) {
      if (link && typeof link.url === "string" && typeof link.redirectUrl === "string") {
        byUrl.set(link.url, link.redirectUrl);
      }
    }
    if (!byUrl.size) return;
    for (const anchor of state.editor.querySelectorAll("a[href]")) {
      if (anchor.dataset.mailViewLink) continue;
      if (isProtectedElement(anchor)) continue;
      let href;
      try { href = new URL(anchor.href).toString(); } catch { continue; }
      const redirect = byUrl.get(href);
      if (!redirect) continue;
      state.linkRewrites.push({ anchor, original: href, redirect });
      anchor.href = redirect;
      anchor.dataset.mailViewLink = "1";
    }
    if (state.linkRewrites.length) {
      noteOwnEditorMutation(state);
      dispatchEditorInput(state, true);
    }
  }

  function globalIsOff() {
    return sharedSettingsLoaded && !sharedSettings.globalTrackingEnabled;
  }

  function effectiveLinkPref(state) {
    return state.linkOverride !== null && state.linkOverride !== undefined
      ? state.linkOverride
      : sharedSettings.linkTrackingEnabled;
  }

  function effectiveLinkTracking(state) {
    return Boolean(state.checkbox.checked && effectiveLinkPref(state));
  }

  function applySettingsValues(data) {
    if (!data || typeof data !== "object") return;
    const wasManual = sharedSettingsLoaded && sharedSettings.autoTrackEnabled === false;
    for (const key of Object.keys(sharedSettings)) {
      if (typeof data[key] === "boolean") sharedSettings[key] = data[key];
    }
    sharedSettingsLoaded = true;
    const isManual = sharedSettings.autoTrackEnabled === false;
    if (wasManual && !isManual) {
      for (const state of liveStates) state.userToggled = false;
    }
  }

  function containsPromptText(node) {
    if (!node || !node.querySelectorAll) return false;
    for (const el of node.querySelectorAll("div, span, [role='textbox'], textarea")) {
      const text = cleanText(el.getAttribute && el.getAttribute("aria-label") || el.innerText || el.textContent, 80);
      if (/describe your message/i.test(text) && text.length < 80) return true;
    }
    return false;
  }

  function resolveNativeActionGroup(state) {
    const send = state.sendButton;
    const editor = state.editor;
    if (!send || !editor || !send.isConnected) return null;
    if (editor.contains(send)) return null;
    let group = send;
    let guard = 0;
    while (group.parentElement && group.parentElement !== state.root && guard < 12) {
      guard += 1;
      const parent = group.parentElement;
      if (parent.contains(editor)) break;
      if (parent.querySelector('input[name="subjectbox"], input[name="subject"], input[name="to"]')) break;
      if (containsPromptText(parent) && !containsPromptText(group)) break;
      group = parent;
    }
    if (!group || group === editor || group.contains(editor)) return null;
    if (!(editor.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING)) return null;
    return group;
  }

  function resolveMount(state) {
    const group = resolveNativeActionGroup(state);
    if (!group) return null;
    const mountParent = group.parentElement;
    if (!mountParent || mountParent === state.editor || state.editor.contains(mountParent)) return null;
    if (mountParent.closest('button, a, [role="button"], [role="menu"], [role="menuitem"], input, textarea, select, label')) return null;
    const tag = mountParent.tagName;
    const isTableSection = tag === "TBODY" || tag === "THEAD" || tag === "TFOOT" || tag === "TABLE";
    if (isTableSection) {
      if (group.tagName !== "TR") return null;
      return { group, mountParent, before: group, table: true };
    }
    if (tag === "TR" || tag === "COLGROUP" || tag === "COL") return null;
    let display = "";
    let direction = "";
    try {
      const cs = getComputedStyle(mountParent);
      display = cs.display; direction = cs.flexDirection;
    } catch (_) { return null; }
    if (display === "none") return null;
    if (display === "inline-flex" || display === "inline-block" || display === "inline") return null;
    if (display === "flex" && direction !== "column" && direction !== "column-reverse") return null;
    const stacking = ["block", "flex", "grid", "table-cell", "list-item", "flow-root", "table"];
    if (!stacking.includes(display)) return null;
    return { group, mountParent, before: group, table: false };
  }

  function nativeButtonLabel(button) {
    return cleanText([
      button.getAttribute("aria-label"), button.getAttribute("data-tooltip"),
      button.getAttribute("title"), button.innerText, button.textContent
    ].filter(Boolean).join(" "), 180).toLowerCase();
  }

  function directChildWithin(node, parent) {
    let child = node;
    while (child.parentElement && child.parentElement !== parent) child = child.parentElement;
    return child.parentElement === parent ? child : null;
  }

  function resolveNativeControlsMount(state) {
    const group = resolveNativeActionGroup(state);
    if (!group) return null;
    const buttons = Array.from(group.querySelectorAll('button, [role="button"]'))
      .filter(button => button !== state.sendButton && visible(button) &&
        !button.closest('.mail-view-compose-ui, .mail-view-controls-row-native'));
    const more = buttons.find(button => /more options/.test(nativeButtonLabel(button)));
    const regular = buttons.findLast(button =>
      /signature|confidential mode|insert photo|insert image|insert link|emoji|attach files|formatting options|show formatting|help me write/.test(nativeButtonLabel(button)));
    // Gmail keeps the normal compose actions in a flex group and More in a separate cell.
    const groupParent = regular?.parentElement;
    if (more && groupParent && !groupParent.contains(more) &&
        (regular.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING) &&
        ["flex", "inline-flex"].includes(getComputedStyle(groupParent).display) &&
        getComputedStyle(groupParent).flexDirection === "row" &&
        buttons.some(button => button !== regular && button.parentElement === groupParent)) {
      return { kind: "flex", parent: groupParent, reference: regular, anchor: regular, before: false,
        grouped: true, scrollHost: group.matches("div") ? group : null };
    }
    const anchor = more || regular || buttons.find(button => /discard draft|delete draft/.test(nativeButtonLabel(button)));
    if (!anchor) return null;
    const before = anchor !== regular;
    const scrollHost = group.matches("div") ? group : null;
    let nestedMount = null;
    for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
      const reference = directChildWithin(anchor, parent);
      if (reference && !reference.contains(state.sendButton)) {
        const sharesSend = parent.contains(state.sendButton);
        const kind = parent.tagName === "TR" && reference.matches("td, th") ? "table" :
          ["flex", "inline-flex"].includes(getComputedStyle(parent).display) &&
          getComputedStyle(parent).flexDirection === "row" ? "flex" : null;
        if (kind) {
          const mount = { kind, parent, reference, anchor, before, scrollHost };
          if (sharesSend) return nestedMount || mount;
          const siblingAction = buttons.some(button => parent.contains(button) && !reference.contains(button));
          if (!nestedMount && siblingAction) nestedMount = mount;
        }
      }
      if (parent === group) break;
    }
    return nestedMount;
  }

  function nativeControlsMountValid(state) {
    const mount = state.nativeControlsMount;
    if (!mount || !mount.parent.isConnected || mount.reference.parentElement !== mount.parent ||
        !mount.reference.contains(mount.anchor)) return false;
    const host = state.nativeControlsCell || state.controlsRow;
    return host.parentElement === mount.parent &&
      (!state.nativeControlsCell || state.controlsRow.parentElement === host);
  }

  function ensureNativeControlsMounted(state) {
    if (nativeControlsMountValid(state)) return true;
    const mount = resolveNativeControlsMount(state);
    if (!mount) return false;
    const previous = state.nativeControlsMount;
    if (previous?.scrollHost !== mount.scrollHost) previous?.scrollHost?.classList.remove("mail-view-native-scroll");
    state.nativeControlsMount = mount;
    const existingHost = state.nativeControlsCell || state.controlsRow;
    const adjacent = mount.before ? existingHost.nextElementSibling : existingHost.previousElementSibling;
    if (existingHost.parentElement === mount.parent && adjacent === mount.reference) return true;
    if (state.nativeControlsCell) state.nativeControlsCell.remove();
    state.nativeControlsCell = null;
    state.controlsRow.classList.add("mail-view-controls-row-native");
    let host = state.controlsRow;
    if (mount.kind === "table") {
      host = document.createElement("td");
      host.className = "mail-view-native-cell";
      host.appendChild(state.controlsRow);
      state.nativeControlsCell = host;
    }
    // Align the glyph with the next native slot while keeping the full click target.
    const inset = mount.grouped ? Math.max(0, (32 - mount.reference.getBoundingClientRect().width) / 2) : 0;
    state.controlsRow.style.marginInlineStart = -inset + "px";
    state.controlsRow.style.marginInlineEnd = inset + "px";
    if (mount.before) mount.reference.before(host);
    else mount.reference.after(host);
    state.stats.rowMoves += 1;
    return true;
  }

  function pinnedMountValid(state) {
    if (!state || !state.wrapper || !state.wrapper.isConnected) return false;
    if (!state.mountedParent || !state.mountedParent.isConnected) return false;
    if (state.mountedTableHost) {
      const host = state.tableHost || state.mountedTableHost;
      if (!host || !host.isConnected || host.parentNode !== state.mountedParent) return false;
      const cell = host.firstElementChild;
      return Boolean(cell && state.wrapper.parentNode === cell);
    }
    if (state.wrapper.parentNode !== state.mountedParent) return false;
    const before = state.mountedBefore;
    if (!before || !before.isConnected || before.parentNode !== state.mountedParent) return false;
    return true;
  }

  function mountWrapper(state, mount) {
    const wrapper = state.wrapper;
    let moved = false;
    if (mount.table) {
      let host = state.tableHost;
      if (!host || !host.isConnected || host.parentNode !== mount.mountParent) {
        if (host) host.remove();
        host = document.createElement("tr");
        host.className = "mail-view-compose-table-row";
        const cell = document.createElement("td");
        cell.setAttribute("colspan", "2");
        host.appendChild(cell);
        mount.mountParent.insertBefore(host, mount.before);
        state.tableHost = host;
        moved = true;
      }
      const cell = state.tableHost.firstElementChild;
      if (cell && wrapper.parentNode !== cell) { cell.appendChild(wrapper); moved = true; }
    } else {
      if (state.tableHost) { state.tableHost.remove(); state.tableHost = null; }
      if (wrapper.parentNode !== mount.mountParent) {
        mount.mountParent.insertBefore(wrapper, mount.before);
        moved = true;
      }
    }
    if (moved && state.stats) state.stats.mounts += 1;
    state.mountedParent = mount.mountParent;
    state.mountedBefore = mount.before;
    state.mountedTableHost = mount.table ? state.tableHost : null;
    state.mountInfo = mount;
  }

  function ensureWrapperMounted(state) {
    if (pinnedMountValid(state)) return state.mountInfo;
    const mount = resolveMount(state);
    if (!mount) return null;
    mountWrapper(state, mount);
    return mount;
  }

  function collectFooterNodes(state) {
    const found = [];
    const seen = new Set();
    let node = state.sendButton;
    let guard = 0;
    while (node && node !== state.root && guard < 16) {
      guard += 1;
      if (node instanceof Element && !node.contains(state.editor) && !seen.has(node)) {
        seen.add(node);
        found.push(node);
      }
      node = node.parentElement;
      if (node && node.contains && node.contains(state.editor) && node !== state.root) {
        // Keep climbing only to include a mount parent that does not contain the
        // editor; ancestors above one that does are dialog sized nodes.
        const parentOfInterest = node.parentElement;
        if (!parentOfInterest || parentOfInterest === state.root) break;
        // If this containing node is the mount parent its parent is the break point.
        if (state.mountInfo && node === state.mountInfo.mountParent) break;
        // Otherwise continue: a higher sibling container cannot contain send
        // without also containing editor in Gmail compose structure, but stop
        // at the first editor-containing ancestor to avoid dialog growth.
        break;
      }
    }
    return found;
  }

  function collectBodyNodes(state) {
    const found = [];
    const seen = new Set();
    let node = state.editor;
    let guard = 0;
    while (node && node !== state.root && guard < 16) {
      guard += 1;
      if (node instanceof Element && !seen.has(node)) { seen.add(node); found.push(node); }
      node = node.parentElement;
    }
    return found;
  }

  function fitterAdjust(state, element, prop, delta, min) {
    if (!element || !element.style || !state.fitter) return false;
    const key = prop[0].toUpperCase() + prop.slice(1);
    const baseKey = "mailViewBase" + key;
    const mineKey = "mailViewMine" + key;
    const cur = element.style[prop];
    if (!delta || !cur.endsWith("px")) {
      if (cur && cur === element.dataset[mineKey] && element.dataset[baseKey] !== undefined) {
        element.style[prop] = element.dataset[baseKey] + "px";
      }
      const props = state.fitter.tracked.get(element);
      props?.delete(prop);
      if (props && !props.size) state.fitter.tracked.delete(element);
      delete element.dataset[baseKey];
      delete element.dataset[mineKey];
      return false;
    }
    const parsed = parseFloat(cur);
    if (!Number.isFinite(parsed)) return false;
    if (cur !== element.dataset[mineKey]) element.dataset[baseKey] = String(parsed);
    const base = parseFloat(element.dataset[baseKey] || String(parsed));
    const effectiveBase = Number.isFinite(base) ? base : parsed;
    const want = Math.max(min, effectiveBase + delta) + "px";
    if (element.dataset[mineKey] !== want) element.dataset[mineKey] = want;
    if (!state.fitter.tracked.has(element)) state.fitter.tracked.set(element, new Set());
    state.fitter.tracked.get(element).add(prop);
    if (cur !== want) element.style[prop] = want;
    return true;
  }

  function outerHeightOf(element) {
    if (!element || !element.isConnected) return 0;
    const cs = getComputedStyle(element);
    if (cs.display === "none" || cs.visibility === "hidden") return 0;
    const rect = element.getBoundingClientRect();
    if (!rect.height) return 0;
    return element.offsetHeight + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
  }

  function topLevelRowsHeight(state) {
    let total = 0;
    if (state.bar && state.bar.parentElement === state.wrapper) total += outerHeightOf(state.bar);
    if (state.presenceNotice && state.presenceNotice.parentElement === state.wrapper) total += outerHeightOf(state.presenceNotice);
    if (state.controlsRow && state.controlsRow.parentElement === state.wrapper) total += outerHeightOf(state.controlsRow);
    return total;
  }

  function rootOrDialogPinned(state) {
    let node = state.wrapper.parentElement;
    let guard = 0;
    while (node && guard < 16) {
      guard += 1;
      if (node.style && node.style.height) return true;
      if (node === state.root) break;
      node = node.parentElement;
    }
    return false;
  }

  function fitNow(state) {
    const fitter = state.fitter;
    if (!fitter || fitter.disposed || fitter.fitting) return;
    if (!state.wrapper.isConnected || !state.sendButton || !state.sendButton.isConnected) return;
    fitter.fitting = true;
    try {
      const scrollHost = state.nativeControlsMount?.scrollHost;
      if (scrollHost) {
        scrollHost.classList.toggle("mail-view-native-scroll", scrollHost.scrollWidth > scrollHost.clientWidth + 1);
      }
      const extra = topLevelRowsHeight(state);
      if (!extra && !fitter.tracked.size) return;
      const footers = collectFooterNodes(state);
      let pinned = false;
      for (const footer of footers) pinned = fitterAdjust(state, footer, "height", extra, 0) || pinned;
      if (pinned || rootOrDialogPinned(state) || extra > 0) {
        fitterAdjust(state, state.editor, "minHeight", -extra, 60);
        for (const body of collectBodyNodes(state)) {
          if (body === state.editor) continue;
          fitterAdjust(state, body, "height", -extra, 80);
          fitterAdjust(state, body, "minHeight", -extra, 80);
        }
      }
    } catch (_) {
    } finally {
      fitter.fitting = false;
    }
  }

  function scheduleFit(state) {
    if (!state.fitter || state.fitter.fitQueued) return;
    state.fitter.fitQueued = true;
    requestAnimationFrame(() => {
      if (state.fitter) state.fitter.fitQueued = false;
      fitNow(state);
    });
  }

  function teardownFitter(state) {
    const fitter = state.fitter;
    if (!fitter) return;
    fitter.disposed = true;
    if (fitter.mutationObserver) fitter.mutationObserver.disconnect();
    if (fitter.resizeObserver) fitter.resizeObserver.disconnect();
    state.fitter = null;
    for (const [element, props] of fitter.tracked) {
      for (const prop of props) {
        const key = prop[0].toUpperCase() + prop.slice(1);
        const baseKey = "mailViewBase" + key;
        const mineKey = "mailViewMine" + key;
        const base = element.dataset ? element.dataset[baseKey] : undefined;
        if (element.style && element.style[prop] === element.dataset[mineKey]) element.style[prop] = base !== undefined && Number.isFinite(parseFloat(base)) ? parseFloat(base) + "px" : "";
        if (element.dataset) { delete element.dataset[baseKey]; delete element.dataset[mineKey]; }
      }
    }
    fitter.tracked.clear();
  }

  function setupFitter(state) {
    if (state.fitter) teardownFitter(state);
    const footers = collectFooterNodes(state);
    const bodies = collectBodyNodes(state);
    const targets = [...new Set([...footers, ...bodies, state.editor].filter(Boolean))];
    const fitter = {
      tracked: new Map(),
      fitting: false,
      fitQueued: false,
      disposed: false,
      mutationObserver: null,
      resizeObserver: null
    };
    state.fitter = fitter;
    fitter.mutationObserver = new MutationObserver(() => scheduleFit(state));
    for (const target of targets) {
      try { fitter.mutationObserver.observe(target, { attributes: true, attributeFilter: ["style"] }); } catch (_) {}
    }
    if (typeof ResizeObserver !== "undefined") {
      fitter.resizeObserver = new ResizeObserver(() => scheduleFit(state));
      const mount = state.nativeControlsMount;
      const observed = new Set([state.controlsRow, state.bar, state.wrapper, state.root, mount?.parent, mount?.anchor, mount?.scrollHost]);
      for (const target of observed) {
        if (target) { try { fitter.resizeObserver.observe(target); } catch (_) {} }
      }
    }
    fitNow(state);
  }

  function fitComposeFooter(state) {
    scheduleFit(state);
  }

  function parseLuminance(bg) {
    if (!bg) return null;
    const match = String(bg).match(/rgba?\(\s*([0-9.]+)[, ]+([0-9.]+)[, ]+([0-9.]+)(?:[, /]+([0-9.]+))?\s*\)/);
    if (!match) return null;
    const alpha = match[4] === undefined ? 1 : parseFloat(match[4]);
    if (!Number.isFinite(alpha) || alpha < 0.05) return null;
    const r = parseFloat(match[1]) / 255;
    const g = parseFloat(match[2]) / 255;
    const b = parseFloat(match[3]) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function updatePopupTheme(state) {
    if (!state.wrapper || !state.root) return;
    let node = state.root;
    let light = null;
    let guard = 0;
    while (node && guard < 8) {
      guard += 1;
      try {
        const lum = parseLuminance(getComputedStyle(node).backgroundColor);
        if (lum !== null) { light = lum > 0.55; break; }
      } catch (_) { break; }
      node = node.parentElement;
    }
    if (light === null || light === state.popupLight) return;
    state.popupLight = light;
    const wantLight = light ? "mv-force-light" : "mv-force-dark";
    const wantDark = light ? "mv-force-dark" : "mv-force-light";
    if (!state.wrapper.classList.contains(wantLight)) state.wrapper.classList.add(wantLight);
    if (state.wrapper.classList.contains(wantDark)) state.wrapper.classList.remove(wantDark);
    state.controlsRow.classList.toggle("mv-force-dark", !light);
  }

  function renderComposeUI(state) {
    if (!state.wrapper.isConnected) return;
    const off = globalIsOff();
    const conflict = activeTrackerReason(state);
    const opensEnabled = Boolean(state.checkbox.checked && !off);
    const linksShown = Boolean(opensEnabled && effectiveLinkPref(state));
    const nextChecked = Boolean(state.checkbox.checked && !off);
    if (state.checkbox.checked !== nextChecked) state.checkbox.checked = nextChecked;
    const controlsDisabled = off || Boolean(conflict);
    if (state.checkbox.disabled !== controlsDisabled) state.checkbox.disabled = controlsDisabled;
    if (state.linksCheckbox.disabled !== controlsDisabled) state.linksCheckbox.disabled = controlsDisabled;
    if (state.opensPill.dataset.enabled !== String(opensEnabled)) state.opensPill.dataset.enabled = String(opensEnabled);
    if (state.opensPill.dataset.disabled !== String(controlsDisabled)) state.opensPill.dataset.disabled = String(controlsDisabled);
    const opensTitle = off
      ? "Read receipts are off. Turn tracking on to enable them."
      : opensEnabled ? "Read receipts on. Click to turn off for this message." : "Read receipts off. Click to turn on for this message.";
    if (state.opensPill.title !== opensTitle) state.opensPill.title = opensTitle;
    if (state.linksCheckbox.checked !== linksShown) state.linksCheckbox.checked = linksShown;
    if (state.linksPill.dataset.enabled !== String(linksShown)) state.linksPill.dataset.enabled = String(linksShown);
    if (state.linksPill.dataset.disabled !== String(controlsDisabled)) state.linksPill.dataset.disabled = String(controlsDisabled);
    const linksTitle = linksShown
      ? "Link tracking on. Click to turn off."
      : "Link tracking off. Click to turn on.";
    if (state.linksPill.title !== linksTitle) state.linksPill.title = linksTitle;
    updatePopupTheme(state);

    let mode = "manual";
    let title = "Ready to track";
    let desc = state.statusMessage || "Click Read Receipts to enable email tracking for this message.";
    let iconName = "mailbox";
    let actionText = "Read Receipts";
    let actionVisible = true;
    let actionDisabled = false;
    if (state.preparing) {
      mode = "preparing";
      title = "Enabling tracking...";
      desc = state.statusMessage || (currentDetails(state).recipients.join(", ") || "Preparing your tracker...");
      iconName = "loader";
      actionText = "Enabling...";
      actionVisible = true;
      actionDisabled = true;
    } else if (state.statusIsError && state.statusMessage) {
      mode = "error";
      title = state.statusTitle || "Error";
      desc = state.statusMessage;
      iconName = "alert";
      actionText = "Try Again";
      actionVisible = true;
    } else if (conflict) {
      mode = "error";
      title = "Another tracker is on";
      desc = conflict;
      iconName = "alert";
      actionVisible = false;
    } else if (state.sendIntercepted && state.record && opensEnabled) {
      mode = "enabled";
      title = "Ready to send";
      desc = "Click Send again to send with tracking.";
      iconName = "check";
      actionVisible = false;
    } else if (state.record && opensEnabled) {
      mode = "enabled";
      title = "Tracking Enabled";
      desc = state.statusMessage || (state.preparedDetails?.recipients || []).join(", ") || currentDetails(state).recipients.join(", ");
      iconName = "check";
      actionVisible = false;
    } else if (off) {
      mode = "off";
      title = "Tracking is off";
      desc = "Tracking is paused for new messages. Turn it on to track this one.";
      iconName = "mailbox";
      actionText = "Read Receipts";
      actionVisible = true;
    } else if (!opensEnabled) {
      mode = "manual";
      title = "Ready to track";
      desc = state.statusMessage || "Click to enable email tracking";
      iconName = "mailbox";
      actionText = "Read Receipts";
      actionVisible = true;
    } else {
      mode = "manual";
      title = "Ready to track";
      desc = state.statusMessage || "Add a recipient to prepare tracking.";
      iconName = "mailbox";
      actionVisible = false;
    }
    if (state.bar.dataset.state !== mode) state.bar.dataset.state = mode;
    const renderKey = mode + "|" + iconName;
    if (state.barRenderKey !== renderKey) {
      state.barRenderKey = renderKey;
      const spin = document.createElement("span");
      if (mode === "preparing") spin.className = "mv-spin";
      spin.appendChild(svgIcon(iconName, 22));
      state.stateIcon.replaceChildren(spin);
    }
    let line = title;
    let detail = desc;
    if (mode !== "preparing") {
      line = desc || title;
      detail = desc ? title : "";
      if (mode === "error" && title === "Error") detail = "";
    }
    if (state.stateTitle.textContent !== line) state.stateTitle.textContent = line;
    if (state.stateTitle.title !== line) state.stateTitle.title = line;
    if (state.stateDesc.textContent !== detail) state.stateDesc.textContent = detail;
    const showBar = mode === "error" || Boolean(state.sendIntercepted);
    const barDisplay = showBar ? "" : "none";
    if (state.bar.style.display !== barDisplay) state.bar.style.display = barDisplay;
    if (state.stateAction.hidden !== !actionVisible) state.stateAction.hidden = !actionVisible;
    if (state.stateAction.disabled !== actionDisabled) state.stateAction.disabled = actionDisabled;
    if (!state.stateActionLabel || state.stateActionLabel.textContent !== actionText) {
      state.stateAction.replaceChildren(svgIcon("check", 16), document.createTextNode(actionText));
      state.stateActionLabel = state.stateAction.childNodes[1] || state.stateActionLabel;
    }
    fitComposeFooter(state);
  }

  function setStatus(state, message, isError, title) {
    state.statusMessage = message || "";
    state.statusIsError = Boolean(isError);
    state.statusTitle = title || null;
    renderComposeUI(state);
  }

  function clearStatus(state) {
    state.statusMessage = "";
    state.statusIsError = false;
    state.statusTitle = null;
  }

  function maybeAutoTrack(state) {
    if (!sharedSettingsLoaded || !sharedSettings.globalTrackingEnabled) return;
    if (sharedSettings.autoTrackEnabled === false) return;
    if (state.checkbox.checked || state.userToggled || state.checkbox.disabled) return;
    if (activeTrackerReason(state)) return;
    state.checkbox.checked = true;
    renderComposeUI(state);
    if (currentDetails(state).recipients.length) {
      prepareRecord(state).catch(() => {});
    } else {
      clearStatus(state);
      renderComposeUI(state);
    }
  }

  function applySharedSettingsToControls() {
    for (const state of liveStates) {
      if (globalIsOff()) {
        if (state.checkbox.checked) {
          const inFlight = pendingSends.some(send => send.state === state && !send.done && !send.undone);
          if (!inFlight) {
            state.checkbox.checked = false;
            clearOwnPixel(state);
            state.record = null;
            state.preparedDetails = null;
            state.preparedRecipients = null;
            state.recordedLinks = [];
            state.prepareFailed = false;
            state.sendIntercepted = false;
            clearStatus(state);
          }
        }
      } else if (sharedSettingsLoaded && sharedSettings.globalTrackingEnabled) {
        renderComposeUI(state);
        maybeAutoTrack(state);
        continue;
      }
      renderComposeUI(state);
    }
  }

  async function loadSharedSettings() {
    if (settingsLoadPromise) return settingsLoadPromise;
    settingsLoadPromise = (async () => {
      try {
        const response = await messageRuntime(GET_SETTINGS_MESSAGE);
        if (response?.ok) applySettingsValues(response.data);
      } catch (_) {
      } finally {
        settingsLoadPromise = null;
      }
      applySharedSettingsToControls();
      return sharedSettings;
    })();
    return settingsLoadPromise;
  }

  async function persistLinkPref(state, enabled) {
    try {
      const response = await messageRuntime(UPDATE_SETTINGS_MESSAGE, {
        settings: { linkTrackingEnabled: enabled }
      });
      if (!response?.ok) throw new Error(response?.error || "Could not save the link tracking setting.");
      applySettingsValues(response.data);
    } catch (error) {
      state.linkOverride = sharedSettings.linkTrackingEnabled;
      setStatus(state, error?.message || "Could not save the link tracking setting.", true);
      return false;
    }
    return true;
  }

  async function setGlobalTracking(state, next) {
    state.stateAction.disabled = true;
    try {
      const response = await messageRuntime(UPDATE_SETTINGS_MESSAGE, {
        settings: { globalTrackingEnabled: next }
      });
      if (!response?.ok) throw new Error(response?.error || "Could not update tracking.");
      applySettingsValues(response.data);
      dispatchSettingsChanged();
      applySharedSettingsToControls();
      return true;
    } catch (error) {
      setStatus(state, error?.message || "Could not update tracking.", true);
      return false;
    } finally {
      renderComposeUI(state);
    }
  }

  function dispatchSettingsChanged() {
    try {
      window.dispatchEvent(new CustomEvent("mail-view-settings-changed", {
        detail: { settings: Object.assign({}, sharedSettings) }
      }));
    } catch (_) {}
  }

  function resetPreparedRecord(state) {
    restoreLinkRewrites(state);
    state.record = null;
    state.preparedDetails = null;
    state.preparedRecipients = null;
    state.recordedLinks = [];
  }

  async function openPanelSection(state) {
    try {
      const response = await messageRuntime(OPEN_PANEL_MESSAGE);
      if (!response?.ok) throw new Error(response?.error || "Could not open the panel.");
      return true;
    } catch (error) {
      setStatus(state, (error?.message || "Could not open the side panel.") + " Use the Mail Receipts toolbar icon to open it.", true);
      return false;
    }
  }

  function sameStringSet(a, b) {
    const left = Array.from(a || []).slice().sort();
    const right = Array.from(b || []).slice().sort();
    if (left.length !== right.length) return false;
    return left.every((value, index) => value === right[index]);
  }

  function checkPreparedStaleness(state) {
    if (!state.record || state.preparePromise || state.preparing) return false;
    const details = currentDetails(state);
    const preparedRecipients = state.preparedRecipients || state.preparedDetails?.recipients || [];
    const recipientsChanged = !sameStringSet(details.recipients, preparedRecipients);
    const currentLinks = effectiveLinkTracking(state) ? collectCurrentOriginalLinks(state) : [];
    const linksChanged = !sameStringSet(currentLinks, state.recordedLinks || []);
    if (!recipientsChanged && !linksChanged) return false;
    resetPreparedRecord(state);
    state.sendIntercepted = false;
    clearStatus(state);
    setStatus(state, "Message changed. Updating tracking...");
    schedulePrepare(state);
    return true;
  }

  function schedulePrepare(state, force) {
    clearTimeout(state.prepareTimer);
    state.prepareTimer = setTimeout(() => {
      if (!state.checkbox.checked) return;
      if (state.prepareFailed && !force) return;
      if (state.record && checkPreparedStaleness(state)) return;
      prepareRecord(state, force).catch(() => {});
    }, PREPARE_DEBOUNCE_MS);
  }

  async function prepareRecord(state, force) {
    if (!state.checkbox.checked) return null;
    if (state.prepareFailed && !force && !state.sendIntercepted) return null;
    if (globalIsOff()) {
      setStatus(state, "Tracking is off.");
      return null;
    }
    if (state.record) return state.record;
    if (state.preparePromise) return state.preparePromise;
    const details = currentDetails(state);
    if (!details.recipients.length) {
      // Fresh or emptied drafts wait quietly. This is not an error state.
      state.prepareFailed = false;
      clearStatus(state);
      renderComposeUI(state);
      return null;
    }
    const links = effectiveLinkTracking(state) ? collectLinks(state) : [];
    // Stable idempotency key for this exact content in this draft. A retry
    // after a timed-out create reuses it and gets the same record back;
    // any content change (subject, recipients, links) mints a fresh key.
    const requestFingerprint = JSON.stringify([details.subject, details.recipients.slice().sort(), links]);
    if (!state.createRequestId || state.createRequestFingerprint !== requestFingerprint) {
      state.createRequestId = (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
        ? crypto.randomUUID()
        : "mv-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10) + "-" + Math.random().toString(36).slice(2, 10);
      state.createRequestFingerprint = requestFingerprint;
    }
    state.preparing = true;
    clearStatus(state);
    setStatus(state, "Preparing your tracker...");
    state.preparePromise = withTimeout(
      messageRuntime(CREATE_MESSAGE, Object.assign({}, details, { links, clientRequestId: state.createRequestId })),
      PREPARE_TIMEOUT_MS,
      "The tracking service took too long to respond."
    )
      .then(response => {
        if (!response?.ok || !response.data?.id || !response.data?.pixelUrl) {
          throw new Error(response?.error || "The tracking service did not return a pixel.");
        }
        if (!state.checkbox.checked || !state.root.isConnected) return null;
        let pixelUrl;
        try { pixelUrl = new URL(response.data.pixelUrl); } catch {
          throw new Error("The service returned an invalid tracking pixel URL.");
        }
        if (pixelUrl.protocol !== "https:") throw new Error("The service returned a non-HTTPS tracking pixel.");
        const returnedLinks = Array.isArray(response.data.links) ? response.data.links : [];
        state.record = { id: response.data.id, pixelUrl: pixelUrl.toString() };
        state.preparedDetails = details;
        state.preparedRecipients = details.recipients.slice();
        state.recordedLinks = returnedLinks.length
          ? returnedLinks.filter(link => link && typeof link.url === "string").map(link => link.url)
          : links.slice();
        applyLinkRewrites(state, returnedLinks);
        state.prepareFailed = false;
        clearStatus(state);
        return state.record;
      })
      .catch(error => {
        state.prepareFailed = true;
        setStatus(state, error?.message || "Could not prepare tracking.", true);
        throw error;
      })
      .finally(() => {
        state.preparing = false;
        state.preparePromise = null;
        renderComposeUI(state);
      });
    return state.preparePromise;
  }

  function clearOwnPixel(state) {
    state.editor.querySelectorAll("." + PIXEL_CLASS).forEach(pixel => pixel.remove());
    restoreLinkRewrites(state);
    noteOwnEditorMutation(state);
    dispatchEditorInput(state, true);
  }

  function insertOwnPixel(state) {
    const existing = Array.from(state.editor.querySelectorAll("." + PIXEL_CLASS))
      .find(pixel => pixel.dataset.mailViewTrackerId === state.record.id);
    if (existing) return true;
    if (state.editor.querySelector("." + PIXEL_CLASS)) return false;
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
    const protectedNode = firstProtectedChild(state.editor);
    if (protectedNode && protectedNode.parentNode === state.editor) state.editor.insertBefore(pixel, protectedNode);
    else state.editor.appendChild(pixel);
    noteOwnEditorMutation(state);
    dispatchEditorInput(state, true);
    return true;
  }

  function onTrackingToggle(state) {
    state.userToggled = true;
    state.lastActiveAt = Date.now();
    if (state.checkbox.checked) {
      const conflict = activeTrackerReason(state);
      if (conflict) {
        state.checkbox.checked = false;
        setStatus(state, conflict, true);
        return;
      }
      state.prepareFailed = false;
      clearStatus(state);
      renderComposeUI(state);
      prepareRecord(state, true).catch(() => {});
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
      state.preparedRecipients = null;
      state.recordedLinks = [];
      state.prepareFailed = false;
      state.sendIntercepted = false;
      clearStatus(state);
      renderComposeUI(state);
    }
  }

  function onLinksToggle(state) {
    if (state.linkProgrammatic) return;
    state.lastActiveAt = Date.now();
    const enabled = state.linksCheckbox.checked;
    if (globalIsOff()) {
      renderComposeUI(state);
      return;
    }
    state.linkOverride = enabled;
    // A per-message opt-out must not turn link tracking off for later drafts.
    if (enabled && !sharedSettings.linkTrackingEnabled) void persistLinkPref(state, true);
    if (enabled && !state.checkbox.checked) {
      const conflict = activeTrackerReason(state);
      if (conflict) {
        setStatus(state, conflict, true);
        renderComposeUI(state);
        return;
      }
      state.checkbox.checked = true;
      state.userToggled = true;
      clearStatus(state);
      renderComposeUI(state);
      prepareRecord(state).catch(() => {});
      return;
    }
    renderComposeUI(state);
    if (state.record) checkPreparedStaleness(state);
    else if (state.checkbox.checked) schedulePrepare(state);
  }

  function onStateAction(state) {
    state.lastActiveAt = Date.now();
    if (globalIsOff()) {
      void (async () => {
        const ok = await setGlobalTracking(state, true);
        if (ok) {
          state.checkbox.checked = true;
          state.userToggled = false;
          renderComposeUI(state);
          prepareRecord(state).catch(() => {});
        }
      })();
      return;
    }
    if (state.checkbox.checked && !state.record) {
      state.prepareFailed = false;
      clearStatus(state);
      prepareRecord(state, true).catch(() => {});
      return;
    }
    state.checkbox.checked = true;
    onTrackingToggle(state);
  }

  function waitFor(fn, timeoutMs) {
    return new Promise(resolve => {
      const start = Date.now();
      const tick = () => {
        let value = null;
        try { value = fn(); } catch (_) { value = null; }
        if (value) { resolve(value); return; }
        if (Date.now() - start > timeoutMs) { resolve(null); return; }
        setTimeout(tick, 50);
      };
      tick();
    });
  }

  function simulateClick(element) {
    element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
    element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
  }

  function fillInput(input, value) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function findByText(root, selector, pattern) {
    for (const element of root.querySelectorAll(selector)) {
      if (!visible(element)) continue;
      if (pattern.test(cleanText(element.innerText || element.textContent, 120))) return element;
    }
    return null;
  }

  function findScheduleTrigger(state) {
    const root = state.root;
    const labeled = root.querySelector('[aria-label*="More send options" i]') ||
      root.querySelector('[data-tooltip*="More send options" i]') ||
      root.querySelector('[aria-label*="More options" i]');
    if (labeled && visible(labeled)) return labeled;
    const buttons = Array.from(root.querySelectorAll('button, [role="button"]')).filter(visible);
    const sendIndex = buttons.indexOf(state.sendButton);
    if (sendIndex >= 0) {
      for (let i = sendIndex + 1; i < buttons.length; i += 1) {
        const label = labelOf(buttons[i]);
        if (/more|schedule|option/.test(label) || !cleanText(buttons[i].innerText || buttons[i].textContent, 40)) {
          return buttons[i];
        }
      }
    }
    return buttons.find(button => /schedule/i.test(labelOf(button))) || null;
  }

  function findDatePicker() {
    const marked = document.querySelector('[jscontroller="fgJzdd"]');
    if (marked && visible(marked)) return marked.closest('[role="dialog"]') || marked;
    for (const dialog of document.querySelectorAll('[role="dialog"]')) {
      if (!visible(dialog)) continue;
      const hasInput = Array.from(dialog.querySelectorAll("input")).some(input => visible(input));
      const hasGrid = Boolean(dialog.querySelector('[role="grid"], [role="gridcell"], td'));
      if (hasInput && hasGrid && /schedule/i.test(cleanText(dialog.innerText || dialog.textContent, 400))) {
        return dialog;
      }
    }
    return null;
  }

  function findQuickMenu() {
    const marked = document.querySelector('.ZkmAeb[role="menu"]');
    if (marked && visible(marked)) return marked;
    for (const menu of document.querySelectorAll('[role="menu"]')) {
      if (!visible(menu)) continue;
      const text = cleanText(menu.innerText || menu.textContent, 400).toLowerCase();
      if (/tomorrow|later today|pick date|this afternoon|next week/.test(text)) return menu;
    }
    return null;
  }

  function findTimeInput(scope) {
    const inputs = Array.from(scope.querySelectorAll("input")).filter(input => visible(input) && input.type !== "hidden" && input.type !== "search");
    if (!inputs.length) return null;
    if (inputs.length === 1) return inputs[0];
    const labeled = inputs.filter(input => /time/i.test([input.getAttribute("aria-label"), input.getAttribute("placeholder"), input.title, input.name].filter(Boolean).join(" ")));
    if (labeled.length === 1) return labeled[0];
    if (labeled.length > 1) return null;
    const byValue = inputs.filter(input => /\d{1,2}[:.]\d{2}/.test(String(input.value || "")));
    if (byValue.length === 1) return byValue[0];
    if (byValue.length > 1) return null;
    const byType = inputs.filter(input => input.type === "time");
    if (byType.length === 1) return byType[0];
    return null;
  }

  function findMonthButton(scope, forward) {
    const buttons = Array.from(scope.querySelectorAll('button, [role="button"]')).filter(visible);
    const pattern = forward ? /next month/i : /(previous|prev) month/i;
    const labeled = buttons.filter(button => pattern.test([button.getAttribute("aria-label"), button.getAttribute("data-tooltip"), button.title].filter(Boolean).join(" ")));
    if (labeled.length === 1) return labeled[0];
    if (labeled.length > 1) return null;
    const chevrons = buttons.filter(button => ["\u203a", "\u00bb", ">", "\u2039", "\u00ab", "<"].includes(cleanText(button.innerText || button.textContent, 10)));
    if (chevrons.length === 2) return forward ? chevrons[1] : chevrons[0];
    return null;
  }

  function findDayCell(scope, day) {
    const candidates = Array.from(scope.querySelectorAll('[role="gridcell"], td, [role="button"], button, div, span'))
      .filter(element => visible(element) && cleanText(element.innerText || element.textContent, 20) === String(day));
    if (!candidates.length) return null;
    const score = element => {
      let value = 0;
      if (element.getAttribute("role") === "gridcell") value += 40;
      if (element.tagName === "TD") value += 30;
      if (element.tagName === "BUTTON") value += 20;
      if (String(element.style.cursor || "") === "pointer") value += 5;
      if (element.children.length === 0) value += 5;
      return value;
    };
    candidates.sort((a, b) => score(b) - score(a));
    return candidates[0];
  }

  async function selectCalendarDate(scope, year, month, day) {
    const marked = scope.querySelector("[data-scheduled-send-default-date]") || scope;
    const defaultMs = parseInt(marked.dataset?.scheduledSendDefaultDate || "0", 10) || Date.now();
    const shownDate = new Date(defaultMs);
    const diff = (year - shownDate.getFullYear()) * 12 + (month - (shownDate.getMonth() + 1));
    for (let i = 0; i < Math.abs(diff); i += 1) {
      const button = findMonthButton(scope, diff > 0);
      if (!button) return false;
      simulateClick(button);
      await new Promise(resolve => setTimeout(resolve, 160));
    }
    const cell = await waitFor(() => findDayCell(scope, day), 3000);
    if (!cell) return false;
    simulateClick(cell);
    return true;
  }

  function scheduleScopeOf(element) {
    if (!element) return null;
    const menu = element.closest('[role="menu"]');
    if (menu) return menu;
    return element.closest('[role="dialog"]') || element;
  }

  function tagScheduleScope(state, element) {
    const scope = scheduleScopeOf(element);
    if (!scope || !state) return null;
    scope.dataset.mailViewDraftKey = state.draftKey;
    scope.setAttribute("data-mail-view-draft-key", state.draftKey);
    // Also tag the element itself when it differs, so confirm clicks resolve even
    // if Gmail re-parents the button outside the dialog node we found.
    if (element !== scope && element.dataset) element.dataset.mailViewDraftKey = state.draftKey;
    return scope;
  }

  function awaitingStates() {
    const now = Date.now();
    return Array.from(liveStates).filter(state =>
      state.root.isConnected && state.awaitingScheduleAt && now - state.awaitingScheduleAt < 30000);
  }

  function pruneAwaitingSchedules() {
    const now = Date.now();
    for (const state of liveStates) {
      if (state.awaitingScheduleAt && now - state.awaitingScheduleAt >= 30000) state.awaitingScheduleAt = null;
    }
  }

  function resolveScheduleState(element) {
    if (!element) return null;
    const tagged = element.closest ? element.closest("[data-mail-view-draft-key]") : null;
    if (tagged) {
      const key = tagged.getAttribute("data-mail-view-draft-key") || tagged.dataset.mailViewDraftKey;
      const state = liveByDraftKey.get(key);
      if (state && state.root.isConnected) return state;
      return null;
    }
    for (const state of liveStates) {
      if (state.root.isConnected && state.root.contains(element)) return state;
    }
    const awaiting = awaitingStates();
    if (awaiting.length === 1) {
      const scope = scheduleScopeOf(element);
      if (scope && visible(scope)) {
        tagScheduleScope(awaiting[0], element);
        return awaiting[0];
      }
    }
    return null;
  }

  function showScheduleNotice(element, state, message) {
    const scope = scheduleScopeOf(element) || element;
    if (scope && scope.isConnected && typeof scope.appendChild === "function") {
      let notice = scope.querySelector(".mail-view-schedule-notice");
      if (!notice) {
        notice = document.createElement("div");
        notice.className = "mail-view-schedule-notice";
        notice.setAttribute("role", "alert");
        notice.style.cssText = "margin:8px 12px;padding:12px 16px;background:var(--mv-error-container,#93000a);border:none;border-radius:28px;color:var(--mv-on-error-container,#ffdad6);font-size:12px;line-height:1.4";
        scope.appendChild(notice);
      }
      notice.textContent = message;
    }
    if (state) setStatus(state, message, true);
  }

  function verifyPickerDisplays(scope, year, month, day, hour, minute) {
    if (!scope) return false;
    const text = cleanText(scope.innerText || scope.textContent, 800);
    const monthNames = ["January","February","March","April","May","June","July","August","September","October","November","December"];
    const hm = text.match(new RegExp("(" + monthNames.join("|") + ")\\s+(\\d{4})", "i"));
    if (hm) {
      const shownMonth = monthNames.findIndex(n => n.toLowerCase() === hm[1].toLowerCase()) + 1;
      if (shownMonth !== month || Number(hm[2]) !== year) return false;
    }
    const selected = scope.querySelector('[aria-selected="true"], [data-selected="true"]');
    if (!selected) return false;
    if (cleanText(selected.innerText || selected.textContent, 20) !== String(day)) return false;
    const timeInput = findTimeInput(scope);
    if (!timeInput) return false;
    const parsed = parseTimeText(timeInput.value);
    if (!parsed) return false;
    return parsed.hour === hour && parsed.minute === minute;
  }

  async function triggerGmailScheduleSend(state, suggestion) {
    const trigger = findScheduleTrigger(state);
    if (!trigger) return false;
    const parts = String(suggestion.date || "").split("-").map(Number);
    if (parts.length !== 3 || parts.some(value => !Number.isFinite(value))) return false;
    const hour = Math.max(0, Math.min(23, Math.trunc(Number(suggestion.hour) || 0)));
    const minute = Math.max(0, Math.min(59, Math.trunc(Number(suggestion.minute) || 0)));
    state.awaitingScheduleAt = Date.now();
    simulateClick(trigger);
    const item = await waitFor(() => {
      const found = findByText(document, '[role="menuitem"], [role="option"], [role="button"], button', /^\s*schedule send\s*$/i);
      return found && resolveScheduleState(found) === state ? found : (found && awaitingStates().length === 1 && awaitingStates()[0] === state ? (tagScheduleScope(state, found), found) : null);
    }, 3000);
    if (!item) return false;
    tagScheduleScope(state, item);
    simulateClick(item);
    const next = await waitFor(() => {
      const menu = findQuickMenu();
      if (menu) {
        const resolved = resolveScheduleState(menu);
        if (resolved === state) return menu;
        if (!resolved && awaitingStates().length === 1 && awaitingStates()[0] === state) { tagScheduleScope(state, menu); return menu; }
        return null;
      }
      const picker = findDatePicker();
      if (picker) {
        const resolved = resolveScheduleState(picker);
        if (resolved === state) return picker;
        if (!resolved && awaitingStates().length === 1 && awaitingStates()[0] === state) { tagScheduleScope(state, picker); return picker; }
      }
      return null;
    }, 3000);
    if (!next) return false;
    let picker = null;
    if (next.getAttribute && next.getAttribute("role") === "menu") {
      tagScheduleScope(state, next);
      const pickItem = findByText(next, '[role="menuitem"], [role="option"], [role="button"], button', /pick date/i);
      if (!pickItem) {
        showScheduleNotice(next, state, "Mail Receipts could not find Gmail's recognized Pick date & time option. Schedule was not changed.");
        return false;
      }
      simulateClick(pickItem);
      picker = await waitFor(() => {
        const foundPicker = findDatePicker();
        if (!foundPicker) return null;
        const resolved = resolveScheduleState(foundPicker);
        if (resolved === state) return foundPicker;
        if (!resolved && awaitingStates().length === 1 && awaitingStates()[0] === state) { tagScheduleScope(state, foundPicker); return foundPicker; }
        return null;
      }, 3000);
      if (!picker) return false;
    } else {
      picker = next;
    }
    tagScheduleScope(state, picker);
    const okDate = await selectCalendarDate(picker, parts[0], parts[1], parts[2]);
    if (!okDate) return false;
    await new Promise(resolve => setTimeout(resolve, 220));
    const timeInput = findTimeInput(picker);
    if (!timeInput) return false;
    const suffix = hour < 12 ? "AM" : "PM";
    const displayHour = hour % 12 === 0 ? 12 : hour % 12;
    fillInput(timeInput, displayHour + ":" + String(minute).padStart(2, "0") + " " + suffix);
    await new Promise(resolve => setTimeout(resolve, 120));
    if (!verifyPickerDisplays(picker, parts[0], parts[1], parts[2], hour, minute)) {
      showScheduleNotice(picker, state, "Mail Receipts could not verify the date and time shown in Gmail's picker. Nothing was scheduled.");
      return false;
    }
    const when = new Date(parts[0], parts[1] - 1, parts[2], hour, minute, 0, 0);
    state.pendingScheduleExpectation = when.toISOString();
    state.pendingScheduledAt = when.toISOString();
    return true;
  }

  function closeBestTimePopup(state) {
    if (state.bestPopup) state.bestPopup.remove();
    if (state.bestBackdrop) state.bestBackdrop.remove();
    state.bestPopup = null;
    state.bestBackdrop = null;
    if (state.bestOutsideHandler) {
      document.removeEventListener("click", state.bestOutsideHandler, true);
      state.bestOutsideHandler = null;
    }
    if (state.bestKeyHandler) {
      document.removeEventListener("keydown", state.bestKeyHandler);
      state.bestKeyHandler = null;
    }
  }

  function bestTimePopupStatus(state, message, isError) {
    if (!state.bestStatusEl) return;
    state.bestStatusEl.textContent = message || "";
    state.bestStatusEl.classList.toggle("mail-view-best-status-error", Boolean(isError));
  }

  async function scheduleSuggestion(state, suggestion, statusEl) {
    if (statusEl) {
      statusEl.textContent = "Opening Gmail Schedule send...";
      statusEl.classList.remove("mail-view-best-status-error");
    }
    setStatus(state, "Opening Gmail Schedule send...");
    const ok = await triggerGmailScheduleSend(state, suggestion).catch(() => false);
    const label = suggestion.label || suggestion.date;
    if (!ok) {
      const message = "Could not open Gmail's Schedule send picker automatically. Open it with the arrow next to Send and pick " + label + " yourself.";
      if (statusEl) {
        statusEl.textContent = message;
        statusEl.classList.add("mail-view-best-status-error");
      }
      setStatus(state, message, true);
      return;
    }
    const parts = String(suggestion.date || "").split("-").map(Number);
    if (parts.length === 3 && parts.every(Number.isFinite)) {
      const when = new Date(parts[0], parts[1] - 1, parts[2], Math.trunc(Number(suggestion.hour) || 0), Math.trunc(Number(suggestion.minute) || 0), 0, 0);
      if (Number.isFinite(when.getTime())) state.pendingScheduledAt = when.toISOString();
    }
    closeBestTimePopup(state);
    setStatus(state, "Gmail Schedule send is filled for " + label + ". Confirm in the picker to schedule.");
  }

  function calDateStr(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function calMonday(dateStr) {
    const d = dateStr ? new Date(dateStr + "T12:00:00") : new Date();
    if (!Number.isFinite(d.getTime())) return new Date();
    const shift = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - shift);
    d.setHours(12, 0, 0, 0);
    return d;
  }
  function calHourLabel(hour) {
    const suffix = hour < 12 ? "AM" : "PM";
    const h = hour % 12 === 0 ? 12 : hour % 12;
    return h + ":00 " + suffix;
  }
  function calDayLabel(dateStr) {
    const d = new Date(dateStr + "T12:00:00");
    if (!Number.isFinite(d.getTime())) return dateStr;
    return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  }

  function openBestTimePopup(state, anchor) {
    if (state.bestPopup) { closeBestTimePopup(state); return; }
    addStyle();
    const backdrop = el("div", "mail-view-best-backdrop");
    backdrop.style.background = "rgba(0,0,0,0.4)";
    const popup = el("div", "mail-view-calendar mail-view-best-pop");
    popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-label", "Schedule Send");
    popup.dataset.mailViewBestTime = "1";
    popup.dataset.mailViewCalendar = "1";

    const head = el("div", "mail-view-cal-head");
    const title = el("span", "mail-view-cal-title", "Schedule Send");
    const todayBtn = el("button", "mail-view-cal-navbtn", "Today"); todayBtn.type = "button";
    const prevWeek = el("button", "mail-view-cal-navbtn", "\u2039"); prevWeek.type = "button"; prevWeek.setAttribute("aria-label", "Previous week");
    const monthLabel = el("span", "mail-view-cal-month", "");
    const nextWeek = el("button", "mail-view-cal-navbtn", "\u203a"); nextWeek.type = "button"; nextWeek.setAttribute("aria-label", "Next week");
    const prevMonth = el("button", "mail-view-cal-navbtn", "\u00ab"); prevMonth.type = "button"; prevMonth.setAttribute("aria-label", "Previous month");
    const nextMonth = el("button", "mail-view-cal-navbtn", "\u00bb"); nextMonth.type = "button"; nextMonth.setAttribute("aria-label", "Next month");
    const spacer = el("span"); spacer.style.flex = "1";
    const trend = el("span", "mail-view-cal-trend"); trend.hidden = true;
    trend.innerHTML = '<span class="mail-view-cal-dot"></span> Trending';
    const sentChip = el("span", "mail-view-cal-chip mail-view-cal-chip-sent", "");
    const schedChip = el("span", "mail-view-cal-chip mail-view-cal-chip-sched", "");
    sentChip.hidden = true; schedChip.hidden = true;
    const helpBtn = el("button", "mail-view-cal-help", "?"); helpBtn.type = "button"; helpBtn.setAttribute("aria-label", "Calendar help");
    const closeBtn = el("button", "mail-view-best-close");
    closeBtn.type = "button"; closeBtn.setAttribute("aria-label", "Close Schedule Send");
    closeBtn.appendChild(svgIcon("x", 16));
    closeBtn.addEventListener("click", () => closeBestTimePopup(state));
    head.append(title, todayBtn, prevWeek, monthLabel, nextWeek, prevMonth, nextMonth, spacer, trend, sentChip, schedChip, helpBtn, closeBtn);

    const legend = el("div", "mail-view-cal-legend");
    legend.hidden = true;
    legend.textContent = "Outlined slots are suggested or historically busy. The light chip counts sent mail that week, the dark chip counts scheduled mail. Click a future slot, then Schedule. Historical highlighting comes only from recorded opens.";
    helpBtn.addEventListener("click", () => { legend.hidden = !legend.hidden; });

    const sub = el("div", "mail-view-cal-sub", "Loading your sending pattern...");
    const body = el("div", "mail-view-cal-body");
    const grid = el("div", "mail-view-cal-grid");
    body.appendChild(grid);

    const statusEl = el("div", "mail-view-best-status");
    statusEl.setAttribute("role", "status"); statusEl.setAttribute("aria-live", "polite");

    const foot = el("div", "mail-view-cal-foot");
    const chosenEl = el("span", "mail-view-cal-chosen", "Select a future time slot");
    const dashBtn = el("button", "mail-view-cal-navbtn", "Open Dashboard"); dashBtn.type = "button";
    dashBtn.addEventListener("click", event => { event.preventDefault(); void openPanelSection(state); });
    const scheduleBtn = el("button", "mail-view-cal-schedule-btn", "Schedule");
    scheduleBtn.type = "button"; scheduleBtn.disabled = true;
    foot.append(chosenEl, dashBtn, scheduleBtn);

    popup.append(head, legend, sub, body, statusEl, foot);
    document.body.append(backdrop, popup);
    state.bestPopup = popup; state.bestBackdrop = backdrop; state.bestStatusEl = statusEl;
    state.bestOutsideHandler = event => {
      if (!popup.contains(event.target) && !(anchor && anchor.contains(event.target))) closeBestTimePopup(state);
    };
    state.bestKeyHandler = event => { if (event.key === "Escape") closeBestTimePopup(state); };
    setTimeout(() => {
      if (state.bestPopup === popup) {
        document.addEventListener("click", state.bestOutsideHandler, true);
        document.addEventListener("keydown", state.bestKeyHandler);
        backdrop.addEventListener("click", () => closeBestTimePopup(state));
      }
    }, 0);

    let weekStart = calMonday("");
    let selected = null; // {date,hour}
    let calData = null;

    function suggestionFor(dateStr, hour) {
      if (!calData) return null;
      const all = [].concat(calData.suggestions || []);
      return all.find(x => x.date === dateStr && Number(x.hour) === hour) || null;
    }
    function renderGrid(data) {
      calData = data;
      const days = Array.isArray(data.days) ? data.days : [];
      const first = days[0] ? new Date(days[0].date + "T12:00:00") : weekStart;
      const last = days[days.length - 1] ? new Date(days[days.length - 1].date + "T12:00:00") : weekStart;
      if (first.getMonth() === last.getMonth()) {
        monthLabel.textContent = first.toLocaleDateString([], { month: "long", year: "numeric" });
      } else {
        monthLabel.textContent = first.toLocaleDateString([], { month: "short" }) + " \u2013 " + last.toLocaleDateString([], { month: "short", year: "numeric" });
      }
      popup.dataset.weekStart = data.weekStart || calDateStr(weekStart);
      let sentTotal = 0, schedTotal = 0;
      for (const d of days) { sentTotal += Number(d.sentCount) || 0; schedTotal += Number(d.scheduledCount) || 0; }
      sentChip.textContent = "Sent " + sentTotal; sentChip.hidden = sentTotal === 0;
      schedChip.textContent = "Scheduled " + schedTotal; schedChip.hidden = schedTotal === 0;
      trend.hidden = !(data.source === "history");
      const historical = data.source === "history";
      sub.textContent = historical
        ? "Based on " + (data.sampleSize || 0) + " recorded opens. Outlined slots are the hours your recipients opened most."
        : "No historical pattern yet. Outlined slots are suggested weekday morning slots, not based on recorded opens.";
      state.bestCalendarSource = data.source || "fallback";

      const combos = Array.isArray(data.combos) ? data.combos : (Array.isArray(data.bestCombos) ? data.bestCombos : []);
      const comboSet = new Set(combos.map(c => Number(c.weekday) + "T" + Number(c.hour)));
      const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      grid.replaceChildren();
      const corner = el("div", "mail-view-cal-dh", "");
      grid.appendChild(corner);
      const todayStr = calDateStr(new Date());
      for (const day of days) {
        const d = new Date(day.date + "T12:00:00");
        const dh = el("div", "mail-view-cal-dh" + (day.date === todayStr ? " mail-view-cal-dh-today" : ""));
        dh.append(el("span", "", dayNames[d.getDay()]), el("span", "mail-view-cal-dh-num", String(d.getDate())));
        grid.appendChild(dh);
      }
      const now = new Date();
      for (let hour = 0; hour < 24; hour += 1) {
        const th = el("div", "mail-view-cal-th", calHourLabel(hour).replace(":00 ", " "));
        grid.appendChild(th);
        for (const day of days) {
          const cellDate = new Date(day.date + "T00:00:00");
          cellDate.setHours(hour, 0, 0, 0);
          const future = cellDate.getTime() > now.getTime() + 30 * 60_000;
          const sug = suggestionFor(day.date, hour);
          const isCombo = historical && comboSet.has(Number(day.weekday) + "T" + hour);
          const sentN = (day.sentByHour || [])[hour] || 0;
          const schedN = (day.scheduledByHour || [])[hour] || 0;
          const opensN = (day.opensByHour || [])[hour] || 0;
          if (!future) {
            const c = el("div", "mail-view-cal-cell");
            c.dataset.past = "true"; c.dataset.date = day.date; c.dataset.hour = String(hour);
            if (sentN || schedN || opensN) c.textContent = (sentN ? "Sent " + sentN + " " : "") + (schedN ? "Sched " + schedN + " " : "") + (opensN ? "Opens " + opensN : "");
            grid.appendChild(c);
          } else {
            const btn = el("button", "mail-view-cal-cell");
            btn.type = "button";
            btn.dataset.date = day.date; btn.dataset.hour = String(hour);
            if (sug || isCombo) { btn.dataset.suggested = "true"; }
            if (historical && isCombo) btn.style.background = "";
            if (selected && selected.date === day.date && selected.hour === hour) btn.dataset.selected = "true";
            const parts = [];
            if (schedN) parts.push("Sched " + schedN);
            if (sentN) parts.push("Sent " + sentN);
            if (sug) parts.push(sug.source === "history" ? "Suggested" : "Suggested slot");
            else if (isCombo) parts.push("Busy");
            btn.textContent = parts.join(" \u00b7 ");
            btn.setAttribute("aria-label", calDayLabel(day.date) + " " + calHourLabel(hour) + (sug ? ", suggested" : ""));
            btn.addEventListener("click", () => {
              selected = { date: day.date, hour };
              chosenEl.textContent = calDayLabel(day.date) + " at " + calHourLabel(hour);
              scheduleBtn.disabled = false;
              grid.querySelectorAll("[data-selected='true']").forEach(n => n.removeAttribute("data-selected"));
              btn.dataset.selected = "true";
            });
            grid.appendChild(btn);
          }
        }
      }
      // scroll to suggested or current hour
      requestAnimationFrame(() => {
        const targetHour = (data.suggestions && data.suggestions[0] ? Number(data.suggestions[0].hour) : new Date().getHours());
        body.scrollTop = Math.max(0, (targetHour * 28) - 60);
      });
    }

    async function loadWeek(dateStr) {
      statusEl.textContent = "Loading calendar...";
      statusEl.classList.remove("mail-view-best-status-error");
      const response = await messageRuntime(BEST_TIME_CALENDAR_MESSAGE, {
        utcOffsetMinutes: -new Date().getTimezoneOffset(),
        date: dateStr || calDateStr(weekStart)
      });
      if (state.bestPopup !== popup) return;
      if (!response?.ok || !response.data || !Array.isArray(response.data.days)) {
        // Fall back to legacy best-time suggestions as a sparse calendar
        const legacy = await messageRuntime(BEST_TIME_MESSAGE, { utcOffsetMinutes: -new Date().getTimezoneOffset() });
        if (state.bestPopup !== popup) return;
        if (!legacy?.ok || !legacy.data?.suggestions?.length) throw new Error(response?.error || "The schedule calendar is unavailable right now.");
        const sug = legacy.data.suggestions;
        const days = [];
        for (let i = 0; i < 7; i += 1) {
          const d = new Date(weekStart); d.setDate(d.getDate() + i);
          days.push({ date: calDateStr(d), weekday: d.getDay(), sentCount: 0, scheduledCount: 0, openCount: 0, sentByHour: new Array(24).fill(0), scheduledByHour: new Array(24).fill(0), opensByHour: new Array(24).fill(0) });
        }
        renderGrid({ source: legacy.data.source, sampleSize: legacy.data.sampleSize, weekStart: calDateStr(weekStart), days, suggestions: sug, combos: [] });
        statusEl.textContent = "";
        return;
      }
      renderGrid(response.data);
      statusEl.textContent = "";
    }

    todayBtn.addEventListener("click", () => { weekStart = calMonday(""); selected = null; scheduleBtn.disabled = true; chosenEl.textContent = "Select a future time slot"; void loadWeek(calDateStr(weekStart)).catch(e => { statusEl.textContent = e?.message || "Could not load calendar."; statusEl.classList.add("mail-view-best-status-error"); }); });
    prevWeek.addEventListener("click", () => { weekStart.setDate(weekStart.getDate() - 7); void loadWeek(calDateStr(weekStart)).catch(e => { statusEl.textContent = e?.message || "Could not load calendar."; }); });
    nextWeek.addEventListener("click", () => { weekStart.setDate(weekStart.getDate() + 7); void loadWeek(calDateStr(weekStart)).catch(e => { statusEl.textContent = e?.message || "Could not load calendar."; }); });
    prevMonth.addEventListener("click", () => { const d = new Date(weekStart); d.setDate(1); d.setMonth(d.getMonth() - 1); weekStart = calMonday(calDateStr(d)); void loadWeek(calDateStr(weekStart)).catch(e => { statusEl.textContent = e?.message || "Could not load calendar."; }); });
    nextMonth.addEventListener("click", () => { const d = new Date(weekStart); d.setDate(1); d.setMonth(d.getMonth() + 1); weekStart = calMonday(calDateStr(d)); void loadWeek(calDateStr(weekStart)).catch(e => { statusEl.textContent = e?.message || "Could not load calendar."; }); });

    scheduleBtn.addEventListener("click", () => {
      if (!selected) return;
      const sug = suggestionFor(selected.date, selected.hour) || {
        date: selected.date, hour: selected.hour, minute: 0, source: calData && calData.source === "history" ? "history" : "fallback",
        label: calDayLabel(selected.date) + " at " + calHourLabel(selected.hour)
      };
      if (!sug.label) sug.label = calDayLabel(selected.date) + " at " + calHourLabel(selected.hour);
      scheduleBtn.disabled = true;
      void scheduleSuggestion(state, sug, statusEl).finally(() => { if (state.bestPopup === popup) scheduleBtn.disabled = false; });
    });

    void loadWeek(calDateStr(weekStart)).catch(error => {
      if (state.bestPopup !== popup) return;
      sub.textContent = "The schedule calendar is unavailable right now. Check your service connection in the Mail Receipts panel.";
      statusEl.textContent = error?.message || "Could not load the schedule calendar.";
      statusEl.classList.add("mail-view-best-status-error");
    });
  }

  function makePill(state, kind) {
    const label = el("label", "mail-view-pill " + (kind === "opens" ? "mail-view-pill-opens" : "mail-view-pill-links"));
    label.dataset.enabled = "false";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("aria-label", kind === "opens" ? "Read receipts for this message" : "Link tracking for this message");
    input.setAttribute("role", "switch");
    label.appendChild(input);
    label.appendChild(svgIcon(kind === "opens" ? "receipt" : "webtraffic", 20));
    if (kind === "opens") {
      state.checkbox = input;
      state.opensPill = label;
      input.addEventListener("change", () => onTrackingToggle(state));
    } else {
      state.linksCheckbox = input;
      state.linksPill = label;
      input.addEventListener("change", () => onLinksToggle(state));
    }
    label.addEventListener("click", event => {
      state.lastActiveAt = Date.now();
      event.stopPropagation();
    });
    return label;
  }

  function addControl(root, editor, sendButton) {
    const existingState = statesByRoot.get(root);
    if (existingState && existingState.wrapper.isConnected) return existingState;
    root.querySelectorAll(".mail-view-controls-row").forEach(row => (row.closest(".mail-view-native-cell") || row).remove());
    if (root.querySelector("." + CONTROL_CLASS)) {
      const orphan = root.querySelector("." + CONTROL_CLASS);
      if (orphan.isConnected && !existingState) {
        // A wrapper exists without a live state (Gmail cloned the footer).
        // Remove the orphan row so exactly one row is mounted by this state.
        const host = orphan.closest("tr.mail-view-compose-table-row");
        if (host) host.remove(); else orphan.remove();
      }
    }
    if (!sendButton || !sendButton.isConnected || editor.contains(sendButton)) return null;
    // Preflight mount resolution on a temporary state shape: if no safe host
    // exists, inject nothing.
    const preflight = { root, editor, sendButton, wrapper: document.createElement("div") };
    if (!resolveMount(preflight) || !resolveNativeControlsMount(preflight)) return null;
    addStyle();

    const wrapper = el("div", CONTROL_CLASS + " mail-view-compose-ui");
    const controlsRow = el("div", "mail-view-controls-row");

    const state = {
      root,
      editor,
      sendButton,
      wrapper,
      controlsRow,
      record: null,
      preparedDetails: null,
      preparedRecipients: null,
      recordedLinks: [],
      preparePromise: null,
      preparing: false,
      lastSend: null,
      presenceNotice: null,
      linkRewrites: [],
      draftKey: "mv-draft-" + (++draftCounter) + "-" + Date.now(),
      prepareFailed: false,
      sendIntercepted: false,
      suppressInputCount: 0,
      ownMutationGuardUntil: 0,
      fitter: null,
      tableHost: null,
      mountInfo: null,
      mountedParent: null,
      mountedBefore: null,
      mountedTableHost: null,
      nativeControlsMount: null,
      nativeControlsCell: null,
      popupLight: null,
      stats: { mounts: 0, rowMoves: 0, scans: 0 },
      awaitingScheduleAt: null,
      pendingScheduleExpectation: null,
      scopedInputBindings: [],
      editorInputHandler: null,
      userToggled: false,
      linkOverride: null,
      linkProgrammatic: false,
      statusMessage: "",
      statusIsError: false,
      statusTitle: null,
      lastActiveAt: Date.now(),
      barRenderKey: "",
      footerQueued: false,
      prepareTimer: null,
      bestPopup: null,
      bestBackdrop: null,
      bestStatusEl: null,
      bestOutsideHandler: null,
      bestKeyHandler: null,
      pendingScheduledAt: null
    };
    wrapper.__mvStats = state.stats;

    const opensPill = makePill(state, "opens");
    const linksPill = makePill(state, "links");
    controlsRow.append(opensPill, linksPill);

    const bestButton = el("button", "mail-view-best-pill");
    bestButton.type = "button";
    bestButton.setAttribute("aria-label", "Schedule Send");
    bestButton.title = "Schedule Send";
    bestButton.appendChild(svgIcon("calendar", 20));
    bestButton.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      state.lastActiveAt = Date.now();
      openBestTimePopup(state, bestButton);
    });
    state.bestButton = bestButton;
    controlsRow.appendChild(bestButton);

    const bar = el("div", "mail-view-state-bar");
    bar.dataset.state = "manual";
    const left = el("div", "mail-view-state-left");
    const stateIcon = el("span", "mail-view-state-icon");
    const stateTexts = el("div", "mail-view-state-texts");
    stateTexts.setAttribute("role", "status");
    stateTexts.setAttribute("aria-live", "polite");
    const stateTitle = el("span", "mail-view-state-title mail-view-tracker-status-title", "Ready to track");
    const stateDesc = el("span", "mail-view-state-desc mail-view-tracker-status", "Click to enable email tracking");
    stateTexts.append(stateTitle, stateDesc);
    left.append(stateIcon, stateTexts);
    const actions = el("div", "mail-view-state-actions");
    const stateAction = el("button", "mail-view-state-action");
    stateAction.type = "button";
    stateAction.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      onStateAction(state);
    });
    actions.appendChild(stateAction);
    bar.append(left, actions);
    state.bar = bar;
    state.stateIcon = stateIcon;
    state.stateTitle = stateTitle;
    state.stateDesc = stateDesc;
    state.status = stateDesc;
    state.stateAction = stateAction;
    state.stateActionLabel = null;

    wrapper.appendChild(bar);
    state.presenceNotice = addVendorNotice(state);

    state.editorInputHandler = () => {
      if (state.suppressInputCount) return;
      onComposeInput(state);
    };
    editor.addEventListener("input", state.editorInputHandler);

    const conflict = activeTrackerReason(state);
    if (conflict) {
      setStatus(state, conflict, true);
    } else if (globalIsOff()) {
      clearStatus(state);
    }
    renderComposeUI(state);

    const mount = ensureWrapperMounted(state);
    if (!mount) {
      // Footer changed between preflight and mount; inject nothing.
      return null;
    }
    if (!ensureNativeControlsMounted(state)) {
      if (state.tableHost) state.tableHost.remove();
      else state.wrapper.remove();
      return null;
    }
    statesByRoot.set(root, state);
    liveStates.add(state);
    liveByDraftKey.set(state.draftKey, state);
    bindScopedInputs(state);
    setupFitter(state);
    renderComposeUI(state);
    if (!conflict) maybeAutoTrack(state);
    return state;
  }

  function addVendorNotice(state) {
    if (state.presenceNotice) return state.presenceNotice;
    const presence = trackerPresence(state.root);
    if (!presence.trackmailbox && !presence.mailsuite) return null;
    const notice = el("span", "mail-view-vendor-notice", "Other trackers on? Turn them off to avoid duplicates.");
    notice.title = "Turn off other trackers for this email to avoid duplicate tracking or a Mailtrack footer.";
    if (state.bar && state.bar.parentNode === state.wrapper) state.wrapper.insertBefore(notice, state.bar);
    else state.wrapper.appendChild(notice);
    return notice;
  }

  function bindScopedInputs(state) {
    if (!state.scopedInputBindings) state.scopedInputBindings = [];
    const bound = new Set(state.scopedInputBindings.map(b => b.element));
    const candidates = state.root.querySelectorAll('input[name="subjectbox"], input[name="subject"], input[name="to"], input[name="cc"], input[name="bcc"]');
    for (const input of candidates) {
      if (bound.has(input)) continue;
      const handler = () => {
        if (state.suppressInputCount) return;
        onComposeInput(state);
      };
      input.addEventListener("input", handler);
      state.scopedInputBindings.push({ element: input, handler });
    }
  }

  function tagPendingScheduleUI() {
    const awaiting = awaitingStates();
    if (awaiting.length !== 1) return;
    const state = awaiting[0];
    const candidates = [];
    for (const el of document.querySelectorAll('[role="dialog"], [role="menu"]')) {
      if (!visible(el)) continue;
      if (el.dataset && el.getAttribute("data-mail-view-draft-key")) continue;
      if (el.closest(".mail-view-compose-ui")) continue;
      if (el.classList && (el.classList.contains("mail-view-calendar") || el.dataset.mailViewBestTime)) continue;
      let insideOtherDraft = false;
      for (const other of liveStates) {
        if (other !== state && other.root.isConnected && other.root.contains(el)) insideOtherDraft = true;
      }
      if (insideOtherDraft) continue;
      const text = cleanText(el.innerText || el.textContent, 600).toLowerCase();
      const isPicker = Boolean(el.querySelector('[jscontroller="fgJzdd"], [role="grid"]'));
      const isScheduleMenu = /schedule send|pick date|tomorrow|later today/.test(text);
      if (isPicker || isScheduleMenu) candidates.push(el);
    }
    // Only tag when Gmail shows a single unambiguous schedule surface.
    const roots = [...new Set(candidates.map(el => scheduleScopeOf(el)))];
    for (const scope of roots) tagScheduleScope(state, scope);
  }

  function disposeComposeState(state) {
    if (!state) return;
    try { closeBestTimePopup(state); } catch (_) {}
    clearTimeout(state.prepareTimer);
    teardownFitter(state);
    if (state.editor && state.editorInputHandler) {
      try { state.editor.removeEventListener("input", state.editorInputHandler); } catch (_) {}
    }
    for (const binding of state.scopedInputBindings || []) {
      try { binding.element.removeEventListener("input", binding.handler); } catch (_) {}
    }
    state.scopedInputBindings = [];
    try { restoreLinkRewrites(state); } catch (_) {}
    state.nativeControlsMount?.scrollHost?.classList.remove("mail-view-native-scroll");
    if (state.controlsRow) state.controlsRow.remove();
    if (state.nativeControlsCell) { state.nativeControlsCell.remove(); state.nativeControlsCell = null; }
    if (state.tableHost) { state.tableHost.remove(); state.tableHost = null; }
    else if (state.wrapper) state.wrapper.remove();
    liveStates.delete(state);
    liveByDraftKey.delete(state.draftKey);
    if (statesByRoot.get(state.root) === state) statesByRoot.delete(state.root);
  }

  function ensureControl(root) {
    const editor = findEditor(root);
    const sendButton = getSendButton(root);
    if (!editor || !sendButton) return null;
    return addControl(root, editor, sendButton);
  }

  function scanComposers() {
    for (const liveState of liveStates) { if (liveState.stats) liveState.stats.scans += 1; }
    pruneAwaitingSchedules();
    tagPendingScheduleUI();
    const editors = document.querySelectorAll('.Am.Al.editable.LW-avf[contenteditable="true"], [role="textbox"][contenteditable="true"]');
    const seenRoots = new Set();
    for (const candidate of editors) {
      const root = composeRootFor(candidate);
      if (!root || seenRoots.has(root)) continue;
      seenRoots.add(root);
      // Gmail also exposes Gemini's prompt as an editable textbox in this draft.
      const editor = findEditor(root);
      if (!editor) continue;
      const existing = statesByRoot.get(root);
      if (existing && existing.editor !== editor) {
        disposeComposeState(existing);
        ensureControl(root);
        continue;
      }
      if (!existing) { ensureControl(root); continue; }
      if (!existing.root.isConnected) { disposeComposeState(existing); continue; }
      // Rebind when Gmail replaces the Send button or footer.
      const currentSend = getSendButton(root);
      if (currentSend && currentSend !== existing.sendButton) {
        existing.sendButton = currentSend;
        teardownFitter(existing);
        existing.tableHost = null;
        const mount = ensureWrapperMounted(existing);
        if (!mount) { disposeComposeState(existing); continue; }
        if (!ensureNativeControlsMounted(existing)) { disposeComposeState(existing); continue; }
        setupFitter(existing);
      } else if (!existing.wrapper.isConnected) {
        teardownFitter(existing);
        const mount = ensureWrapperMounted(existing);
        if (!mount) { disposeComposeState(existing); continue; }
        if (!ensureNativeControlsMounted(existing)) { disposeComposeState(existing); continue; }
        setupFitter(existing);
      } else if (!pinnedMountValid(existing)) {
        teardownFitter(existing);
        if (!ensureWrapperMounted(existing)) { disposeComposeState(existing); continue; }
        if (!ensureNativeControlsMounted(existing)) { disposeComposeState(existing); continue; }
        setupFitter(existing);
      }
      if (existing.controlsRow && !nativeControlsMountValid(existing)) {
        teardownFitter(existing);
        if (!ensureNativeControlsMounted(existing)) { disposeComposeState(existing); continue; }
        setupFitter(existing);
      }
      bindScopedInputs(existing);
    }
    for (const state of Array.from(liveStates)) {
      if (!state.root.isConnected || !state.editor.isConnected || !state.wrapper.isConnected) {
        // Wrapper disconnected is handled above when its editor is present;
        // a disconnected root/editor means the composer is gone.
        if (!state.root.isConnected || !state.editor.isConnected) { disposeComposeState(state); continue; }
      }
      if (!seenRoots.has(state.root) && !findEditor(state.root)) { disposeComposeState(state); continue; }
      const conflict = activeTrackerReason(state);
      if (conflict && state.checkbox.checked && !state.record) state.checkbox.checked = false;
      renderComposeUI(state);
      if (!state.presenceNotice) state.presenceNotice = addVendorNotice(state);
    }
  }

  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scanComposers, 160);
  }

  function findSendTarget(target) {
    const button = target instanceof Element ? target.closest('button, [role="button"]') : null;
    if (!button || !visible(button)) return null;
    if (button.closest(".mail-view-compose-ui")) return null;
    const label = labelOf(button);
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
    queuePendingRfcCapture({ id: pending.id, subject: pending.subject, recipients: pending.recipients });
    scheduleSendMonitor();
  }

  async function prepareOnClick(state) {
    state.sendIntercepted = true;
    renderComposeUI(state);
    try {
      await prepareRecord(state, true);
      if (state.checkbox.checked && state.record) {
        setStatus(state, "Ready. Click Send again to send with tracking.");
      }
    } catch (_) {}
  }

  function beforeSend(event, button) {
    const state = findComposeState(button);
    if (!state || !state.checkbox.checked) return;
    state.lastActiveAt = Date.now();
    const conflict = activeTrackerReason(state);
    if (conflict) {
      blockEvent(event);
      setStatus(state, conflict, true);
      return;
    }
    const details = currentDetails(state);
    if (!details.recipients.length) {
      blockEvent(event);
      state.sendIntercepted = true;
      clearStatus(state);
      setStatus(state, "Add a recipient to send this message with tracking.");
      return;
    }
    if (state.prepareFailed && !state.record) {
      // Fail open. Tracking is optional and sending is not. Preparation has
      // already failed once and the error bar offered Try Again, so a Send
      // click now sends without a tracker instead of trapping the draft in
      // retry-prepare forever when the service is unreachable.
      state.sendIntercepted = false;
      setStatus(state, "Tracking could not be prepared. Sending this message without tracking.", true);
      return;
    }
    if (state.record && checkPreparedStaleness(state)) {
      blockEvent(event);
      state.sendIntercepted = true;
      void prepareRecord(state, true).then(() => {
        if (state.record) setStatus(state, "Message changed. Updated tracking is ready. Click Send again.");
      }).catch(() => {});
      return;
    }
    if (!state.record || !state.record.pixelUrl) {
      blockEvent(event);
      state.sendIntercepted = true;
      prepareOnClick(state);
      return;
    }
    if (!insertOwnPixel(state)) {
      blockEvent(event);
      setStatus(state, "A tracker is already attached to this message. Use one tracker per message.", true);
      return;
    }
    state.pendingScheduledAt = null;
    state.pendingScheduleExpectation = null;
    state.sendIntercepted = false;
    clearStatus(state);
    setStatus(state, "Sending; waiting for Gmail confirmation...");
    // The enabled bar would hide the sending note after a re-render, so keep
    // the message visible through the status description.
    state.stateDesc.textContent = "Sending; waiting for Gmail confirmation...";
    state.stateTitle.textContent = "Sending; waiting for Gmail confirmation...";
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

  function isScheduleConfirmButton(element) {
    if (!element) return false;
    if (element.dataset.mailViewScheduleBypass) return false;
    const dialog = element.closest('[role="dialog"]');
    if (!dialog) return false;
    const text = cleanText(element.innerText || element.textContent, 120);
    if (element.dataset && element.dataset.mdcDialogAction === "ok") return true;
    if (!/^schedule send$/i.test(text)) return false;
    return Boolean(dialog.querySelector('[jscontroller="fgJzdd"]') || dialog.querySelector('[role="grid"]') || findTimeInput(dialog));
  }

  function isQuickScheduleOption(element) {
    if (!element || element.dataset.mailViewScheduleBypass) return null;
    const menu = element.closest('[role="menu"]');
    if (!menu) return null;
    if (element.classList.contains("AM")) return null;
    const text = cleanText(element.innerText || element.textContent, 160);
    if (/pick date/i.test(text)) return null;
    const dialog = menu.closest('[role="dialog"]');
    const looksLikeSchedule = menu.classList.contains("ZkmAeb") ||
      (dialog && /schedule send/i.test(cleanText(dialog.innerText || dialog.textContent, 400))) ||
      /tomorrow|later today|this afternoon|next week|this morning/i.test(text);
    if (!looksLikeSchedule) return null;
    if (!element.matches('[role="menuitem"], [role="button"], button, .Az')) return null;
    return element;
  }

  function parseTimeText(text) {
    const m = String(text || "").match(/(\d{1,2})[:.](\d{2})\s*(AM|PM)?/i);
    if (!m) return null;
    let hour = Number(m[1]); const minute = Number(m[2]);
    const ap = (m[3] || "").toUpperCase();
    if (ap === "PM" && hour < 12) hour += 12;
    else if (ap === "AM" && hour === 12) hour = 0;
    if (hour > 23 || minute > 59) return null;
    return { hour, minute };
  }

  function parseScheduledFromPicker(element, state) {
    try {
      const dialog = element.closest('[role="dialog"]') || element;
      const menu = element.closest('[role="menu"]');
      // Quick menu options
      if (menu && !dialog.querySelector('[jscontroller="fgJzdd"], [role="grid"]')) {
        const text = cleanText(element.innerText || element.textContent, 200);
        const time = parseTimeText(text) || parseTimeText(cleanText(menu.innerText || menu.textContent, 400));
        const base = new Date();
        if (/tomorrow/i.test(text)) {
          base.setDate(base.getDate() + 1);
          const t = time || { hour: 9, minute: 0 };
          base.setHours(t.hour, t.minute, 0, 0);
          return base.toISOString();
        }
        if (/later today|this afternoon|this morning/i.test(text) && time) {
          base.setHours(time.hour, time.minute, 0, 0);
          if (base.getTime() <= Date.now()) return null;
          return base.toISOString();
        }
        return null;
      }
      const scope = dialog;
      const timeInput = findTimeInput(scope);
      const time = timeInput ? parseTimeText(timeInput.value) : null;
      if (!time) return null;
      const selectedCell = scope.querySelector('[aria-selected="true"], [data-selected="true"], [aria-current="date"], .selected');
      const dayText = selectedCell ? cleanText(selectedCell.innerText || selectedCell.textContent, 20) : "";
      const day = Number(dayText);
      if (!Number.isFinite(day) || day < 1 || day > 31) return null;
      let year = null, month = null;
      const headerText = cleanText(scope.innerText || scope.textContent, 600);
      const monthNames = ["January","February","March","April","May","June","July","August","September","October","November","December"];
      const hm = headerText.match(new RegExp("(" + monthNames.join("|") + ")\\s+(\\d{4})", "i"));
      if (hm) { month = monthNames.findIndex(n => n.toLowerCase() === hm[1].toLowerCase()) + 1; year = Number(hm[2]); }
      if (!year) {
        const marked = scope.querySelector("[data-scheduled-send-default-date]");
        const ms = parseInt(marked?.dataset?.scheduledSendDefaultDate || "0", 10) || Date.now();
        // data attr is the picker's initially shown month in Gmail; the fixture also updates it on navigation.
        const shown = new Date(ms);
        // If user navigated, selected cell may be in a different month than default; header parse above is preferred.
        year = shown.getFullYear(); month = shown.getMonth() + 1;
        const tracked = state && state.pendingScheduledAt ? new Date(state.pendingScheduledAt) : null;
        if (tracked && tracked.getDate() === day) { year = tracked.getFullYear(); month = tracked.getMonth() + 1; }
      }
      const when = new Date(year, month - 1, day, time.hour, time.minute, 0, 0);
      if (!Number.isFinite(when.getTime())) return null;
      return when.toISOString();
    } catch (_) { return null; }
  }

  async function waitForGmailScheduleConfirm(state, element) {
    const scope = scheduleScopeOf(element);
    const started = Date.now();
    while (Date.now() - started < 5000) {
      await new Promise(resolve => setTimeout(resolve, 200));
      if (!state.root.isConnected) return true;
      const scopeGone = !scope || !scope.isConnected || !visible(scope);
      const elementGone = !element.isConnected;
      if (scopeGone || elementGone) return true;
      const toastText = cleanText(document.body ? document.body.innerText || "" : "", 2000).toLowerCase();
      // A schedule confirmation toast appears while the picker is gone; picker
      // disappearance above is the primary signal. Toast check is a fallback for
      // pickers Gmail keeps mounted but hides from view.
      if (/\bmessage scheduled\b|\bconversation scheduled\b|\bscheduled for\b/.test(toastText) && !visible(scope)) return true;
      if (!scope.contains(element)) return true;
    }
    return false;
  }

  async function handleScheduleElement(state, element) {
    const expected = state.pendingScheduleExpectation || null;
    const parsed = parseScheduledFromPicker(element, state);
    let scheduledAt = expected || parsed;
    if (expected && parsed) {
      if (Math.abs(Date.parse(parsed) - Date.parse(expected)) > 60000) {
        showScheduleNotice(element, state, "The date and time in Gmail's picker do not match the selected time slot. Nothing was scheduled.");
        return false;
      }
      scheduledAt = expected;
    }
    if (!scheduledAt || !Number.isFinite(Date.parse(scheduledAt))) {
      showScheduleNotice(element, state, "Mail Receipts could not verify the scheduled date and time in Gmail's picker. Nothing was scheduled.");
      return false;
    }
    clearTimeout(state.prepareTimer);
    if (state.record) checkPreparedStaleness(state);
    await prepareRecord(state, true);
    if (!state.checkbox.checked || !state.record) throw new Error("Tracking could not be prepared for this scheduled message.");
    if (!insertOwnPixel(state)) throw new Error("A tracker is already attached to this message.");
    const details = currentDetails(state);
    if (!details.recipients.length) {
      showScheduleNotice(element, state, "Add a recipient before scheduling with tracking.");
      return false;
    }
    element.dataset.mailViewScheduleBypass = "1";
    state.awaitingScheduleAt = Date.now();
    try {
      simulateClick(element);
    } finally {
      delete element.dataset.mailViewScheduleBypass;
    }
    const confirmed = await waitForGmailScheduleConfirm(state, element).catch(() => false);
    if (!confirmed) {
      showScheduleNotice(element, state, "Gmail did not confirm scheduling. The message was not marked as scheduled with tracking.");
      return false;
    }
    try {
      await messageRuntime(SENT_MESSAGE, {
        id: state.record.id,
        subject: details.subject,
        recipients: details.recipients,
        scheduledAt
      });
      queuePendingRfcCapture({ id: state.record.id, subject: details.subject, recipients: details.recipients });
    } catch (_) {
      // The background queue retries the sent marker with the same scheduledAt.
    }
    state.pendingScheduleExpectation = null;
    state.pendingScheduledAt = null;
    state.awaitingScheduleAt = null;
    clearStatus(state);
    setStatus(state, "Scheduled with tracking for " + new Date(scheduledAt).toLocaleString([], {month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'}) + ".");
    return true;
  }

  function isScheduleTriggerClick(state, element) {
    if (!state || !element) return false;
    const trigger = findScheduleTrigger(state);
    return Boolean(trigger && (trigger === element || trigger.contains(element) || element.contains(trigger)));
  }

  function looksLikeScheduleElement(element) {
    const scope = scheduleScopeOf(element);
    if (!scope) return false;
    const text = cleanText(scope.innerText || scope.textContent, 600).toLowerCase();
    return /schedule send/.test(text) || scope.querySelector('[jscontroller="fgJzdd"], [role="grid"]') !== null;
  }

  document.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest(".mail-view-compose-ui")) return;
    const element = target.closest('button, [role="button"], [role="menuitem"], [role="option"], .Az');
    if (!element || !visible(element)) return;
    // Schedule trigger: remember originating draft, let Gmail open its menu.
    for (const state of liveStates) {
      if (state.root.isConnected && isScheduleTriggerClick(state, element)) {
        state.awaitingScheduleAt = Date.now();
        return;
      }
    }
    const text = cleanText(element.innerText || element.textContent, 160);
    // "Schedule send" menu item: tag menu to originating draft, let Gmail continue.
    if (/^\s*schedule send\s*$/i.test(text) && element.closest('[role="menu"]')) {
      const menuState = resolveScheduleState(element);
      if (menuState) {
        menuState.awaitingScheduleAt = Date.now();
        tagScheduleScope(menuState, element);
      }
      return;
    }
    const quick = isQuickScheduleOption(element);
    const confirm = !quick && isScheduleConfirmButton(element);
    if (!quick && !confirm) return;
    const state = resolveScheduleState(element);
    if (!state) {
      blockEvent(event);
      const awaiting = awaitingStates();
      showScheduleNotice(element, awaiting.length === 1 ? awaiting[0] : null,
        "Mail Receipts could not verify which draft this schedule belongs to. Nothing was scheduled with tracking; close this picker and use a draft's own schedule button.");
      return;
    }
    if (!state.checkbox.checked || globalIsOff()) {
      state.pendingScheduleExpectation = null;
      state.pendingScheduledAt = null;
      state.awaitingScheduleAt = null;
      return;
    }
    state.lastActiveAt = Date.now();
    blockEvent(event);
    void handleScheduleElement(state, element).catch(error => {
      setStatus(state, error?.message || "Could not schedule with tracking.", true);
      showScheduleNotice(element, state, error?.message || "Could not schedule with tracking.");
    });
  }, true);

  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    const active = document.activeElement;
    if (!(active instanceof Element)) return;
    const quick = isQuickScheduleOption(active);
    if (!quick) return;
    const state = resolveScheduleState(active);
    if (!state) {
      blockEvent(event);
      showScheduleNotice(active, null, "Mail Receipts could not verify which draft this schedule belongs to. Nothing was scheduled with tracking.");
      return;
    }
    if (!state.checkbox.checked) return;
    blockEvent(event);
    void handleScheduleElement(state, active).catch(error => {
      setStatus(state, error?.message || "Could not schedule with tracking.", true);
    });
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
    cancelPendingRfcCapture(pending.id);
    setStatus(pending.state, "Undo selected; tracking was not marked sent.");
    if (!pending.state.checkbox.checked) clearOwnPixel(pending.state);
    prunePendingSends();
  }, true);


  window.addEventListener('message', event => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.type !== '__MAIL_VIEW_GMAIL_SEND_META') return;
    void applyGmailSendMetadata(data);
  });

  function onComposeInput(rootOrState) {
    const state = rootOrState && rootOrState.editor && rootOrState.root
      ? rootOrState
      : statesByRoot.get(rootOrState);
    if (!state) return;
    if (state.suppressInputCount) return;
    state.lastActiveAt = Date.now();
    if (!state.checkbox.checked) return;
    if (state.prepareFailed && !state.record) return;
    if (state.preparePromise || state.preparing) return;
    if (state.record) {
      checkPreparedStaleness(state);
      return;
    }
    schedulePrepare(state);
  }

  function mutationTargetElement(record) {
    if (record.target instanceof Element) return record.target;
    return record.target && record.target.parentElement ? record.target.parentElement : null;
  }

  function isOwnUiMutation(state, record) {
    const target = mutationTargetElement(record);
    if (!target) return true;
    if (state.wrapper && state.wrapper.contains(target)) return true;
    if (state.controlsRow && (target === state.controlsRow || state.controlsRow.contains(target))) return true;
    if (state.fitter && record.type === "attributes" && record.attributeName === "style" &&
        state.fitter.tracked.has(target)) return true;
    if (state.fitter && record.type === "attributes" && record.attributeName === "style" &&
        target !== state.editor &&
        (target.style && (target.dataset.mailViewMineHeight || target.dataset.mailViewMineMinHeight))) return true;
    return false;
  }

  function isPrepareRelevantMutation(state, record) {
    if (isOwnUiMutation(state, record)) return false;
    const target = mutationTargetElement(record);
    if (!target) return false;
    const editor = state.editor;
    const inEditor = target === editor || editor.contains(target);
    if (inEditor) {
      if (Date.now() < (state.ownMutationGuardUntil || 0)) {
        // Our pixel/link writes land here; allow only mutations that
        // touch a user anchor or text after the guard window is not needed.
        const anchor = target.closest ? target.closest("a") : null;
        const addedAnchor = record.type === "childList" && record.addedNodes &&
          Array.from(record.addedNodes).some(node => node instanceof Element && (node.matches("a") || node.querySelector && node.querySelector("a")));
        if (!anchor && !addedAnchor && record.type !== "characterData") return false;
        if (anchor && anchor.dataset && anchor.dataset.mailViewLink) return false;
      }
      if (record.type === "childList" || record.type === "characterData") return true;
      if (record.type === "attributes" && record.attributeName === "href") {
        if (target.dataset && target.dataset.mailViewLink) return false;
        return true;
      }
      return false;
    }
    // Recipient / subject changes outside the editor.
    if (target.matches && target.matches('input[name="subjectbox"], input[name="subject"], input[name="to"], input[name="cc"], input[name="bcc"]')) {
      return record.type === "attributes" && record.attributeName === "value";
    }
    if (target.closest && target.closest('[email]')) return true;
    if (record.type === "attributes" && record.attributeName === "email") return true;
    if (record.type === "childList") {
      const touchesRecipient = Array.from(record.addedNodes || []).some(node =>
        node instanceof Element && (node.hasAttribute("email") || node.querySelector("[email]")));
      const removedRecipient = Array.from(record.removedNodes || []).some(node =>
        node instanceof Element && (node.hasAttribute("email") || node.querySelector && node.querySelector("[email]")));
      if (touchesRecipient || removedRecipient) return true;
      // Recipient chips are usually replaced in the To row; a childList change
      // in that row (not our wrapper, not footer) counts as recipient change.
      const toRow = target.closest && target.closest("div");
      if (toRow && state.root.contains(toRow)) {
        const rowsText = "";
        void rowsText;
      }
    }
    return false;
  }

  function recordIsOwnUi(record) {
    const target = mutationTargetElement(record);
    if (target && target.id === "mail-view-compose-styles") return true;
    for (const state of liveStates) {
      if (isOwnUiMutation(state, record)) return true;
      if (state.wrapper && target && state.wrapper.contains(target)) return true;
      if (record.type === "childList") {
        const removed = Array.from(record.removedNodes || []);
        if (removed.includes(state.controlsRow) || (state.nativeControlsCell && removed.includes(state.nativeControlsCell))) continue;
        const nodes = [...(record.addedNodes || []), ...removed];
        if (nodes.length && nodes.every(node => node === state.wrapper || node === state.controlsRow || node === state.bar ||
            (node instanceof Element && state.wrapper && state.wrapper.contains(node)))) return true;
      }
    }
    return false;
  }

  function recordIsScanRelevant(record) {
    if (recordIsOwnUi(record)) return false;
    const target = mutationTargetElement(record);
    if (!target) return false;
    if (record.type === "childList") return true;
    if (liveStates.size === 0) return record.type === "childList";
    for (const state of liveStates) {
      if (state.root && (target === state.root || state.root.contains(target))) return true;
    }
    if (record.type === "attributes") {
      if (record.attributeName === "hidden") return true;
      if (target.getAttribute && target.getAttribute("role") === "dialog") return true;
      if (target.closest && target.closest('[role="dialog"]')) return true;
    }
    return false;
  }

  observer = new MutationObserver(records => {
    if (records.some(record => recordIsScanRelevant(record))) scheduleScan();
    for (const record of records) {
      const target = mutationTargetElement(record);
      for (const pending of pendingSends) {
        if (pending.done || pending.undone || pending.toastCleared || !pending.previousToast) continue;
        if (target && pending.previousToast.contains(target) &&
            (record.type !== "attributes" || !isSentToast(pending.previousToast))) {
          pending.toastCleared = true;
        }
      }
      for (const state of liveStates) {
        if (!state.root.isConnected || !target) continue;
        if (!state.root.contains(target) && target !== state.root) continue;
        if (isPrepareRelevantMutation(state, record)) onComposeInput(state);
      }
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
        "href",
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

  window.addEventListener("mail-view-settings-changed", event => {
    const settings = event.detail?.settings;
    if (settings) {
      applySettingsValues(settings);
      applySharedSettingsToControls();
    }
  });

  setInterval(() => {
    if (!document.hidden) void loadSharedSettings();
  }, 30_000);

  ensureGmailSendObserver();
  void loadSharedSettings();
  scanComposers();
})();
