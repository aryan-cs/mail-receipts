(() => {
  "use strict";

  const CREATE_MESSAGE = "SERVICE_CREATE";
  const SENT_MESSAGE = "SERVICE_SENT";
  const GET_SETTINGS_MESSAGE = "SERVICE_GET_SETTINGS";
  const UPDATE_SETTINGS_MESSAGE = "SERVICE_UPDATE_SETTINGS";
  const GET_TEMPLATES_MESSAGE = "SERVICE_GET_TEMPLATES";
  const BEST_TIME_MESSAGE = "SERVICE_BEST_TIME";
  const BEST_TIME_CALENDAR_MESSAGE = "SERVICE_BEST_TIME_CALENDAR";
  const OPEN_PANEL_MESSAGE = "SERVICE_OPEN_PANEL";
  const CONTROL_CLASS = "mail-view-compose-tracker";
  const PIXEL_CLASS = "mail-view-tracking-pixel";
  const PREPARE_DEBOUNCE_MS = 600;
  const SEND_CONFIRM_TIMEOUT_MS = 45_000;
  const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

  const paths = {
    mail: '<path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline>',
    check: '<polyline points="20 6 9 17 4 12"></polyline>',
    alert: '<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline>',
    chevron: '<polyline points="6 9 12 15 18 9"></polyline>',
    search: '<circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.35-4.35"></path>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line>',
    clock: '<circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline>',
    loader: '<path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83 2.83M16.24 7.76l2.83 2.83"></path>',
    home: '<path d="M21.2 8.4c.5.38.8.97.8 1.6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V10a2 2 0 0 1 .8-1.6l8-6a2 2 0 0 1 2.4 0l8 6Z"></path><path d="m22 10-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 10"></path>',
    x: '<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>',
    edit: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line>'
  };

  function svgIcon(name, size) {
    const span = document.createElement("span");
    span.className = "mail-view-icon";
    span.setAttribute("aria-hidden", "true");
    span.innerHTML = '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] || "") + "</svg>";
    return span;
  }

  const statesByRoot = new WeakMap();
  const liveStates = new Set();
  const pendingSends = [];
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
  let sharedTemplates = null;
  let sharedTemplatesPromise = null;

  function cleanText(value, limit) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit || 500);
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
      ".mail-view-compose-ui{display:block;width:100%;box-sizing:border-box;font-family:" + FONT + ";color:#0f172a}",
      ".mail-view-compose-ui .mail-view-icon{display:inline-flex;align-items:center;flex-shrink:0}",
      ".mail-view-template-row{position:relative;display:flex;width:100%;align-items:center;justify-content:flex-start;flex-wrap:wrap;gap:6px;margin:4px 0;box-sizing:border-box;z-index:100}",
      ".mail-view-template-btn{display:inline-flex;align-items:center;gap:8px;padding:8px 14px;background:#f8fafc;color:#334155;border:1px solid #e2e8f0;border-radius:8px;font-family:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap;transition:all .15s ease}",
      ".mail-view-template-btn:hover{background:#f1f5f9;border-color:#cbd5e1}",
      ".mail-view-template-btn:active{transform:scale(.98)}",
      ".mail-view-template-btn .mail-view-chevron{transition:transform .15s ease;display:inline-flex}",
      ".mail-view-template-btn[data-open='true']{background:#f1f5f9;border-color:#94a3b8}",
      ".mail-view-template-btn[data-open='true'] .mail-view-chevron{transform:rotate(180deg)}",
      ".mail-view-pill{position:relative;display:inline-flex;align-items:center;gap:7px;padding:5px 10px 5px 8px;border-radius:20px;border:1px solid #e2e8f0;background:#f8fafc;color:#64748b;cursor:pointer;user-select:none;flex-shrink:0;font-size:12px;font-weight:500;line-height:16px;transition:background .2s ease,border-color .2s ease,color .2s ease}",
      ".mail-view-pill input{position:absolute;opacity:0;width:0;height:0}",
      ".mail-view-pill .mv-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0;background:#94a3b8;transition:background .2s ease}",
      ".mail-view-pill .mv-switch{position:relative;display:inline-block;width:28px;height:16px;flex-shrink:0;pointer-events:none}",
      ".mail-view-pill .mv-slider{position:absolute;top:0;left:0;right:0;bottom:0;border-radius:16px;background:#cbd5e1;transition:background-color .2s ease}",
      ".mail-view-pill .mv-knob{position:absolute;height:12px;width:12px;left:2px;bottom:2px;background:#fff;border-radius:50%;transition:transform .2s cubic-bezier(.4,0,.2,1);box-shadow:0 1px 2px rgba(0,0,0,.15)}",
      ".mail-view-pill-opens[data-enabled='true']{background:#f0fdf4;border-color:#86efac;color:#166534}",
      ".mail-view-pill-opens[data-enabled='true'] .mv-dot{background:#22c55e}",
      ".mail-view-pill-opens[data-enabled='true'] .mv-slider{background:#22c55e}",
      ".mail-view-pill-opens[data-enabled='true'] .mv-knob{transform:translateX(12px)}",
      ".mail-view-pill-links[data-enabled='true']{background:#eff6ff;border-color:#93c5fd;color:#1e40af}",
      ".mail-view-pill-links[data-enabled='true'] .mv-slider{background:#3b82f6}",
      ".mail-view-pill-links[data-enabled='true'] .mv-knob{transform:translateX(12px)}",
      ".mail-view-pill[data-disabled='true']{opacity:.6;cursor:default}",
      ".mail-view-best-pill{display:inline-flex;align-items:center;gap:5px;padding:5px 10px;background:#fef3c7;color:#92400e;border:1px solid #fde68a;border-radius:20px;font-family:inherit;font-size:12px;font-weight:500;line-height:16px;cursor:pointer;flex-shrink:0;transition:background .15s ease}",
      ".mail-view-best-pill:hover{background:#fde68a}",
      ".mail-view-state-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;box-sizing:border-box;padding:10px 16px;margin:8px 0;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;transition:all .2s ease}",
      ".mail-view-state-bar[data-state='enabled']{background:#f0fdf4;border-color:#86efac}",
      ".mail-view-state-left{display:flex;align-items:center;gap:10px;min-width:0}",
      ".mail-view-state-icon{width:32px;height:32px;border-radius:8px;background:#e2e8f0;color:#64748b;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:all .2s ease}",
      ".mail-view-state-bar[data-state='enabled'] .mail-view-state-icon{background:#dcfce7;color:#16a34a}",
      ".mail-view-state-bar[data-state='error'] .mail-view-state-icon{background:#fee2e2;color:#dc2626}",
      ".mail-view-state-icon .mv-spin svg{animation:mail-view-spin 1s linear infinite}",
      "@keyframes mail-view-spin{to{transform:rotate(360deg)}}",
      ".mail-view-state-texts{display:flex;flex-direction:column;gap:2px;min-width:0}",
      ".mail-view-state-title{font-size:13px;font-weight:600;color:#0f172a;line-height:1.3}",
      ".mail-view-state-bar[data-state='enabled'] .mail-view-state-title{color:#16a34a}",
      ".mail-view-state-bar[data-state='error'] .mail-view-state-title{color:#dc2626}",
      ".mail-view-state-desc{font-size:11px;color:#64748b;line-height:1.3;overflow-wrap:anywhere}",
      ".mail-view-state-actions{display:flex;align-items:center;gap:8px;flex-shrink:0}",
      ".mail-view-state-action{display:inline-flex;align-items:center;gap:6px;padding:8px 16px;background:#0f172a;color:#fff;border:none;border-radius:8px;font-family:inherit;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.1);white-space:nowrap;transition:all .15s ease}",
      ".mail-view-state-action:hover:not(:disabled){background:#1e293b}",
      ".mail-view-state-action:disabled{opacity:.7;cursor:default}",
      ".mail-view-state-action[hidden]{display:none!important}",
      "." + PIXEL_CLASS + "{border:0!important;height:1px!important;opacity:0!important;overflow:hidden!important;vertical-align:top!important;width:1px!important}",
      ".mail-view-template-menu{display:flex;flex-direction:column;position:absolute;bottom:calc(100% + 6px);left:0;z-index:2147483647;width:360px;max-width:calc(100vw - 24px);max-height:420px;background:#fff;border:1px solid #e2e8f0;border-radius:14px;box-shadow:0 -10px 40px rgba(0,0,0,.15),0 -4px 16px rgba(0,0,0,.1);overflow:hidden;animation:mail-view-slide-up .2s ease;font-family:inherit}",
      ".mail-view-template-menu[hidden]{display:none!important}",
      "@keyframes mail-view-slide-up{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}",
      ".mail-view-template-head{padding:14px 16px;border-bottom:1px solid #f1f5f9;background:#fafafa}",
      ".mail-view-template-head-title{font-size:12px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:.05em;margin-bottom:10px}",
      ".mail-view-template-search-wrap{position:relative}",
      ".mail-view-template-search-wrap .mail-view-icon{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:#94a3b8;pointer-events:none}",
      ".mail-view-template-search{width:100%;box-sizing:border-box;padding:8px 10px 8px 32px;border:1px solid #e2e8f0;border-radius:8px;font-family:inherit;font-size:13px;color:#0f172a;background:#fff;outline:none;transition:all .15s ease}",
      ".mail-view-template-search:focus{border-color:#94a3b8;box-shadow:0 0 0 3px rgba(15,23,42,.05)}",
      ".mail-view-template-search::placeholder{color:#94a3b8}",
      ".mail-view-template-list{overflow-y:auto;flex:1;min-height:0;padding:6px}",
      ".mail-view-template-list::-webkit-scrollbar{width:6px}",
      ".mail-view-template-list::-webkit-scrollbar-thumb{background:#e2e8f0;border-radius:3px}",
      ".mail-view-template-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:140px;padding:28px 20px;color:#94a3b8;text-align:center}",
      ".mail-view-template-empty-title{font-size:13px;font-weight:500;color:#64748b;margin:8px 0 2px}",
      ".mail-view-template-empty-sub{font-size:11px;color:#94a3b8}",
      ".mail-view-template-item{display:flex;align-items:flex-start;gap:12px;width:100%;box-sizing:border-box;padding:12px;margin:2px 0;border-radius:10px;border:1px solid transparent;background:transparent;cursor:pointer;text-align:left;font-family:inherit;transition:all .15s ease}",
      ".mail-view-template-item:hover{background:#f8fafc;border-color:#e2e8f0}",
      ".mail-view-template-item-icon{width:36px;height:36px;border-radius:10px;background:linear-gradient(135deg,#eff6ff 0%,#dbeafe 100%);color:#3b82f6;display:flex;align-items:center;justify-content:center;flex-shrink:0;margin-top:1px}",
      ".mail-view-template-item-text{flex:1;min-width:0}",
      ".mail-view-template-item-name{display:block;font-size:13px;font-weight:600;color:#0f172a;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-bottom:2px}",
      ".mail-view-template-item-subject{display:block;font-size:12px;color:#64748b;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".mail-view-template-item-preview{display:block;font-size:11px;color:#94a3b8;line-height:1.4;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".mail-view-template-foot{padding:10px 12px;border-top:1px solid #f1f5f9;background:#fafafa}",
      ".mail-view-template-create{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;padding:9px 14px;background:#0f172a;color:#fff;border:none;border-radius:8px;font-family:inherit;font-size:12px;font-weight:500;cursor:pointer}",
      ".mail-view-template-create:hover{background:#1e293b}",
      ".mail-view-template-banner{margin:8px 0;position:relative;z-index:100}",
      ".mail-view-template-banner-inner{padding:12px 16px;background:linear-gradient(135deg,#f8fafc 0%,#f1f5f9 100%);border:1px solid #e2e8f0;border-radius:12px;display:flex;align-items:center;justify-content:space-between;gap:12px;box-shadow:0 1px 3px rgba(0,0,0,.05)}",
      ".mail-view-template-banner-info{display:flex;align-items:center;gap:12px;flex:1;min-width:0;overflow:hidden}",
      ".mail-view-template-banner-icon{width:36px;height:36px;border-radius:10px;background:linear-gradient(135deg,#ede9fe 0%,#ddd6fe 100%);color:#7c3aed;display:flex;align-items:center;justify-content:center;flex-shrink:0}",
      ".mail-view-template-banner-text{flex:1;min-width:0;overflow:hidden}",
      ".mail-view-template-banner-label{display:block;font-size:10px;font-weight:600;color:#8b5cf6;text-transform:uppercase;letter-spacing:.05em;margin-bottom:2px}",
      ".mail-view-template-banner-name{display:block;font-size:13px;font-weight:600;color:#0f172a;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".mail-view-template-banner-actions{display:flex;align-items:center;gap:6px;flex-shrink:0}",
      ".mail-view-template-banner-btn{display:inline-flex;align-items:center;gap:4px;padding:6px 10px;background:#fff;border:1px solid #e2e8f0;border-radius:6px;font-size:11px;font-weight:500;color:#64748b;cursor:pointer;font-family:inherit}",
      ".mail-view-template-banner-btn-primary{background:#0f172a;border-color:#0f172a;color:#fff}",
      ".mail-view-vendor-notice{font-size:11px;color:#94a3b8}",
      ".mail-view-best-backdrop{position:fixed;inset:0;z-index:2147483646;background:transparent}",
      ".mail-view-best-pop{position:fixed;width:360px;max-width:calc(100vw - 16px);max-height:82vh;overflow:auto;background:#fff;color:#0f172a;border:1px solid #e2e8f0;border-radius:16px;box-shadow:0 16px 48px rgba(0,0,0,.24);z-index:2147483647;font-family:" + FONT + "}",
      ".mail-view-best-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:14px 16px 10px;border-bottom:1px solid #f1f5f9}",
      ".mail-view-best-title{font-size:13px;font-weight:700;color:#0f172a;line-height:1.3}",
      ".mail-view-best-sub{font-size:11px;color:#64748b;line-height:1.4;margin-top:2px}",
      ".mail-view-best-close{flex:0 0 auto;width:28px;height:28px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;color:#475569;cursor:pointer;display:flex;align-items:center;justify-content:center}",
      ".mail-view-best-list{display:grid}",
      ".mail-view-best-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 16px;border-bottom:1px solid #f1f5f9}",
      ".mail-view-best-when{font-size:12px;font-weight:600;color:#0f172a}",
      ".mail-view-best-meta{display:flex;align-items:center;gap:6px;margin-top:3px}",
      ".mail-view-best-badge{font-size:10px;font-weight:600;padding:2px 8px;border-radius:9999px;border:1px solid transparent}",
      ".mail-view-best-badge-history{background:#dcfce7;color:#166534}",
      ".mail-view-best-badge-fallback{background:#fef3c7;color:#92400e;border-color:#fde68a}",
      ".mail-view-best-opens{font-size:11px;color:#94a3b8}",
      ".mail-view-best-schedule{flex:0 0 auto;padding:6px 10px;background:#0f172a;color:#fff;border:none;border-radius:8px;font-size:11px;font-weight:600;cursor:pointer;font-family:inherit}",
      ".mail-view-best-schedule:hover{background:#1e293b}",
      ".mail-view-best-schedule:disabled{opacity:.6;cursor:default}",
      ".mail-view-best-status{padding:8px 16px;font-size:11px;line-height:1.4;color:#64748b}",
      ".mail-view-best-status-error{color:#b3261e}",
      ".mail-view-best-foot{padding:10px 16px 12px;font-size:11px;color:#94a3b8;line-height:1.4}",
      ".mail-view-state-actions .mail-view-best-barbtn{display:inline-flex;align-items:center;gap:5px;padding:8px 12px;background:#fef3c7;color:#92400e;border:1px solid #fde68a;border-radius:8px;font-family:inherit;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap}",
      ".mail-view-state-actions .mail-view-best-barbtn:hover{background:#fde68a}",
      ".mail-view-state-actions .mail-view-pill-links{border-radius:6px;padding:6px 10px}",
      ".mail-view-state-actions .mail-view-pill-links[input], .mail-view-state-actions .mail-view-pill-links{gap:6px}",
      ".mail-view-state-actions .mail-view-pill-links input{position:static;opacity:1;width:14px;height:14px;accent-color:#3b82f6;margin:0}",
      ".mail-view-state-actions .mail-view-pill-links .mv-switch{display:none}",
      ".mail-view-state-actions .mail-view-pill-links[data-enabled='true']{background:#dbeafe;border-color:#93c5fd;color:#1e40af}",
      ".mail-view-state-actions .mail-view-pill-links[data-enabled='false']{background:#f1f5f9;border-color:#e2e8f0;color:#64748b}",
      ".mail-view-calendar{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:760px;height:580px;max-width:94vw;max-height:92vh;background:#fff;color:#0f172a;border:1px solid #e2e8f0;border-radius:12px;box-shadow:0 16px 48px rgba(0,0,0,.24);z-index:2147483647;overflow:hidden;font-family:" + FONT + ";display:flex;flex-direction:column}",
      ".mail-view-cal-head{display:flex;align-items:center;gap:6px;padding:10px 12px;border-bottom:1px solid #f1f5f9;flex-wrap:wrap}",
      ".mail-view-cal-title{font-size:14px;font-weight:600;color:#0f172a;margin-right:4px}",
      ".mail-view-cal-navbtn{padding:4px 10px;border:1px solid #e2e8f0;border-radius:6px;background:#fff;color:#334155;font-size:12px;font-weight:500;cursor:pointer;font-family:inherit}",
      ".mail-view-cal-navbtn:hover{background:#f8fafc}",
      ".mail-view-cal-month{font-size:14px;font-weight:600;color:#0f172a;min-width:130px;text-align:center}",
      ".mail-view-cal-chip{display:inline-flex;align-items:center;gap:4px;padding:2px 6px;border-radius:4px;font-size:10px;font-weight:600}",
      ".mail-view-cal-chip-sent{background:rgba(99,102,241,.1);color:rgb(79,70,229)}",
      ".mail-view-cal-chip-sched{background:#f3e8ff;color:#6b21a8;border:1px solid #e9d5ff}",
      ".mail-view-cal-trend{color:#d97706;font-size:11px;font-weight:600}",
      ".mail-view-cal-dot{width:8px;height:8px;border-radius:50%;background:#f59e0b;display:inline-block}",
      ".mail-view-cal-help{width:24px;height:24px;border-radius:50%;border:1px solid #e2e8f0;background:#f8fafc;color:#475569;cursor:pointer;font-size:12px;font-weight:700}",
      ".mail-view-cal-legend{padding:8px 12px;font-size:11px;line-height:1.5;color:#475569;background:#f8fafc;border-bottom:1px solid #f1f5f9}",
      ".mail-view-cal-sub{padding:6px 12px;font-size:11px;color:#64748b;border-bottom:1px solid #f1f5f9}",
      ".mail-view-cal-body{flex:1;overflow:auto;min-height:0}",
      ".mail-view-cal-grid{display:grid;grid-template-columns:56px repeat(7,minmax(78px,1fr));min-width:640px}",
      ".mail-view-cal-dh{position:sticky;top:0;background:#fff;z-index:2;text-align:center;padding:6px 2px;border-bottom:1px solid #e2e8f0;font-size:11px;color:#64748b;font-weight:600}",
      ".mail-view-cal-dh-num{display:block;font-size:14px;color:#0f172a}",
      ".mail-view-cal-dh-today .mail-view-cal-dh-num{color:#1a73e8}",
      ".mail-view-cal-th{font-size:11px;color:#64748b;text-align:right;padding:4px 8px 0 0;border-bottom:1px solid #f8fafc;height:28px;box-sizing:border-box}",
      ".mail-view-cal-cell{height:28px;border:none;border-bottom:1px solid #f1f5f9;border-left:1px solid #f1f5f9;background:#fff;padding:0;margin:0;font-family:inherit;font-size:10px;color:#334155;cursor:default;text-align:center;overflow:hidden;white-space:nowrap}",
      "button.mail-view-cal-cell{cursor:pointer}",
      "button.mail-view-cal-cell:hover{background:#eff6ff}",
      ".mail-view-cal-cell[data-past='true']{color:#cbd5e1}",
      ".mail-view-cal-cell[data-suggested='true']{outline:2px solid #f59e0b;outline-offset:-2px;background:#fffbeb;font-weight:700}",
      ".mail-view-cal-cell[data-selected='true']{background:#dbeafe!important;outline:2px solid #2563eb;outline-offset:-2px}",
      ".mail-view-cal-foot{display:flex;align-items:center;gap:10px;padding:10px 12px;border-top:1px solid #f1f5f9;flex-wrap:wrap}",
      ".mail-view-cal-chosen{font-size:12px;font-weight:600;color:#0f172a;flex:1;min-width:160px}",
      ".mail-view-cal-schedule-btn{padding:8px 16px;background:#0f172a;color:#fff;border:none;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit}",
      ".mail-view-cal-schedule-btn:disabled{opacity:.5;cursor:default}",
      ".mail-view-cal-nowline{outline:1px solid #dc2626}"
    ].join("\n");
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
    const trackmailbox = Boolean(document.querySelector("#nomos-global-toggle, .nomos-status-badge, .nomos-tracking-pixel"));
    const mailsuite = Boolean(document.querySelector("[data-mt-composer], .mt-tool-button, .mt-send"));
    return { trackmailbox, mailsuite };
  }

  function activeTrackerReason(state) {
    const editor = state.editor;
    if (editor.querySelector(".nomos-tracking-pixel") || state.root.querySelector("[data-tracking-enabled='true']")) {
      return "TrackMailBox already added tracking to this message. Turn it off before using Mail View.";
    }
    if (editor.querySelector(".mt-signature, .mt-old-signature, img[src*='mailtrack.io/trace'], img[src*='mailsuite.com/trace']")) {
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

  function messageRuntime(type, details) {
    return chrome.runtime.sendMessage(Object.assign({ type }, details || {}));
  }

  function collectLinks(state) {
    const seen = new Set();
    const links = [];
    for (const anchor of state.editor.querySelectorAll("a[href]")) {
      if (anchor.dataset.mailViewLink) continue;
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
      let value = null;
      if (anchor.dataset.mailViewLink) {
        const rewrite = rewriteByAnchor.get(anchor);
        value = rewrite ? rewrite.original : null;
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
      let href;
      try { href = new URL(anchor.href).toString(); } catch { continue; }
      const redirect = byUrl.get(href);
      if (!redirect) continue;
      state.linkRewrites.push({ anchor, original: href, redirect });
      anchor.href = redirect;
      anchor.dataset.mailViewLink = "1";
    }
    if (state.linkRewrites.length) {
      state.editor.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  function globalIsOff() {
    return sharedSettingsLoaded && !sharedSettings.globalTrackingEnabled;
  }

  function manualMode() {
    return sharedSettingsLoaded && sharedSettings.autoTrackEnabled === false;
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

  function fitComposeFooter(state) {
    if (!state.wrapper.isConnected || state.footerQueued) return;
    state.footerQueued = true;
    requestAnimationFrame(() => {
      state.footerQueued = false;
      if (!state.wrapper.isConnected || !state.sendButton.isConnected) return;
      const extra = state.wrapper.offsetHeight || 0;
      let node = state.sendButton;
      while (node && node !== state.root) {
        node = node.parentElement;
        if (!node) break;
        const cur = node.style ? node.style.height : "";
        if (!cur) {
          const computed = parseFloat(getComputedStyle(node).height || "");
          const overflow = getComputedStyle(node).overflowY;
          if (Number.isFinite(computed) && computed > 40 && (overflow === "auto" || overflow === "scroll" || overflow === "hidden")) {
            node.dataset.mailViewBaseHeight = String(computed);
            node.dataset.mailViewMineHeight = String(computed + extra) + "px";
            node.style.height = (computed + extra) + "px";
          }
          continue;
        }
        const parsed = parseFloat(cur);
        if (!Number.isFinite(parsed)) continue;
        const mineKey = "mailViewMineHeight";
        const baseKey = "mailViewBaseHeight";
        if (node.dataset[mineKey] !== cur) node.dataset[baseKey] = String(parsed);
        const base = parseFloat(node.dataset[baseKey] || String(parsed));
        const want = Math.max(0, base + extra) + "px";
        node.dataset[mineKey] = want;
        if (cur !== want) node.style.height = want;
        break;
      }
    });
  }

  function renderComposeUI(state) {
    if (!state.wrapper.isConnected) return;
    const off = globalIsOff();
    const conflict = activeTrackerReason(state);
    const opensEnabled = Boolean(state.checkbox.checked && !off);
    const linksShown = Boolean(opensEnabled && effectiveLinkPref(state));
    state.checkbox.checked = Boolean(state.checkbox.checked && !off);
    const controlsDisabled = off || Boolean(conflict);
    state.checkbox.disabled = controlsDisabled;
    state.linksCheckbox.disabled = controlsDisabled;
    state.opensPill.dataset.enabled = String(opensEnabled);
    state.opensPill.dataset.disabled = String(controlsDisabled);
    state.opensPill.title = off
      ? "Tracking is off. Turn it on to enable tracking."
      : opensEnabled ? "Tracking email opens. Click to disable for this message." : "Email open tracking off. Click to enable.";
    state.linksCheckbox.checked = linksShown;
    state.linksPill.dataset.enabled = String(linksShown);
    state.linksPill.dataset.disabled = String(controlsDisabled);
    state.linksPill.title = linksShown
      ? "Link tracking on. Click to disable."
      : "Link tracking off. Click to enable.";

    let mode = "manual";
    let title = "Ready to track";
    let desc = state.statusMessage || "Click Track Opens to enable email tracking for this message.";
    let iconName = "mail";
    let actionText = "Track Opens";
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
      iconName = "mail";
      actionText = "Track Opens";
      actionVisible = true;
    } else if (!opensEnabled) {
      mode = "manual";
      title = "Ready to track";
      desc = state.statusMessage || "Click to enable email tracking";
      iconName = "mail";
      actionText = "Track Opens";
      actionVisible = true;
    } else {
      mode = "manual";
      title = "Ready to track";
      desc = state.statusMessage || "Add a recipient to prepare tracking.";
      iconName = "mail";
      actionVisible = false;
    }
    state.bar.dataset.state = mode;
    const renderKey = mode + "|" + iconName;
    if (state.barRenderKey !== renderKey) {
      state.barRenderKey = renderKey;
      const spin = document.createElement("span");
      if (mode === "preparing") spin.className = "mv-spin";
      spin.appendChild(svgIcon(iconName, mode === "preparing" ? 14 : 16));
      state.stateIcon.replaceChildren(spin);
    }
    state.stateTitle.textContent = title;
    state.stateDesc.textContent = desc;
    const isManual = manualMode();
    const showBar = isManual || mode === "error";
    state.bar.style.display = showBar ? "" : "none";
    state.bar.dataset.manual = String(isManual);
    if (isManual && state.stateActions) {
      if (state.bestButton) {
        state.bestButton.classList.add("mail-view-best-barbtn");
        if (state.stateActions.firstChild !== state.bestButton) state.stateActions.insertBefore(state.bestButton, state.stateAction);
      }
      if (state.linksPill && state.stateActions.lastChild !== state.linksPill) state.stateActions.appendChild(state.linksPill);
      if (state.stateAction && state.stateActions.contains(state.linksPill)) {
        state.stateActions.insertBefore(state.stateAction, state.linksPill);
      }
    } else if (state.templateRow) {
      if (state.bestButton) state.bestButton.classList.remove("mail-view-best-barbtn");
      const anchorNode = state.templateMenu || null;
      if (state.linksPill && state.linksPill.parentElement !== state.templateRow) {
        if (anchorNode) state.templateRow.insertBefore(state.linksPill, anchorNode); else state.templateRow.appendChild(state.linksPill);
      }
      if (state.bestButton && state.bestButton.parentElement !== state.templateRow) {
        if (anchorNode) state.templateRow.insertBefore(state.bestButton, anchorNode); else state.templateRow.appendChild(state.bestButton);
      }
    }
    state.stateAction.hidden = !actionVisible;
    state.stateAction.disabled = actionDisabled;
    if (!state.stateActionLabel || state.stateActionLabel.textContent !== actionText) {
      state.stateAction.replaceChildren(svgIcon("check", 14), document.createTextNode(actionText));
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
      setStatus(state, "Tracking on. Add a recipient to prepare tracking.");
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

  async function loadSharedTemplates() {
    if (sharedTemplates) return sharedTemplates;
    if (!sharedTemplatesPromise) {
      sharedTemplatesPromise = (async () => {
        try {
          const response = await messageRuntime(GET_TEMPLATES_MESSAGE);
          sharedTemplates = response?.ok && Array.isArray(response.data?.templates) ? response.data.templates : [];
        } catch (_) {
          sharedTemplates = [];
        }
        sharedTemplatesPromise = null;
        return sharedTemplates;
      })();
    }
    return sharedTemplatesPromise;
  }

  function stripHtmlText(html) {
    const div = document.createElement("div");
    div.innerHTML = String(html || "");
    return (div.textContent || "").replace(/\s+/g, " ").trim();
  }

  function renderTemplateMenu(state) {
    const query = cleanText(state.templateSearch.value, 120).toLowerCase();
    const list = state.templateListEl;
    list.replaceChildren();
    const templates = (sharedTemplates || []).filter(template =>
      template && typeof template.name === "string" &&
      (!query || template.name.toLowerCase().includes(query) || String(template.subject || "").toLowerCase().includes(query)));
    if (!templates.length) {
      const empty = el("div", "mail-view-template-empty");
      const iconName = query ? "search" : "file";
      empty.appendChild(svgIcon(iconName, 32));
      const emptyTitle = el("div", "mail-view-template-empty-title");
      emptyTitle.textContent = query
        ? 'No results for "' + query.slice(0, 30) + '"'
        : "No templates found";
      const emptySub = el("div", "mail-view-template-empty-sub");
      emptySub.textContent = query ? "Try a different search term" : "Create templates in the Mail View panel.";
      empty.append(emptyTitle, emptySub);
      list.append(empty);
      return;
    }
    for (const template of templates) {
      const item = el("button", "mail-view-template-item");
      item.type = "button";
      const iconBox = el("span", "mail-view-template-item-icon");
      const mailSpan = svgIcon("mail", 16);
      iconBox.appendChild(mailSpan);
      const textBox = el("span", "mail-view-template-item-text");
      const name = el("span", "mail-view-template-item-name", template.name);
      const subj = el("span", "mail-view-template-item-subject", template.subject ? String(template.subject).trim() : "No subject");
      textBox.append(name, subj);
      const previewSource = template.bodyHtml ? stripHtmlText(template.bodyHtml) : String(template.bodyText || "");
      const preview = previewSource.slice(0, 50) + (previewSource.length > 50 ? "..." : "");
      textBox.append(el("span", "mail-view-template-item-preview", preview || "No content"));
      item.append(iconBox, textBox);
      item.addEventListener("click", () => applyTemplate(state, template));
      list.append(item);
    }
  }

  function closeTemplateMenu(state) {
    state.templateMenu.hidden = true;
    state.templatesButton.dataset.open = "false";
  }

  async function toggleTemplateMenu(state) {
    const opening = state.templateMenu.hidden;
    state.templateMenu.hidden = !opening;
    state.templatesButton.dataset.open = String(opening);
    if (!opening) return;
    closeBestTimePopup(state);
    sharedTemplates = null;
    state.templateListEl.replaceChildren(el("div", "mail-view-template-empty", "Loading templates..."));
    await loadSharedTemplates();
    renderTemplateMenu(state);
    state.templateSearch.focus();
  }

  function subjectInputFor(state) {
    return state.root.querySelector('input[name="subjectbox"], input[name="subject"]');
  }

  function setSubjectValue(state, value) {
    const input = subjectInputFor(state);
    if (!input) return;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function resetPreparedRecord(state) {
    restoreLinkRewrites(state);
    state.record = null;
    state.preparedDetails = null;
    state.preparedRecipients = null;
    state.recordedLinks = [];
  }

  async function openPanelSection(state, section) {
    try {
      const response = await messageRuntime(OPEN_PANEL_MESSAGE, { section });
      if (!response?.ok) throw new Error(response?.error || "Could not open the panel.");
      return true;
    } catch (error) {
      setStatus(state, (error?.message || "Could not open the side panel.") + " Use the Mail View toolbar icon to open it.", true);
      return false;
    }
  }

  function applyTemplate(state, template) {
    const editor = state.editor;
    if (!state.templateSnapshot) {
      state.templateSnapshot = {
        subject: subjectInputFor(state)?.value || "",
        bodyHtml: editor.innerHTML
      };
    }
    resetPreparedRecord(state);
    if (typeof template.subject === "string" && template.subject) {
      setSubjectValue(state, template.subject);
    }
    if (typeof template.bodyHtml === "string" && template.bodyHtml) {
      editor.innerHTML = template.bodyHtml;
    } else if (typeof template.bodyText === "string" && template.bodyText) {
      editor.replaceChildren();
      for (const chunk of template.bodyText.split(/\n{2,}/)) {
        const para = document.createElement("p");
        chunk.split("\n").forEach((line, index) => {
          if (index) para.append(document.createElement("br"));
          para.append(document.createTextNode(line));
        });
        editor.append(para);
      }
    }
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    closeTemplateMenu(state);
    showTemplateBanner(state, template);
    clearStatus(state);
    setStatus(state, 'Template "' + template.name + '" applied.');
    renderComposeUI(state);
  }

  function showTemplateBanner(state, template) {
    const banner = state.templateBanner;
    banner.replaceChildren();
    const inner = el("div", "mail-view-template-banner-inner");
    const info = el("div", "mail-view-template-banner-info");
    const iconBox = el("span", "mail-view-template-banner-icon");
    iconBox.appendChild(svgIcon("home", 16));
    const texts = el("span", "mail-view-template-banner-text");
    texts.append(
      el("span", "mail-view-template-banner-label", "Email Template"),
      el("span", "mail-view-template-banner-name", template.name)
    );
    info.append(iconBox, texts);
    const actions = el("span", "mail-view-template-banner-actions");
    const editBtn = el("button", "mail-view-template-banner-btn mail-view-template-banner-btn-primary");
    editBtn.type = "button";
    editBtn.append(svgIcon("edit", 12), document.createTextNode("Edit"));
    editBtn.addEventListener("click", () => { void openPanelSection(state, "templates"); });
    const clearBtn = el("button", "mail-view-template-banner-btn");
    clearBtn.type = "button";
    clearBtn.title = "Remove template";
    clearBtn.setAttribute("aria-label", "Remove template " + template.name);
    clearBtn.appendChild(svgIcon("x", 12));
    clearBtn.addEventListener("click", () => removeTemplate(state));
    actions.append(editBtn, clearBtn);
    inner.append(info, actions);
    banner.append(inner);
    banner.hidden = false;
  }

  function hideTemplateBanner(state) {
    state.templateBanner.hidden = true;
    state.templateBanner.replaceChildren();
  }

  function removeTemplate(state) {
    const snapshot = state.templateSnapshot;
    state.templateSnapshot = null;
    hideTemplateBanner(state);
    if (!snapshot) return;
    resetPreparedRecord(state);
    setSubjectValue(state, snapshot.subject);
    state.editor.innerHTML = snapshot.bodyHtml;
    state.editor.dispatchEvent(new Event("input", { bubbles: true }));
    clearStatus(state);
    setStatus(state, "Template removed.");
    if (state.checkbox.checked) schedulePrepare(state);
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
    clearStatus(state);
    setStatus(state, "Message changed. Updating tracking...");
    schedulePrepare(state);
    return true;
  }

  function schedulePrepare(state) {
    clearTimeout(state.prepareTimer);
    state.prepareTimer = setTimeout(() => {
      if (!state.checkbox.checked) return;
      if (state.record && checkPreparedStaleness(state)) return;
      prepareRecord(state).catch(() => {});
    }, PREPARE_DEBOUNCE_MS);
  }

  async function prepareRecord(state) {
    if (!state.checkbox.checked) return null;
    if (globalIsOff()) {
      setStatus(state, "Tracking is off.");
      return null;
    }
    if (state.record) return state.record;
    if (state.preparePromise) return state.preparePromise;
    const details = currentDetails(state);
    if (!details.recipients.length) {
      setStatus(state, "Please add a recipient email first.", true, "Recipient Required");
      return null;
    }
    const links = effectiveLinkTracking(state) ? collectLinks(state) : [];
    state.preparing = true;
    clearStatus(state);
    setStatus(state, "Preparing your tracker...");
    state.preparePromise = messageRuntime(CREATE_MESSAGE, Object.assign({}, details, { links }))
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
        clearStatus(state);
        return state.record;
      })
      .catch(error => {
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
    state.editor.dispatchEvent(new Event("input", { bubbles: true }));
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
    state.editor.appendChild(pixel);
    state.editor.dispatchEvent(new Event("input", { bubbles: true }));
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
      clearStatus(state);
      renderComposeUI(state);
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
      state.preparedRecipients = null;
      state.recordedLinks = [];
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
    void persistLinkPref(state, enabled);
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
      clearStatus(state);
      prepareRecord(state).catch(() => {});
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
    const byLabel = inputs.find(input => /time/i.test([input.getAttribute("aria-label"), input.getAttribute("placeholder"), input.title].filter(Boolean).join(" ")));
    if (byLabel) return byLabel;
    const byValue = inputs.find(input => /\d{1,2}[:.]\d{2}/.test(String(input.value || "")));
    if (byValue) return byValue;
    const byType = inputs.find(input => input.type === "time" || /time/i.test(input.name || ""));
    if (byType) return byType;
    return inputs[inputs.length - 1];
  }

  function findMonthButton(scope, forward) {
    const buttons = Array.from(scope.querySelectorAll('button, [role="button"]')).filter(visible);
    const pattern = forward ? /next month/i : /(previous|prev) month/i;
    const labeled = buttons.find(button => pattern.test([button.getAttribute("aria-label"), button.getAttribute("data-tooltip"), button.title].filter(Boolean).join(" ")));
    if (labeled) return labeled;
    const chevrons = buttons.filter(button => ["›", "»", ">", "‹", "«", "<"].includes(cleanText(button.innerText || button.textContent, 10)));
    if (forward) return chevrons[chevrons.length - 1] || null;
    return chevrons[0] || null;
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

  async function triggerGmailScheduleSend(state, suggestion) {
    const trigger = findScheduleTrigger(state);
    if (!trigger) return false;
    simulateClick(trigger);
    const item = await waitFor(() => {
      return findByText(document, '[role="menuitem"], [role="option"], [role="button"], button', /^\s*schedule send\s*$/i);
    }, 3000);
    if (item) simulateClick(item);
    const next = await waitFor(() => findQuickMenu() || findDatePicker(), 3000);
    if (!next) return false;
    let picker = null;
    if (next.getAttribute && next.getAttribute("role") === "menu") {
      const quickItems = Array.from(next.querySelectorAll('[role="menuitem"], [role="button"], button'))
        .filter(element => visible(element) && !element.classList.contains("AM"));
      const pickItem = quickItems.find(element => /pick date/i.test(cleanText(element.innerText || element.textContent, 120))) ||
        Array.from(next.querySelectorAll(".AM")).find(element => visible(element)) ||
        quickItems[quickItems.length - 1];
      if (!pickItem) return false;
      simulateClick(pickItem);
      picker = await waitFor(() => findDatePicker(), 3000);
      if (!picker) return false;
    } else {
      picker = next;
    }
    const parts = String(suggestion.date || "").split("-").map(Number);
    if (parts.length !== 3 || parts.some(value => !Number.isFinite(value))) return false;
    const ok = await selectCalendarDate(picker, parts[0], parts[1], parts[2]);
    if (!ok) return false;
    await new Promise(resolve => setTimeout(resolve, 220));
    const timeInput = findTimeInput(picker);
    if (!timeInput) return false;
    const hour = Math.max(0, Math.min(23, Math.trunc(Number(suggestion.hour) || 0)));
    const minute = Math.max(0, Math.min(59, Math.trunc(Number(suggestion.minute) || 0)));
    const suffix = hour < 12 ? "AM" : "PM";
    const displayHour = hour % 12 === 0 ? 12 : hour % 12;
    fillInput(timeInput, displayHour + ":" + String(minute).padStart(2, "0") + " " + suffix);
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
    return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  }

  function openBestTimePopup(state, anchor) {
    if (state.bestPopup) { closeBestTimePopup(state); return; }
    closeTemplateMenu(state);
    addStyle();
    const backdrop = el("div", "mail-view-best-backdrop");
    backdrop.style.background = "rgba(0,0,0,0.4)";
    const popup = el("div", "mail-view-calendar mail-view-best-pop");
    popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-label", "Best Time to Send");
    popup.dataset.mailViewBestTime = "1";
    popup.dataset.mailViewCalendar = "1";

    const head = el("div", "mail-view-cal-head");
    const title = el("span", "mail-view-cal-title", "Best Time to Send");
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
    closeBtn.type = "button"; closeBtn.setAttribute("aria-label", "Close Best Time");
    closeBtn.appendChild(svgIcon("x", 13));
    closeBtn.addEventListener("click", () => closeBestTimePopup(state));
    head.append(title, todayBtn, prevWeek, monthLabel, nextWeek, prevMonth, nextMonth, spacer, trend, sentChip, schedChip, helpBtn, closeBtn);

    const legend = el("div", "mail-view-cal-legend");
    legend.hidden = true;
    legend.textContent = "Amber outline marks suggested or historically busy slots. Indigo chip counts sent mail that week. Purple chip counts scheduled mail. Click a future slot, then Schedule. Historical highlighting comes only from recorded opens.";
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
    dashBtn.addEventListener("click", event => { event.preventDefault(); void openPanelSection(state, "dashboard"); });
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
        monthLabel.textContent = first.toLocaleDateString("en-US", { month: "long", year: "numeric" });
      } else {
        monthLabel.textContent = first.toLocaleDateString("en-US", { month: "short" }) + " \u2013 " + last.toLocaleDateString("en-US", { month: "short", year: "numeric" });
      }
      popup.dataset.weekStart = data.weekStart || calDateStr(weekStart);
      let sentTotal = 0, schedTotal = 0;
      for (const d of days) { sentTotal += Number(d.sentCount) || 0; schedTotal += Number(d.scheduledCount) || 0; }
      sentChip.textContent = "Sent " + sentTotal; sentChip.hidden = sentTotal === 0;
      schedChip.textContent = "Scheduled " + schedTotal; schedChip.hidden = schedTotal === 0;
      trend.hidden = !(data.source === "history");
      const historical = data.source === "history";
      sub.textContent = historical
        ? "Based on " + (data.sampleSize || 0) + " recorded opens. Amber slots are the hours your recipients opened most."
        : "No historical pattern yet. Amber slots are suggested weekday morning slots, not based on recorded opens.";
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
            if (historical && isCombo) btn.style.background = "#fef3c7";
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
        if (!legacy?.ok || !legacy.data?.suggestions?.length) throw new Error(response?.error || "Best Time calendar is unavailable right now.");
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
      sub.textContent = "Best Time calendar is unavailable right now. Check your service connection in the Mail View panel.";
      statusEl.textContent = error?.message || "Could not load Best Time calendar.";
      statusEl.classList.add("mail-view-best-status-error");
    });
  }

  function makePill(state, kind) {
    const label = el("label", "mail-view-pill " + (kind === "opens" ? "mail-view-pill-opens" : "mail-view-pill-links"));
    label.dataset.enabled = "false";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("aria-label", kind === "opens" ? "Track opens for this message" : "Track link clicks for this message");
    label.appendChild(input);
    if (kind === "opens") {
      label.appendChild(el("span", "mv-dot"));
    } else {
      const iconSpan = svgIcon("link", 12);
      label.appendChild(iconSpan);
    }
    label.appendChild(el("span", "", kind === "opens" ? "Track Opens" : "Track Links"));
    const switchSpan = el("span", "mv-switch");
    const slider = el("span", "mv-slider");
    slider.appendChild(el("span", "mv-knob"));
    switchSpan.appendChild(slider);
    label.appendChild(switchSpan);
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

  function insertionPoint(sendButton, root) {
    let anchor = sendButton.parentElement;
    let guard = 0;
    while (anchor && anchor !== root && guard < 8) {
      guard += 1;
      const parent = anchor.parentElement;
      if (!parent) break;
      let disp = "";
      let parentDisp = "";
      try { disp = getComputedStyle(anchor).display; parentDisp = getComputedStyle(parent).display; } catch (_) { break; }
      const blockLike = value => value === "block" || value === "flex" || value === "grid";
      if (blockLike(disp) && blockLike(parentDisp)) break;
      anchor = parent;
    }
    if (anchor && anchor.parentElement && anchor !== root) {
      return { parent: anchor.parentElement, before: anchor };
    }
    return { parent: sendButton.parentElement, before: sendButton };
  }

  function addControl(root, editor, sendButton) {
    if (root.querySelector("." + CONTROL_CLASS)) return statesByRoot.get(root) || null;
    addStyle();

    const wrapper = el("div", CONTROL_CLASS + " mail-view-compose-ui");
    const templateRow = el("div", "mail-view-template-row");

    const templatesButton = el("button", "mail-view-template-btn");
    templatesButton.type = "button";
    templatesButton.dataset.open = "false";
    templatesButton.append(svgIcon("file", 14), el("span", "", "Use Template"));
    const chevron = svgIcon("chevron", 12);
    chevron.className = "mail-view-icon mail-view-chevron";
    templatesButton.appendChild(chevron);
    templateRow.appendChild(templatesButton);

    const state = {
      root,
      editor,
      sendButton,
      wrapper,
      templateRow,
      templatesButton,
      record: null,
      preparedDetails: null,
      preparedRecipients: null,
      recordedLinks: [],
      preparePromise: null,
      preparing: false,
      lastSend: null,
      presenceNotice: null,
      linkRewrites: [],
      templateSnapshot: null,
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

    const opensPill = makePill(state, "opens");
    const linksPill = makePill(state, "links");
    templateRow.append(opensPill, linksPill);

    const bestButton = el("button", "mail-view-best-pill");
    bestButton.type = "button";
    bestButton.append(svgIcon("calendar", 12), document.createTextNode("Best Time"));
    bestButton.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      state.lastActiveAt = Date.now();
      openBestTimePopup(state, bestButton);
    });
    state.bestButton = bestButton;
    templateRow.appendChild(bestButton);

    const templateMenu = el("div", "mail-view-template-menu");
    templateMenu.hidden = true;
    const templateHead = el("div", "mail-view-template-head");
    templateHead.appendChild(el("div", "mail-view-template-head-title", "Select a Template"));
    const searchWrap = el("div", "mail-view-template-search-wrap");
    searchWrap.appendChild(svgIcon("search", 14));
    const templateSearch = el("input", "mail-view-template-search");
    templateSearch.type = "search";
    templateSearch.placeholder = "Search templates...";
    templateSearch.setAttribute("aria-label", "Search templates");
    searchWrap.appendChild(templateSearch);
    templateHead.appendChild(searchWrap);
    const templateListEl = el("div", "mail-view-template-list");
    const templateFoot = el("div", "mail-view-template-foot");
    const createBtn = el("button", "mail-view-template-create");
    createBtn.type = "button";
    createBtn.append(svgIcon("plus", 14), document.createTextNode("Create New Template"));
    createBtn.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      closeTemplateMenu(state);
      void openPanelSection(state, "templates");
    });
    templateFoot.appendChild(createBtn);
    templateMenu.append(templateHead, templateListEl, templateFoot);
    state.templateMenu = templateMenu;
    state.templateSearch = templateSearch;
    state.templateListEl = templateListEl;
    templateRow.appendChild(templateMenu);

    const templateBanner = el("div", "mail-view-template-banner");
    templateBanner.hidden = true;
    state.templateBanner = templateBanner;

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
    state.stateActions = actions;
    bar.append(left, actions);
    state.bar = bar;
    state.stateIcon = stateIcon;
    state.stateTitle = stateTitle;
    state.stateDesc = stateDesc;
    state.status = stateDesc;
    state.stateAction = stateAction;
    state.stateActionLabel = null;

    wrapper.append(templateRow, templateBanner, bar);
    state.presenceNotice = addVendorNotice(state);

    templatesButton.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      state.lastActiveAt = Date.now();
      void toggleTemplateMenu(state);
    });
    templateSearch.addEventListener("input", () => renderTemplateMenu(state));
    templateSearch.addEventListener("keydown", event => {
      if (event.key === "Escape") closeTemplateMenu(state);
    });
    editor.addEventListener("input", () => onComposeInput(root));

    const conflict = activeTrackerReason(state);
    if (conflict) {
      setStatus(state, conflict, true);
    } else if (globalIsOff()) {
      clearStatus(state);
    }
    renderComposeUI(state);

    const point = insertionPoint(sendButton, root);
    point.parent.insertBefore(wrapper, point.before);
    renderComposeUI(state);

    statesByRoot.set(root, state);
    liveStates.add(state);
    if (!conflict) maybeAutoTrack(state);
    return state;
  }

  function addVendorNotice(state) {
    if (state.presenceNotice) return state.presenceNotice;
    const presence = trackerPresence();
    if (!presence.trackmailbox && !presence.mailsuite) return null;
    const notice = el("span", "mail-view-vendor-notice", "Other trackers on? Turn them off to avoid duplicates.");
    notice.title = "Turn off other trackers for this email to avoid duplicate tracking or a Mailtrack footer.";
    state.templateRow.appendChild(notice);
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
      if (conflict && state.checkbox.checked && !state.record) {
        state.checkbox.checked = false;
      }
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
      setStatus(state, "Add a recipient before sending with tracking.", true, "Recipient Required");
      return;
    }
    if (state.record && checkPreparedStaleness(state)) {
      blockEvent(event);
      void prepareRecord(state).then(() => {
        if (state.record) setStatus(state, "Message changed. Updated tracking is ready. Click Send again.");
      }).catch(() => {});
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
    state.pendingScheduledAt = null;
    clearStatus(state);
    setStatus(state, "Sending; waiting for Gmail confirmation...");
    // The enabled bar would hide the sending note after a re-render, so keep
    // the message visible through the status description.
    state.stateDesc.textContent = "Sending; waiting for Gmail confirmation...";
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

  function findScheduleActionState() {
    const candidates = Array.from(liveStates)
      .filter(state => state.root.isConnected)
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt);
    return candidates.find(state => state.checkbox.checked) || candidates[0] || null;
  }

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

  async function handleScheduleElement(state, element) {
    checkPreparedStaleness(state);
    await prepareRecord(state);
    if (!state.checkbox.checked) return true;
    if (!state.record) throw new Error("Tracking could not be prepared.");
    if (!insertOwnPixel(state)) throw new Error("A tracker is already attached to this message.");
    const details = currentDetails(state);
    const scheduledAt = state.pendingScheduledAt || parseScheduledFromPicker(element, state);
    try {
      await messageRuntime(SENT_MESSAGE, {
        id: state.record.id,
        subject: details.subject,
        recipients: details.recipients,
        ...(scheduledAt ? { scheduledAt } : {})
      });
    } catch (_) {
      // The background queue retries the sent marker. The pixel is already in
      // the message, and the Worker only counts opens after the marker arrives.
    }
    state.pendingScheduledAt = null;
    clearStatus(state);
    setStatus(state, "Scheduling with tracking...");
    element.dataset.mailViewScheduleBypass = "1";
    setTimeout(() => {
      simulateClick(element);
      delete element.dataset.mailViewScheduleBypass;
    }, 140);
    return true;
  }

  document.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest(".mail-view-compose-ui")) return;
    const element = target.closest('button, [role="button"], [role="menuitem"], .Az');
    if (!element || !visible(element)) return;
    const quick = isQuickScheduleOption(element);
    const confirm = !quick && isScheduleConfirmButton(element);
    if (!quick && !confirm) return;
    const state = findScheduleActionState();
    if (!state?.checkbox.checked) return;
    state.lastActiveAt = Date.now();
    blockEvent(event);
    void handleScheduleElement(state, element).catch(error => {
      setStatus(state, error?.message || "Could not schedule with tracking.", true);
    });
  }, true);

  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    const active = document.activeElement;
    if (!(active instanceof Element)) return;
    const quick = isQuickScheduleOption(active);
    if (!quick) return;
    const state = findScheduleActionState();
    if (!state?.checkbox.checked) return;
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
    setStatus(pending.state, "Undo selected; tracking was not marked sent.");
    if (!pending.state.checkbox.checked) clearOwnPixel(pending.state);
    prunePendingSends();
  }, true);

  function onComposeInput(root) {
    const state = statesByRoot.get(root);
    if (!state) return;
    state.lastActiveAt = Date.now();
    if (!state.checkbox.checked) return;
    if (state.preparePromise || state.preparing) return;
    if (state.record) {
      checkPreparedStaleness(state);
      return;
    }
    schedulePrepare(state);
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
      if (target && target.closest && target.closest(".mail-view-compose-ui")) continue;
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

  document.addEventListener("click", event => {
    for (const state of liveStates) {
      if (state.templateMenu && !state.templateMenu.hidden &&
          !state.wrapper.contains(event.target)) {
        closeTemplateMenu(state);
      }
    }
  });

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

  void loadSharedSettings();
  scanComposers();
})();
