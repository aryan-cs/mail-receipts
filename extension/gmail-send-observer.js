(() => {
  if (window.__mailViewSendObserverInstalled) return;
  window.__mailViewSendObserverInstalled = true;
  const POST_TYPE = '__MAIL_VIEW_GMAIL_SEND_META';
  const TRACE_TYPE = '__MAIL_VIEW_GMAIL_SEND_TRACE';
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
    const match = decoded.match(/^\["cftp","([a-z0-9]+)"/i);
    return match ? match[1] : null;
  };
  const trace = (extra) => {
    if (!shouldWatch()) return;
    window.postMessage({ type: TRACE_TYPE, ...(extra || {}) }, '*');
  };
  const emit = (text, extra) => {
    if (!shouldWatch()) return;
    const body = String(text || '');
    const ik = (extra && extra.ik) || extractIkFromUrl(extra && extra.url) || extractIkFromUrl(body) || lastIk || null;
    if (ik) lastIk = ik;
    trace({ url: extra && extra.url || '', ik: ik || '', matched: /msg-[af]:|message-id|rfc822msgid/i.test(body) ? '1' : '0' });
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
})();
