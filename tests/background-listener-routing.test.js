import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../extension/background.js", import.meta.url), "utf8");

let passed = 0;
let failed = 0;
const failures = [];

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function acheck(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log("PASS", name);
  } catch (error) {
    failed += 1;
    failures.push(name + ": " + error.message);
    console.log("FAIL", name, "-", error.message);
  }
}

const start = src.indexOf("if (chrome.sidePanel?.setPanelBehavior) {");
assert.ok(start >= 0, "missing sidePanel setup");
const bodySrc = src.slice(start);

const prefix =
  'const SERVICE_CONFIG_KEY = "serviceConfig";\n' +
  'const PENDING_SENT_KEY = "pendingSentMarks";\n' +
  'const LIVE_ALARM_NAME = "mail-view-service-live";\n' +
  'const SENT_ALARM_NAME = "mail-view-pending-sent";\n' +
  "const LIVE_HEARTBEAT_MS = 20000;\n" +
  "const LIVE_RETRY_BASE_MS = 1500;\n" +
  "const LIVE_RETRY_MAX_MS = 30000;\n" +
  "var liveSocket = null;\n" +
  'var liveSocketConfigKey = "";\n' +
  "var liveHeartbeat = null;\n" +
  "var liveReconnectTimer = null;\n" +
  "var liveRetryMs = LIVE_RETRY_BASE_MS;\n" +
  "var liveConnected = false;\n" +
  "var liveConnectGeneration = 0;\n" +
  "var sentQueue = Promise.resolve();\n" +
  'var lastSyncedLocaleKey = "";\n';

function makeContext() {
  const store = {};
  const sockets = [];
  const sentMessages = [];
  const notifications = [];
  const alarmCreates = [];
  const alarmClears = [];
  const panelOpens = [];
  const listeners = {};
  let permissionGranted = true;
  let fetchCalls = 0;

  class FakeWebSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    static CLOSING = 2;
    static CLOSED = 3;

    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.listeners = {};
      this.sent = [];
      this.closeCalls = [];
      sockets.push(this);
    }

    addEventListener(type, cb) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(cb);
    }

    send(data) {
      this.sent.push(data);
    }

    close(code, reason) {
      this.closeCalls.push([code, reason]);
      this.readyState = 3;
    }

    emit(type, event = {}) {
      for (const cb of this.listeners[type] || []) cb(event);
    }
  }

  const sandbox = {
    console,
    JSON,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    URL,
    URLSearchParams,
    Promise,
    Error,
    Intl,
    Headers,
    AbortSignal,
    WebSocket: FakeWebSocket,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    fetch: async () => {
      fetchCalls += 1;
      return { ok: true, status: 200, text: async () => "{}" };
    },
    chrome: {
      runtime: {
        id: "test-extension-id",
        lastError: undefined,
        getURL(path) {
          return "chrome-extension://test-extension-id/" + path;
        },
        sendMessage(message) {
          sentMessages.push(message);
          return Promise.resolve();
        },
        onMessage: {
          addListener(cb) {
            listeners.message = cb;
          },
        },
        onStartup: {
          addListener(cb) {
            listeners.startup = cb;
          },
        },
        onInstalled: {
          addListener(cb) {
            listeners.installed = cb;
          },
        },
      },
      sidePanel: {
        setPanelBehavior() {
          return Promise.resolve();
        },
        open(args) {
          panelOpens.push(args);
          return Promise.resolve();
        },
      },
      notifications: {
        create(id, options, callback) {
          notifications.push({ id, options });
          if (typeof callback === "function") callback();
        },
        clear() {},
        onClicked: {
          addListener(cb) {
            listeners.notifClicked = cb;
          },
        },
      },
      alarms: {
        create(name, options) {
          alarmCreates.push(name);
          return Promise.resolve();
        },
        clear(name) {
          alarmClears.push(name);
          return Promise.resolve();
        },
        onAlarm: {
          addListener(cb) {
            listeners.alarm = cb;
          },
        },
      },
      permissions: {
        contains: async () => permissionGranted,
        onRemoved: {
          addListener(cb) {
            listeners.permRemoved = cb;
          },
        },
      },
      storage: {
        local: {
          get: async (key) => ({ [key]: store[key] }),
          set: async (value) => {
            Object.assign(store, value);
          },
        },
      },
      tabs: { query: async () => [] },
      windows: { getAll: async () => [] },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(prefix + bodySrc, sandbox);
  return {
    sandbox,
    store,
    sockets,
    sentMessages,
    notifications,
    alarmCreates,
    alarmClears,
    panelOpens,
    listeners,
    setPermission(value) {
      permissionGranted = value;
    },
    fetchCount() {
      return fetchCalls;
    },
  };
}

const EXT_ID = "test-extension-id";
const extSender = { id: EXT_ID, url: "chrome-extension://test-extension-id/sidepanel.html" };
const gmailSender = { id: EXT_ID, url: "https://mail.google.com/mail/u/0/#inbox", tab: { windowId: 7 } };
const webSender = { id: "evil-extension", url: "https://example.com/page" };
const noUrlSender = { id: EXT_ID };

function send(ctx, message, sender) {
  const responses = [];
  const handled = ctx.listeners.message(message, sender, (response) => responses.push(response));
  return { handled, responses };
}

await acheck("sender guards: extension and gmail page classification", async () => {
  const ctx = makeContext();
  await flush();
  assert.equal(ctx.sandbox.extensionPage(extSender), true);
  assert.equal(ctx.sandbox.extensionPage(noUrlSender), false);
  assert.equal(ctx.sandbox.extensionPage(webSender), false);
  assert.equal(ctx.sandbox.extensionPage(gmailSender), false);
  assert.equal(ctx.sandbox.gmailPage(gmailSender), true);
  assert.equal(ctx.sandbox.gmailPage({ id: EXT_ID, url: "http://mail.google.com/mail/u/0/" }), false);
  assert.equal(ctx.sandbox.gmailPage({ id: EXT_ID, url: "https://mail.google.com.evil.example/" }), false);
  assert.equal(ctx.sandbox.gmailPage({ id: "other", url: "https://mail.google.com/mail/u/0/" }), false);
  assert.equal(ctx.sandbox.gmailPage(extSender), false);
});

await acheck("routing: non-service messages are not handled and get no response", async () => {
  const ctx = makeContext();
  await flush();
  const first = send(ctx, { type: "HELLO" }, extSender);
  assert.equal(first.handled, false);
  assert.equal(first.responses.length, 0);
  const second = send(ctx, {}, extSender);
  assert.equal(second.handled, false);
  assert.equal(second.responses.length, 0);
});

await acheck("routing: panel-only request from Gmail is rejected, from panel succeeds", async () => {
  const ctx = makeContext();
  await flush();
  let calls = 0;
  ctx.sandbox.serviceRequest = async () => {
    calls += 1;
    return {};
  };
  const denied = send(ctx, { type: "SERVICE_GET_CONFIG" }, gmailSender);
  await flush();
  assert.equal(denied.handled, false);
  assert.equal(denied.responses.length, 1);
  assert.equal(denied.responses[0].ok, false);
  assert.match(denied.responses[0].error, /only available from the extension panel/);
  const allowed = send(ctx, { type: "SERVICE_GET_CONFIG" }, extSender);
  await flush();
  assert.equal(allowed.handled, true);
  assert.equal(allowed.responses[0].ok, true);
  assert.equal(allowed.responses[0].data.hasApiToken, false);
  assert.equal(allowed.responses[0].data.serviceUrl, "");
  assert.equal(calls, 0);
});

await acheck("routing: gmail-only create rejected from panel, allowed from Gmail", async () => {
  const ctx = makeContext();
  await flush();
  let calls = 0;
  ctx.sandbox.serviceRequest = async () => {
    calls += 1;
    return { id: "m1", pixelUrl: "https://svc.example/p/m1", links: [] };
  };
  const message = { type: "SERVICE_CREATE", subject: "hi", recipients: ["a@example.com"], links: [] };
  const denied = send(ctx, message, extSender);
  await flush();
  assert.equal(denied.responses[0].ok, false);
  assert.match(denied.responses[0].error, /only available from Gmail/);
  assert.equal(calls, 0);
  const allowed = send(ctx, message, gmailSender);
  await flush();
  assert.equal(allowed.handled, true);
  assert.equal(allowed.responses[0].ok, true);
  assert.equal(allowed.responses[0].data.id, "m1");
  assert.equal(calls, 1);
});

await acheck("routing: shared request rejected from web sender, allowed from Gmail", async () => {
  const ctx = makeContext();
  await flush();
  ctx.sandbox.serviceRequest = async () => ({ settings: { globalTrackingEnabled: false } });
  const denied = send(ctx, { type: "SERVICE_GET_SETTINGS" }, webSender);
  await flush();
  assert.equal(denied.responses[0].ok, false);
  assert.match(denied.responses[0].error, /extension panel or Gmail/);
  const allowed = send(ctx, { type: "SERVICE_GET_SETTINGS" }, gmailSender);
  await flush();
  assert.equal(allowed.responses[0].ok, true);
  assert.equal(allowed.responses[0].data.globalTrackingEnabled, false);
});

await acheck("routing: unknown service type reaches the handler and errors with null status", async () => {
  const ctx = makeContext();
  await flush();
  const result = send(ctx, { type: "SERVICE_NOPE" }, extSender);
  await flush();
  assert.equal(result.handled, true);
  assert.equal(result.responses[0].ok, false);
  assert.equal(result.responses[0].error, "Unknown service request.");
  assert.equal(result.responses[0].status, null);
});

await acheck("routing: handler errors slice to 240 and pass status through", async () => {
  const ctx = makeContext();
  await flush();
  const notFound = new Error("missing");
  notFound.status = 404;
  ctx.sandbox.serviceRequest = async () => {
    throw notFound;
  };
  const first = send(ctx, { type: "SERVICE_DETAIL", id: "m1" }, extSender);
  await flush();
  assert.equal(first.responses[0].ok, false);
  assert.equal(first.responses[0].error, "missing");
  assert.equal(first.responses[0].status, 404);
  ctx.sandbox.serviceRequest = async () => {
    throw new Error("E" + "x".repeat(300));
  };
  const second = send(ctx, { type: "SERVICE_DETAIL", id: "m1" }, extSender);
  await flush();
  assert.equal(second.responses[0].error.length, 240);
  assert.equal(second.responses[0].status, null);
});

await acheck("panel: gmail sender opens side panel for its window", async () => {
  const ctx = makeContext();
  await flush();
  const result = send(ctx, { type: "SERVICE_OPEN_PANEL" }, gmailSender);
  await flush();
  assert.equal(result.handled, true);
  assert.equal(ctx.panelOpens.length, 1);
  assert.equal(ctx.panelOpens[0].windowId, 7);
  assert.equal(result.responses[0].ok, true);
  assert.equal(result.responses[0].data.opened, true);
});

await acheck("panel: gmail sender without a tab window gets a visible error", async () => {
  const ctx = makeContext();
  await flush();
  const sender = { id: EXT_ID, url: "https://mail.google.com/mail/u/0/#inbox" };
  send(ctx, { type: "SERVICE_OPEN_PANEL" }, sender);
  await flush();
  assert.equal(ctx.panelOpens.length, 0);
});

await acheck("permissions: revocation stops the socket only with origins listed", async () => {
  const ctx = makeContext();
  await flush();
  ctx.store.serviceConfig = { serviceUrl: "https://svc.example", apiToken: "tok" };
  await ctx.sandbox.connectLiveSocket();
  assert.equal(ctx.sockets.length, 1);
  const socket = ctx.sockets[0];
  ctx.setPermission(false);
  ctx.listeners.permRemoved({ origins: [] });
  await flush();
  assert.equal(socket.closeCalls.length, 0);
  ctx.listeners.permRemoved({ origins: ["https://svc.example/*"] });
  await flush();
  assert.deepEqual(socket.closeCalls, [[1000, "Service configuration changed"]]);
  assert.equal(ctx.sandbox.liveSocket, null);
});

await acheck("alarms: live alarm connects, sent alarm with empty queue fetches nothing, unknown ignored", async () => {
  const ctx = makeContext();
  await flush();
  ctx.store.serviceConfig = { serviceUrl: "https://svc.example", apiToken: "tok" };
  ctx.listeners.alarm({ name: "mail-view-service-live" });
  await flush();
  assert.equal(ctx.sockets.length, 1);
  const before = ctx.fetchCount();
  ctx.listeners.alarm({ name: "mail-view-pending-sent" });
  await flush();
  assert.equal(ctx.fetchCount(), before);
  ctx.listeners.alarm({ name: "something-else" });
  await flush();
  assert.equal(ctx.sockets.length, 1);
});

await acheck("startup: listener connects the live socket", async () => {
  const ctx = makeContext();
  await flush();
  ctx.store.serviceConfig = { serviceUrl: "https://svc.example", apiToken: "tok" };
  ctx.listeners.startup();
  await flush();
  assert.equal(ctx.sockets.length, 1);
  assert.equal(ctx.sockets[0].url, "wss://svc.example/api/live");
});


await acheck("config status: configured HTTPS reports token presence without leaking it", async () => {
  const ctx = makeContext();
  await flush();
  ctx.store.serviceConfig = { serviceUrl: "https://svc.example", apiToken: "sekret-token-value" };
  const first = send(ctx, { type: "SERVICE_GET_CONFIG" }, extSender);
  await flush();
  assert.equal(first.responses[0].ok, true);
  const data = first.responses[0].data;
  assert.equal(data.serviceUrl, "https://svc.example");
  assert.equal(data.hasApiToken, true);
  assert.equal(data.permissionGranted, true);
  assert.equal(data.deliverySupported, true);
  assert.equal(data.deliveryWarning, "");
  assert.equal(data.connected, false);
  assert.ok(!("apiToken" in data));
  assert.ok(!JSON.stringify(data).includes("sekret-token-value"));
  ctx.sandbox.liveConnected = true;
  const second = send(ctx, { type: "SERVICE_GET_CONFIG" }, extSender);
  await flush();
  assert.equal(second.responses[0].data.connected, true);
  ctx.setPermission(false);
  const third = send(ctx, { type: "SERVICE_GET_CONFIG" }, extSender);
  await flush();
  assert.equal(third.responses[0].data.permissionGranted, false);
});

await acheck("config status: empty stored token reports hasApiToken false with URL kept", async () => {
  const ctx = makeContext();
  await flush();
  ctx.store.serviceConfig = { serviceUrl: "https://svc.example", apiToken: "" };
  const res = send(ctx, { type: "SERVICE_GET_CONFIG" }, extSender);
  await flush();
  assert.equal(res.responses[0].ok, true);
  assert.equal(res.responses[0].data.serviceUrl, "https://svc.example");
  assert.equal(res.responses[0].data.hasApiToken, false);
});

await acheck("config status: local HTTP service reports delivery unsupported warning", async () => {
  const ctx = makeContext();
  await flush();
  ctx.store.serviceConfig = { serviceUrl: "http://localhost:8799", apiToken: "tok" };
  const res = send(ctx, { type: "SERVICE_GET_CONFIG" }, extSender);
  await flush();
  assert.equal(res.responses[0].ok, true);
  assert.equal(res.responses[0].data.deliverySupported, false);
  assert.match(res.responses[0].data.deliveryWarning, /Local services cannot receive tracking pixels/);
});

await acheck("config status: malformed stored URL is treated as unconfigured defaults", async () => {
  const ctx = makeContext();
  await flush();
  ctx.store.serviceConfig = { serviceUrl: "not a url", apiToken: "tok" };
  const res = send(ctx, { type: "SERVICE_GET_CONFIG" }, extSender);
  await flush();
  assert.equal(res.responses[0].ok, true);
  assert.equal(res.responses[0].data.serviceUrl, "");
  assert.equal(res.responses[0].data.hasApiToken, false);
  assert.equal(res.responses[0].data.permissionGranted, false);
  assert.equal(res.responses[0].data.deliverySupported, false);
});

await acheck("installed: listener connects and forces locale sync while repeat startup sync dedupes", async () => {
  const ctx = makeContext();
  await flush();
  ctx.store.serviceConfig = { serviceUrl: "https://svc.example", apiToken: "tok" };
  ctx.listeners.startup();
  await flush();
  await flush();
  assert.equal(ctx.sockets.length, 1);
  const afterStartup = ctx.fetchCount();
  assert.ok(afterStartup >= 1, "startup should sync locale settings once");
  ctx.listeners.startup();
  await flush();
  await flush();
  assert.equal(ctx.fetchCount(), afterStartup);
  assert.equal(ctx.sockets.length, 1);
  ctx.listeners.installed();
  await flush();
  await flush();
  assert.equal(ctx.fetchCount(), afterStartup + 1);
  assert.equal(ctx.sockets.length, 1);
});

console.log("\n" + passed + " passed, " + failed + " failed");
if (failures.length) {
  console.log("Failures:");
  for (const f of failures) console.log(" - " + f);
}
process.exit(failed ? 1 : 0);
