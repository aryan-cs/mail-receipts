import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../extension/background.js", import.meta.url), "utf8");

let passed = 0;
let failed = 0;
const failures = [];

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

const start = src.indexOf("function configKey(config) {");
assert.ok(start >= 0, "missing configKey");
const end = src.indexOf("\nchrome.notifications.onClicked.addListener", start);
assert.ok(end > start, "missing notifications listener");
const liveSrc = src.slice(start, end);

const prefix =
  'const LIVE_ALARM_NAME = "mail-view-service-live";\n' +
  "const LIVE_HEARTBEAT_MS = 20000;\n" +
  "const LIVE_RETRY_BASE_MS = 1500;\n" +
  "const LIVE_RETRY_MAX_MS = 30000;\n" +
  "var liveSocket = null;\n" +
  'var liveSocketConfigKey = "";\n' +
  "var liveHeartbeat = null;\n" +
  "var liveReconnectTimer = null;\n" +
  "var liveRetryMs = LIVE_RETRY_BASE_MS;\n" +
  "var liveConnected = false;\n" +
  "var liveConnectGeneration = 0;\n";

function makeContext() {
  let nextTimerId = 1;
  const timeouts = new Map();
  const intervals = new Map();
  const sockets = [];
  const messages = [];
  const notifications = [];
  const alarmCreates = [];
  const alarmClears = [];

  class FakeWebSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    static CLOSING = 2;
    static CLOSED = 3;

    constructor(url) {
      if (FakeWebSocket.shouldThrow) throw new Error("ws construct failed");
      this.url = url;
      this.readyState = 0;
      this.listeners = {};
      this.sent = [];
      this.closeCalls = [];
      this.failSend = false;
      sockets.push(this);
    }

    addEventListener(type, cb) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(cb);
    }

    send(data) {
      if (this.failSend) throw new Error("send failed");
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
  FakeWebSocket.shouldThrow = false;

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
    Promise,
    Error,
    WebSocket: FakeWebSocket,
    setTimeout(cb, delay) {
      const id = nextTimerId;
      nextTimerId += 1;
      timeouts.set(id, { cb, delay });
      return id;
    },
    clearTimeout(id) {
      timeouts.delete(id);
    },
    setInterval(cb, delay) {
      const id = nextTimerId;
      nextTimerId += 1;
      intervals.set(id, { cb, delay });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    chrome: {
      runtime: {
        lastError: undefined,
        sendMessage(message) {
          messages.push(message);
          return Promise.resolve();
        },
      },
      notifications: {
        create(id, options, callback) {
          notifications.push({ id, options });
          if (typeof callback === "function") callback();
        },
      },
      alarms: {
        create(name, options) {
          alarmCreates.push({ name, options });
          return Promise.resolve();
        },
        clear(name) {
          alarmClears.push(name);
          return Promise.resolve();
        },
      },
    },
    readServiceConfig: async () => ({ serviceUrl: "https://svc.example", apiToken: "tok" }),
    hasServicePermission: async () => true,
  };
  vm.createContext(sandbox);
  vm.runInContext(prefix + liveSrc, sandbox);
  return { sandbox, sockets, messages, notifications, alarmCreates, alarmClears, timeouts, intervals, FakeWebSocket };
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function onlyTimer(ctx) {
  assert.equal(ctx.timeouts.size, 1, "expected exactly one pending timeout");
  return [...ctx.timeouts.values()][0];
}

await acheck("connect: opens wss socket, arms alarm, sends auth, then heartbeats", async () => {
  const ctx = makeContext();
  await ctx.sandbox.connectLiveSocket();
  assert.equal(ctx.sockets.length, 1);
  assert.equal(ctx.sockets[0].url, "wss://svc.example/api/live");
  assert.equal(ctx.alarmCreates.length, 1);
  assert.equal(ctx.alarmCreates[0].name, "mail-view-service-live");
  assert.equal(ctx.alarmCreates[0].options.periodInMinutes, 1);
  const socket = ctx.sockets[0];
  socket.readyState = 1;
  socket.emit("open");
  assert.equal(socket.sent.length, 1);
  assert.deepEqual(JSON.parse(socket.sent[0]), { type: "auth", token: "tok" });
  assert.equal(ctx.intervals.size, 1);
  const heartbeat = [...ctx.intervals.values()][0];
  assert.equal(heartbeat.delay, 20000);
  heartbeat.cb();
  assert.deepEqual(JSON.parse(socket.sent[1]), { type: "ping" });
});

await acheck("connect: http service uses ws scheme", async () => {
  const ctx = makeContext();
  ctx.sandbox.readServiceConfig = async () => ({ serviceUrl: "http://localhost:8799", apiToken: "tok" });
  await ctx.sandbox.connectLiveSocket();
  assert.equal(ctx.sockets[0].url, "ws://localhost:8799/api/live");
});

await acheck("connect: no config or no permission creates no socket and clears alarm", async () => {
  const ctx = makeContext();
  ctx.sandbox.readServiceConfig = async () => null;
  await ctx.sandbox.connectLiveSocket();
  assert.equal(ctx.sockets.length, 0);
  assert.equal(ctx.alarmClears.length, 1);
  ctx.sandbox.readServiceConfig = async () => ({ serviceUrl: "https://svc.example", apiToken: "tok" });
  ctx.sandbox.hasServicePermission = async () => false;
  await ctx.sandbox.connectLiveSocket();
  assert.equal(ctx.sockets.length, 0);
  assert.equal(ctx.alarmClears.length, 2);
});

await acheck("connect: second call with same config reuses the live socket", async () => {
  const ctx = makeContext();
  await ctx.sandbox.connectLiveSocket();
  await ctx.sandbox.connectLiveSocket();
  assert.equal(ctx.sockets.length, 1);
  assert.equal(ctx.alarmCreates.length, 2);
});

await acheck("connect: changed token closes the old socket and opens a new one", async () => {
  const ctx = makeContext();
  await ctx.sandbox.connectLiveSocket();
  const first = ctx.sockets[0];
  ctx.sandbox.readServiceConfig = async () => ({ serviceUrl: "https://svc.example", apiToken: "tok2" });
  await ctx.sandbox.connectLiveSocket();
  assert.deepEqual(first.closeCalls, [[1000, "Service configuration changed"]]);
  assert.equal(ctx.sockets.length, 2);
  const second = ctx.sockets[1];
  second.readyState = 1;
  second.emit("open");
  assert.deepEqual(JSON.parse(second.sent[0]), { type: "auth", token: "tok2" });
});

await acheck("ready: resets retry delay and reports connected", async () => {
  const ctx = makeContext();
  ctx.sandbox.liveRetryMs = 9999;
  await ctx.sandbox.connectLiveSocket();
  ctx.sockets[0].emit("message", { data: JSON.stringify({ type: "ready" }) });
  assert.equal(ctx.sandbox.liveRetryMs, 1500);
  assert.equal(ctx.sandbox.liveConnected, true);
  const status = ctx.messages.filter((m) => m.type === "SERVICE_CONNECTION_STATUS");
  assert.equal(status.length, 1);
  assert.equal(status[0].connected, true);
});

await acheck("events before ready are ignored, then open and click publish", async () => {
  const ctx = makeContext();
  await ctx.sandbox.connectLiveSocket();
  const socket = ctx.sockets[0];
  socket.emit("message", { data: JSON.stringify({ type: "open", id: "early", subject: "Early" }) });
  assert.equal(ctx.messages.filter((m) => m.type === "SERVICE_OPEN_EVENT").length, 0);
  socket.emit("message", { data: JSON.stringify({ type: "ready" }) });
  socket.emit("message", { data: JSON.stringify({ type: "open", id: "m1", subject: "Hello", openCount: 2, first: true }) });
  const openEvent = ctx.messages.find((m) => m.type === "SERVICE_OPEN_EVENT");
  assert.ok(openEvent, "expected SERVICE_OPEN_EVENT");
  assert.equal(openEvent.event.id, "m1");
  assert.equal(openEvent.event.openCount, 2);
  assert.equal(ctx.notifications.length, 1);
  assert.equal(ctx.notifications[0].id, "mail-view-open-m1");
  assert.equal(ctx.notifications[0].options.title, "Email opened");
  assert.ok(ctx.notifications[0].options.message.includes("2 opens"), ctx.notifications[0].options.message);
  socket.emit("message", { data: JSON.stringify({ type: "click", id: "m1", linkId: 9, url: "u".repeat(3000), subject: "Hello", clickCount: 3 }) });
  const clickEvent = ctx.messages.find((m) => m.type === "SERVICE_CLICK_EVENT");
  assert.ok(clickEvent, "expected SERVICE_CLICK_EVENT");
  assert.equal(clickEvent.event.linkId, null);
  assert.equal(clickEvent.event.url.length, 2048);
  assert.equal(clickEvent.event.clickCount, 3);
  assert.equal(ctx.notifications[1].id, "mail-view-click-m1");
  assert.ok(ctx.notifications[1].options.message.includes("3 clicks"), ctx.notifications[1].options.message);
});

await acheck("garbage messages are ignored without throwing", async () => {
  const ctx = makeContext();
  await ctx.sandbox.connectLiveSocket();
  const socket = ctx.sockets[0];
  socket.emit("message", { data: JSON.stringify({ type: "ready" }) });
  socket.emit("message", { data: { type: "open", id: "x" } });
  socket.emit("message", { data: "not json" });
  socket.emit("message", { data: JSON.stringify({ type: "open" }) });
  socket.emit("message", { data: JSON.stringify({ type: "mystery", id: "m1" }) });
  assert.equal(ctx.messages.filter((m) => m.type === "SERVICE_OPEN_EVENT").length, 0);
  assert.equal(ctx.notifications.length, 0);
});

await acheck("close: schedules reconnect at current delay, doubles retry, reconnects on timer", async () => {
  const ctx = makeContext();
  await ctx.sandbox.connectLiveSocket();
  const socket = ctx.sockets[0];
  socket.emit("message", { data: JSON.stringify({ type: "ready" }) });
  socket.emit("close");
  assert.equal(ctx.sandbox.liveSocket, null);
  assert.equal(ctx.sandbox.liveConnected, false);
  const timer = onlyTimer(ctx);
  assert.equal(timer.delay, 1500);
  assert.equal(ctx.sandbox.liveRetryMs, 3000);
  timer.cb();
  await flush();
  assert.equal(ctx.sockets.length, 2);
});

await acheck("backoff: delay caps at 30000 and a pending timer blocks duplicates", async () => {
  const ctx = makeContext();
  ctx.sandbox.liveRetryMs = 20000;
  ctx.sandbox.scheduleReconnect("some-key");
  const timer = onlyTimer(ctx);
  assert.equal(timer.delay, 20000);
  assert.equal(ctx.sandbox.liveRetryMs, 30000);
  ctx.sandbox.scheduleReconnect("some-key");
  assert.equal(ctx.timeouts.size, 1);
  assert.equal(ctx.sandbox.liveRetryMs, 30000);
  ctx.sandbox.scheduleReconnect("");
  assert.equal(ctx.timeouts.size, 1);
});

await acheck("stop: closes socket, reports disconnected, stale close event ignored", async () => {
  const ctx = makeContext();
  await ctx.sandbox.connectLiveSocket();
  const socket = ctx.sockets[0];
  socket.readyState = 1;
  socket.emit("message", { data: JSON.stringify({ type: "ready" }) });
  ctx.sandbox.stopLiveSocket();
  assert.deepEqual(socket.closeCalls, [[1000, "Service configuration changed"]]);
  assert.equal(ctx.sandbox.liveSocket, null);
  assert.equal(ctx.sandbox.liveConnected, false);
  socket.emit("close");
  assert.equal(ctx.timeouts.size, 0);
});

await acheck("auth send failure on open closes the socket with no heartbeat", async () => {
  const ctx = makeContext();
  await ctx.sandbox.connectLiveSocket();
  const socket = ctx.sockets[0];
  socket.failSend = true;
  socket.emit("open");
  assert.equal(socket.closeCalls.length, 1);
  assert.equal(ctx.intervals.size, 0);
});

await acheck("bad service URL schedules a reconnect with no socket", async () => {
  const ctx = makeContext();
  ctx.sandbox.readServiceConfig = async () => ({ serviceUrl: "not a url at all", apiToken: "tok" });
  await ctx.sandbox.connectLiveSocket();
  assert.equal(ctx.sockets.length, 0);
  assert.equal(ctx.timeouts.size, 1);
});

await acheck("socket constructor failure schedules a reconnect", async () => {
  const ctx = makeContext();
  ctx.FakeWebSocket.shouldThrow = true;
  await ctx.sandbox.connectLiveSocket();
  assert.equal(ctx.sockets.length, 0);
  assert.equal(ctx.sandbox.liveSocket, null);
  assert.equal(ctx.timeouts.size, 1);
});

await acheck("connection status: repeat state is deduped, each transition sends once", async () => {
  const ctx = makeContext();
  ctx.sandbox.reportConnection(false);
  ctx.sandbox.reportConnection(true);
  ctx.sandbox.reportConnection(true);
  ctx.sandbox.reportConnection(false);
  ctx.sandbox.reportConnection(false);
  const status = ctx.messages.filter((m) => m.type === "SERVICE_CONNECTION_STATUS");
  assert.equal(status.length, 2);
  assert.equal(status[0].connected, true);
  assert.equal(status[1].connected, false);
  assert.equal(ctx.sandbox.liveConnected, false);
});

await acheck("connection status: throwing or rejecting sendMessage does not throw", async () => {
  const ctx = makeContext();
  ctx.sandbox.chrome.runtime.sendMessage = () => { throw new Error("no receiver"); };
  ctx.sandbox.reportConnection(true);
  assert.equal(ctx.sandbox.liveConnected, true);
  ctx.sandbox.chrome.runtime.sendMessage = () => Promise.reject(new Error("no receiver"));
  ctx.sandbox.reportConnection(false);
  assert.equal(ctx.sandbox.liveConnected, false);
  await flush();
});

await acheck("ensureLiveAlarm: creates the one-minute live alarm by name", async () => {
  const ctx = makeContext();
  await ctx.sandbox.ensureLiveAlarm();
  assert.equal(ctx.alarmCreates.length, 1);
  assert.equal(ctx.alarmCreates[0].name, "mail-view-service-live");
  assert.equal(ctx.alarmCreates[0].options.periodInMinutes, 1);
});

await acheck("clearLiveTimers: clears heartbeat and reconnect timers and nulls both handles", async () => {
  const ctx = makeContext();
  ctx.sandbox.liveHeartbeat = ctx.sandbox.setInterval(() => {}, 1000);
  ctx.sandbox.liveReconnectTimer = ctx.sandbox.setTimeout(() => {}, 1000);
  assert.equal(ctx.intervals.size, 1);
  assert.equal(ctx.timeouts.size, 1);
  ctx.sandbox.clearLiveTimers();
  assert.equal(ctx.intervals.size, 0);
  assert.equal(ctx.timeouts.size, 0);
  assert.equal(ctx.sandbox.liveHeartbeat, null);
  assert.equal(ctx.sandbox.liveReconnectTimer, null);
  ctx.sandbox.clearLiveTimers();
  assert.equal(ctx.sandbox.liveHeartbeat, null);
  assert.equal(ctx.sandbox.liveReconnectTimer, null);
});

await acheck("closeCurrentLiveSocket: open socket closes with config-changed reason and state clears", async () => {
  const ctx = makeContext();
  const socket = new ctx.FakeWebSocket("wss://svc.example/api/live");
  socket.readyState = ctx.FakeWebSocket.OPEN;
  ctx.sandbox.liveSocket = socket;
  ctx.sandbox.liveSocketConfigKey = "some-key";
  ctx.sandbox.liveConnected = true;
  ctx.sandbox.liveHeartbeat = ctx.sandbox.setInterval(() => {}, 1000);
  ctx.sandbox.liveReconnectTimer = ctx.sandbox.setTimeout(() => {}, 1000);
  ctx.sandbox.closeCurrentLiveSocket();
  assert.deepEqual(socket.closeCalls, [[1000, "Service configuration changed"]]);
  assert.equal(ctx.sandbox.liveSocket, null);
  assert.equal(ctx.sandbox.liveSocketConfigKey, "");
  assert.equal(ctx.sandbox.liveHeartbeat, null);
  assert.equal(ctx.sandbox.liveReconnectTimer, null);
  assert.equal(ctx.intervals.size, 0);
  assert.equal(ctx.timeouts.size, 0);
  assert.equal(ctx.sandbox.liveConnected, false);
  const status = ctx.messages.filter((m) => m.type === "SERVICE_CONNECTION_STATUS");
  assert.equal(status.length, 1);
  assert.equal(status[0].connected, false);
});

await acheck("closeCurrentLiveSocket: closed socket is not closed again but state still clears", async () => {
  const ctx = makeContext();
  const socket = new ctx.FakeWebSocket("wss://svc.example/api/live");
  socket.readyState = ctx.FakeWebSocket.CLOSED;
  ctx.sandbox.liveSocket = socket;
  ctx.sandbox.liveSocketConfigKey = "some-key";
  ctx.sandbox.liveConnected = true;
  ctx.sandbox.closeCurrentLiveSocket();
  assert.equal(socket.closeCalls.length, 0);
  assert.equal(ctx.sandbox.liveSocket, null);
  assert.equal(ctx.sandbox.liveSocketConfigKey, "");
  assert.equal(ctx.sandbox.liveConnected, false);
});

await acheck("closeCurrentLiveSocket: throwing socket close is swallowed and state still clears", async () => {
  const ctx = makeContext();
  const socket = new ctx.FakeWebSocket("wss://svc.example/api/live");
  socket.readyState = ctx.FakeWebSocket.CONNECTING;
  socket.close = () => { throw new Error("close failed"); };
  ctx.sandbox.liveSocket = socket;
  ctx.sandbox.liveSocketConfigKey = "some-key";
  ctx.sandbox.closeCurrentLiveSocket();
  assert.equal(ctx.sandbox.liveSocket, null);
  assert.equal(ctx.sandbox.liveSocketConfigKey, "");
});

console.log("\n" + passed + " passed, " + failed + " failed");
if (failures.length) {
  console.log("Failures:");
  for (const f of failures) console.log(" - " + f);
}
process.exit(failed ? 1 : 0);
