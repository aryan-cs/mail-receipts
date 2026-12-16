import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../extension/background.js", import.meta.url), "utf8");

let passed = 0;
let failed = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log("PASS", name);
  } catch (error) {
    failed += 1;
    failures.push(name + ": " + error.message);
    console.log("FAIL", name, "-", error.message);
  }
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

function between(startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, "missing start marker: " + startMarker);
  const end = src.indexOf(endMarker, start);
  assert.ok(end > start, "missing end marker: " + endMarker);
  return src.slice(start, end);
}

// Context 1: real handleServiceMessage SERVICE_LIST handling.
const listSrc = between("async function handleServiceMessage(message) {", "\nchrome.runtime.onMessage");
const listSandbox = {
  console,
  JSON,
  Math,
  Number,
  String,
  Array,
  Object,
  Map,
  Set,
  URL,
  Date,
  Promise,
  Error,
  // replaced per case
};
vm.createContext(listSandbox);
vm.runInContext(listSrc, listSandbox);

function rows(count, prefix) {
  const out = [];
  for (let i = 0; i < count; i += 1) out.push({ id: prefix + i });
  return out;
}

await acheck("list: two pages merge to 1037 rows in 2 requests", async () => {
  let calls = 0;
  listSandbox.serviceRequest = async (path) => {
    calls += 1;
    const url = new URL(path, "https://service.example");
    const offset = Number(url.searchParams.get("offset"));
    if (offset === 0) return { rows: rows(1000, "a") };
    if (offset === 1000) return { rows: rows(37, "b") };
    return { rows: [] };
  };
  listSandbox.readServiceConfig = async () => ({ serviceUrl: "https://service.example", apiToken: "tok" });
  const result = await listSandbox.handleServiceMessage({ type: "SERVICE_LIST" });
  assert.equal(result.rows.length, 1037);
  assert.equal(calls, 2);
  assert.equal(result.rows[0].id, "a0");
  assert.equal(result.rows[1036].id, "b36");
});

await acheck("list: same page every time dedupes by id and stops at the cap", async () => {
  let calls = 0;
  listSandbox.serviceRequest = async () => {
    calls += 1;
    return { rows: rows(1000, "a") };
  };
  const result = await listSandbox.handleServiceMessage({ type: "SERVICE_LIST" });
  assert.equal(result.rows.length, 1000);
  assert.equal(calls, 20);
});

await acheck("list: short first page stops after one request", async () => {
  let calls = 0;
  listSandbox.serviceRequest = async () => {
    calls += 1;
    return { rows: rows(3, "s") };
  };
  const result = await listSandbox.handleServiceMessage({ type: "SERVICE_LIST" });
  assert.equal(result.rows.length, 3);
  assert.equal(calls, 1);
});

await acheck("list: rows without a string id are never deduped", async () => {
  let calls = 0;
  listSandbox.serviceRequest = async (path) => {
    calls += 1;
    const url = new URL(path, "https://service.example");
    const offset = Number(url.searchParams.get("offset"));
    if (offset === 0) return { rows: rows(1000, "a") };
    const noId = [];
    for (let i = 0; i < 5; i += 1) noId.push({ subject: "noid" });
    return { rows: noId };
  };
  const result = await listSandbox.handleServiceMessage({ type: "SERVICE_LIST" });
  assert.equal(result.rows.length, 1005);
  assert.equal(calls, 2);
});

await acheck("list: unconfigured service throws configure-first", async () => {
  listSandbox.serviceRequest = async () => {
    throw new Error("Configure your tracking service first.");
  };
  await assert.rejects(() => listSandbox.handleServiceMessage({ type: "SERVICE_LIST" }), /Configure your tracking service first/);
});

// More real handleServiceMessage cases: create, settings, detail, best time.
listSandbox.deliverySupported = () => true;
listSandbox.isValidTimeZoneName = (tz) => ["UTC", "America/New_York", "Europe/London"].includes(tz);
listSandbox.isValidLocaleTag = (tag) => /^[a-z]{2}(-[A-Z]{2})?$/.test(tag);
listSandbox.syncLocaleSettings = () => Promise.resolve(null);
listSandbox.analyticsZoneParam = () => "";
listSandbox.readServiceConfig = async () => null;

await acheck("create: sanitizes subject, recipients, links, and returned links", async () => {
  let body = null;
  listSandbox.serviceRequest = async (path, opts) => {
    body = JSON.parse(opts.body);
    return {
      id: "m1",
      pixelUrl: "https://svc.example/p/m1",
      links: [
        { id: "l1", url: "https://a.example", redirectUrl: "https://svc.example/r/l1", extra: "drop" },
        { id: 5, url: "https://bad.example", redirectUrl: "https://svc.example/r/bad" },
        { url: "https://noid.example", redirectUrl: "https://svc.example/r/noid" },
      ],
    };
  };
  const recipients = ["a@example.com", 42, "b".repeat(400)];
  for (let i = 0; i < 105; i += 1) recipients.push("r" + i + "@example.com");
  const links = ["https://ok.example", "x".repeat(3000), 7];
  for (let i = 0; i < 55; i += 1) links.push("https://l" + i + ".example");
  const result = await listSandbox.handleServiceMessage({
    type: "SERVICE_CREATE",
    subject: "S".repeat(1200),
    recipients,
    links,
    clientRequestId: "cid-123",
  });
  assert.equal(body.subject.length, 998);
  assert.equal(body.recipients.length, 100);
  assert.equal(body.recipients[0], "a@example.com");
  assert.equal(body.recipients[1].length, 320);
  assert.equal(body.links.length, 50);
  assert.equal(body.links[0], "https://ok.example");
  assert.equal(body.clientRequestId, "cid-123");
  assert.equal(result.id, "m1");
  assert.equal(result.links.length, 1);
  assert.deepEqual(Object.keys(result.links[0]).sort(), ["id", "redirectUrl", "url"]);
});

await acheck("create: no clientRequestId omits the key from the body", async () => {
  let body = null;
  listSandbox.serviceRequest = async (path, opts) => {
    body = JSON.parse(opts.body);
    return { id: "m2", pixelUrl: "https://svc.example/p/m2", links: [] };
  };
  await listSandbox.handleServiceMessage({
    type: "SERVICE_CREATE",
    subject: "hi",
    recipients: ["a@example.com"],
    links: [],
  });
  assert.ok(!("clientRequestId" in body));
});

await acheck("create: no string recipients throws before any request", async () => {
  let calls = 0;
  listSandbox.serviceRequest = async () => {
    calls += 1;
    return { id: "m3", pixelUrl: "https://svc.example/p/m3" };
  };
  await assert.rejects(
    () => listSandbox.handleServiceMessage({ type: "SERVICE_CREATE", subject: "hi", recipients: [42, null], links: [] }),
    /at least one recipient/
  );
  assert.equal(calls, 0);
});

await acheck("create: missing pixel in payload throws", async () => {
  listSandbox.serviceRequest = async () => ({});
  await assert.rejects(
    () => listSandbox.handleServiceMessage({ type: "SERVICE_CREATE", subject: "hi", recipients: ["a@example.com"], links: [] }),
    /tracking pixel/
  );
});

await acheck("create: local-only service URL throws before any request", async () => {
  let calls = 0;
  listSandbox.deliverySupported = () => false;
  listSandbox.readServiceConfig = async () => ({ serviceUrl: "http://localhost:8799", apiToken: "t" });
  listSandbox.serviceRequest = async () => {
    calls += 1;
    return { id: "m4", pixelUrl: "https://svc.example/p/m4" };
  };
  await assert.rejects(
    () => listSandbox.handleServiceMessage({ type: "SERVICE_CREATE", subject: "hi", recipients: ["a@example.com"], links: [] }),
    /Local services cannot/
  );
  assert.equal(calls, 0);
  listSandbox.deliverySupported = () => true;
  listSandbox.readServiceConfig = async () => null;
});

await acheck("update settings: keeps booleans, trims timezone and locale, drops the rest", async () => {
  let sentPath = null;
  let body = null;
  listSandbox.serviceRequest = async (path, opts) => {
    sentPath = path;
    body = JSON.parse(opts.body);
    return { settings: { globalTrackingEnabled: true, stored: true } };
  };
  const result = await listSandbox.handleServiceMessage({
    type: "SERVICE_UPDATE_SETTINGS",
    settings: {
      globalTrackingEnabled: true,
      reminder24Enabled: false,
      autoTrackEnabled: "yes",
      bogus: true,
      timezone: "  America/New_York  ",
      locale: " en-US ",
    },
  });
  assert.equal(sentPath, "/api/settings");
  assert.equal(body.globalTrackingEnabled, true);
  assert.equal(body.reminder24Enabled, false);
  assert.ok(!("autoTrackEnabled" in body));
  assert.ok(!("bogus" in body));
  assert.equal(body.timezone, "America/New_York");
  assert.equal(body.locale, "en-US");
  assert.equal(result.stored, true);
});

await acheck("update settings: invalid timezone throws before any request", async () => {
  let calls = 0;
  listSandbox.serviceRequest = async () => {
    calls += 1;
    return {};
  };
  await assert.rejects(
    () => listSandbox.handleServiceMessage({ type: "SERVICE_UPDATE_SETTINGS", settings: { timezone: "Mars/Olympus" } }),
    /Invalid timezone/
  );
  assert.equal(calls, 0);
});

await acheck("update settings: invalid locale throws before any request", async () => {
  let calls = 0;
  listSandbox.serviceRequest = async () => {
    calls += 1;
    return {};
  };
  await assert.rejects(
    () => listSandbox.handleServiceMessage({ type: "SERVICE_UPDATE_SETTINGS", settings: { locale: "!!!" } }),
    /Invalid locale/
  );
  assert.equal(calls, 0);
});

await acheck("update settings: empty or all-invalid patch throws", async () => {
  let calls = 0;
  listSandbox.serviceRequest = async () => {
    calls += 1;
    return {};
  };
  await assert.rejects(
    () => listSandbox.handleServiceMessage({ type: "SERVICE_UPDATE_SETTINGS", settings: {} }),
    /No valid settings/
  );
  await assert.rejects(
    () => listSandbox.handleServiceMessage({ type: "SERVICE_UPDATE_SETTINGS", settings: { globalTrackingEnabled: "true" } }),
    /No valid settings/
  );
  assert.equal(calls, 0);
});

await acheck("update settings: payload without settings returns the sent patch", async () => {
  listSandbox.serviceRequest = async () => ({});
  const result = await listSandbox.handleServiceMessage({
    type: "SERVICE_UPDATE_SETTINGS",
    settings: { timezone: "Europe/London" },
  });
  assert.equal(result.timezone, "Europe/London");
  assert.equal(Object.keys(result).length, 1);
});

await acheck("get settings: returns stored settings object", async () => {
  listSandbox.serviceRequest = async () => ({ settings: { globalTrackingEnabled: false } });
  const result = await listSandbox.handleServiceMessage({ type: "SERVICE_GET_SETTINGS" });
  assert.equal(result.globalTrackingEnabled, false);
});

await acheck("get settings: missing settings returns empty object", async () => {
  listSandbox.serviceRequest = async () => ({});
  const result = await listSandbox.handleServiceMessage({ type: "SERVICE_GET_SETTINGS" });
  assert.equal(Object.keys(result).length, 0);
});

await acheck("sync locale: null sync result falls back to detected locale settings", async () => {
  let fallbackCalls = 0;
  let seenArgs = null;
  listSandbox.syncLocaleSettings = async (force, explicit) => {
    seenArgs = { force, explicit };
    return null;
  };
  listSandbox.detectedLocaleSettings = (explicit) => {
    fallbackCalls += 1;
    return { locale: explicit.locale, timezone: explicit.timezone };
  };
  const message = { type: "SERVICE_SYNC_LOCALE", locale: "en-US", timezone: "America/New_York" };
  const result = await listSandbox.handleServiceMessage(message);
  assert.equal(seenArgs.force, true);
  assert.equal(seenArgs.explicit, message);
  assert.equal(fallbackCalls, 1);
  assert.equal(result.locale, "en-US");
  assert.equal(result.timezone, "America/New_York");
});

await acheck("sync locale: detected sync result is returned without fallback", async () => {
  let fallbackCalls = 0;
  listSandbox.syncLocaleSettings = async () => ({ locale: "de-DE", timezone: "Europe/Berlin" });
  listSandbox.detectedLocaleSettings = () => {
    fallbackCalls += 1;
    return { locale: "fr-FR", timezone: "Europe/Paris" };
  };
  const result = await listSandbox.handleServiceMessage({ type: "SERVICE_SYNC_LOCALE" });
  assert.equal(fallbackCalls, 0);
  assert.equal(result.locale, "de-DE");
  assert.equal(result.timezone, "Europe/Berlin");
});

await acheck("get config: delegates to safeConfigStatus and returns its result", async () => {
  let calls = 0;
  listSandbox.safeConfigStatus = async () => {
    calls += 1;
    return { configured: true, serviceUrl: "https://example.test" };
  };
  const result = await listSandbox.handleServiceMessage({ type: "SERVICE_GET_CONFIG" });
  assert.equal(calls, 1);
  assert.equal(result.configured, true);
  assert.equal(result.serviceUrl, "https://example.test");
});

await acheck("configure: delegates to configureService with the same message", async () => {
  let seen = null;
  listSandbox.configureService = async (message) => {
    seen = message;
    return { configured: true };
  };
  const message = { type: "SERVICE_CONFIGURE", serviceUrl: "https://example.test", token: "tok" };
  const result = await listSandbox.handleServiceMessage(message);
  assert.equal(seen, message);
  assert.equal(result.configured, true);
});

await acheck("detail and links: missing id throws without any request", async () => {
  let calls = 0;
  listSandbox.serviceRequest = async () => {
    calls += 1;
    return {};
  };
  await assert.rejects(() => listSandbox.handleServiceMessage({ type: "SERVICE_DETAIL" }), /Missing tracking record id/);
  await assert.rejects(() => listSandbox.handleServiceMessage({ type: "SERVICE_LINKS", id: "" }), /Missing tracking record id/);
  assert.equal(calls, 0);
});

await acheck("sent: missing or invalid id throws without queueing", async () => {
  let calls = 0;
  listSandbox.queueSentMark = async () => {
    calls += 1;
    return {};
  };
  await assert.rejects(() => listSandbox.handleServiceMessage({ type: "SERVICE_SENT" }), /Missing tracking record id/);
  await assert.rejects(() => listSandbox.handleServiceMessage({ type: "SERVICE_SENT", id: "" }), /Missing tracking record id/);
  await assert.rejects(() => listSandbox.handleServiceMessage({ type: "SERVICE_SENT", id: 42 }), /Missing tracking record id/);
  assert.equal(calls, 0);
});

await acheck("sent: valid id delegates to queueSentMark and returns its result", async () => {
  let seen = null;
  listSandbox.queueSentMark = async (message) => {
    seen = message;
    return { queued: true, id: message.id };
  };
  const message = { type: "SERVICE_SENT", id: "rec-123" };
  const result = await listSandbox.handleServiceMessage(message);
  assert.equal(seen, message);
  assert.equal(result.queued, true);
  assert.equal(result.id, "rec-123");
});

await acheck("best time: clamps offset, sanitizes suggestions, caps at five", async () => {
  let seenPath = null;
  const suggestions = [];
  for (let i = 0; i < 7; i += 1) suggestions.push({ date: "2026-12-2" + i, hour: 25, minute: 15, weekday: 3, opens: 4, source: "history", label: "L" + i });
  suggestions.push({ date: 5, hour: 9 });
  listSandbox.serviceRequest = async (path) => {
    seenPath = path;
    return { source: "history", sampleSize: "x", suggestions };
  };
  const result = await listSandbox.handleServiceMessage({ type: "SERVICE_BEST_TIME", utcOffsetMinutes: 9999 });
  assert.ok(seenPath.startsWith("/api/analytics/best-time?utcOffsetMinutes=840"), seenPath);
  assert.equal(result.source, "history");
  assert.equal(result.sampleSize, 0);
  assert.equal(result.suggestions.length, 5);
  assert.equal(result.suggestions[0].hour, 23);
  assert.equal(result.suggestions[0].minute, 15);
});

await acheck("best time: unknown source falls back and non-numeric offset becomes zero", async () => {
  let seenPath = null;
  listSandbox.serviceRequest = async (path) => {
    seenPath = path;
    return { source: "other", sampleSize: 12, suggestions: [] };
  };
  const result = await listSandbox.handleServiceMessage({ type: "SERVICE_BEST_TIME", utcOffsetMinutes: "abc" });
  assert.ok(seenPath.startsWith("/api/analytics/best-time?utcOffsetMinutes=0"), seenPath);
  assert.equal(result.source, "fallback");
  assert.equal(result.sampleSize, 12);
});

await acheck("links: returns stored links as-is and empty array for non-array payload", async () => {
  listSandbox.serviceRequest = async () => ({ links: [{ id: "l1" }, { id: "l2" }] });
  const first = await listSandbox.handleServiceMessage({ type: "SERVICE_LINKS", id: "m1" });
  assert.equal(first.links.length, 2);
  assert.equal(first.links[1].id, "l2");
  listSandbox.serviceRequest = async () => ({ links: "nope" });
  const second = await listSandbox.handleServiceMessage({ type: "SERVICE_LINKS", id: "m1" });
  assert.equal(second.links.length, 0);
});

await acheck("calendar: clamps offset and only passes a well-formed date", async () => {
  const seen = [];
  listSandbox.serviceRequest = async (path) => {
    seen.push(path);
    return { source: "fallback", sampleSize: 3, days: [], suggestions: [], bestCombos: [], byWeekday: [], byHour: [] };
  };
  await listSandbox.handleServiceMessage({ type: "SERVICE_BEST_TIME_CALENDAR", utcOffsetMinutes: 9999, date: "2026-12-20" });
  assert.ok(seen[0].startsWith("/api/analytics/best-time-calendar?utcOffsetMinutes=840"), seen[0]);
  assert.ok(seen[0].includes("&date=2026-12-20"), seen[0]);
  await listSandbox.handleServiceMessage({ type: "SERVICE_BEST_TIME_CALENDAR", utcOffsetMinutes: -9999, date: "2026/12/20" });
  assert.ok(seen[1].startsWith("/api/analytics/best-time-calendar?utcOffsetMinutes=-720"), seen[1]);
  assert.ok(!seen[1].includes("&date="), seen[1]);
  const result = await listSandbox.handleServiceMessage({ type: "SERVICE_BEST_TIME_CALENDAR", utcOffsetMinutes: "abc", date: 42 });
  assert.ok(seen[2].startsWith("/api/analytics/best-time-calendar?utcOffsetMinutes=0"), seen[2]);
  assert.ok(!seen[2].includes("&date="), seen[2]);
  assert.equal(result.utcOffsetMinutes, 0);
});

await acheck("calendar: maps days with clamped hourly arrays and caps at seven", async () => {
  const hourArr = [0, -3, 2.9, 20000, "x", "7"];
  const days = [];
  for (let i = 0; i < 9; i += 1) {
    days.push({
      date: "2026-12-1" + i,
      weekday: i === 0 ? 2 : "x",
      sentCount: i === 0 ? 5.8 : null,
      scheduledCount: -2,
      openCount: "4",
      sentByHour: hourArr,
      scheduledByHour: undefined,
      opensByHour: [1, 2],
    });
  }
  days.push({ date: 99, sentCount: 3 });
  listSandbox.serviceRequest = async () => ({ source: "history", sampleSize: 9, weekStart: "2026-12-14", days, suggestions: [], bestCombos: [], byWeekday: [1], byHour: [2] });
  const result = await listSandbox.handleServiceMessage({ type: "SERVICE_BEST_TIME_CALENDAR", utcOffsetMinutes: 0 });
  assert.equal(result.days.length, 7);
  assert.equal(result.source, "history");
  assert.equal(result.sampleSize, 9);
  assert.equal(result.weekStart, "2026-12-14");
  const first = result.days[0];
  assert.equal(first.weekday, 2);
  assert.equal(first.sentCount, 5);
  assert.equal(first.scheduledCount, 0);
  assert.equal(first.openCount, 4);
  assert.equal(first.sentByHour.length, 24);
  assert.equal(first.sentByHour[0], 0);
  assert.equal(first.sentByHour[1], 0);
  assert.equal(first.sentByHour[2], 2);
  assert.equal(first.sentByHour[3], 9999);
  assert.equal(first.sentByHour[4], 0);
  assert.equal(first.sentByHour[5], 7);
  assert.equal(first.scheduledByHour.length, 24);
  assert.equal(first.scheduledByHour[3], 0);
  assert.equal(first.opensByHour[0], 1);
  assert.equal(first.opensByHour[2], 0);
  assert.equal(result.days[1].weekday, null);
  assert.equal(result.days[1].sentCount, 0);
  assert.deepEqual(Array.from(result.byWeekday), [1]);
});

await acheck("calendar: suggestions sanitize like best time and combos map payload bestCombos", async () => {
  const suggestions = [];
  for (let i = 0; i < 8; i += 1) suggestions.push({ date: "2026-12-2" + i, hour: -4, minute: "x", weekday: "y", opens: "z", source: "other", label: 9 });
  listSandbox.serviceRequest = async () => ({
    source: "other",
    sampleSize: "nope",
    days: [],
    suggestions,
    bestCombos: [
      { weekday: 4, hour: 30, opens: 3.7 },
      { weekday: "x", hour: -1, opens: -2 },
    ],
    byWeekday: "nope",
    byHour: null,
  });
  const result = await listSandbox.handleServiceMessage({ type: "SERVICE_BEST_TIME_CALENDAR", utcOffsetMinutes: 60 });
  assert.equal(result.source, "fallback");
  assert.equal(result.sampleSize, 0);
  assert.equal(result.utcOffsetMinutes, 60);
  assert.equal(result.weekStart, "");
  assert.equal(result.suggestions.length, 5);
  assert.equal(result.suggestions[0].hour, 0);
  assert.equal(result.suggestions[0].minute, 0);
  assert.equal(result.suggestions[0].weekday, null);
  assert.equal(result.suggestions[0].opens, null);
  assert.equal(result.bestCombos.length, 0);
  assert.equal(result.combos.length, 2);
  assert.equal(result.combos[0].hour, 23);
  assert.equal(result.combos[0].opens, 3);
  assert.equal(result.combos[1].weekday, 0);
  assert.equal(result.combos[1].opens, 0);
  assert.equal(result.byWeekday.length, 0);
  assert.equal(result.byHour.length, 0);
});

// Context 2: real normalizeServiceUrl + isLocalHttp + configureService.
const configureSrc =
  between("function normalizeServiceUrl(value) {", "\nasync function readServiceConfig()") +
  between("async function configureService(message) {", "\nasync function handleServiceMessage(");
const configureSandbox = {
  console,
  JSON,
  Math,
  Number,
  String,
  Array,
  Object,
  Map,
  Set,
  URL,
  Promise,
  Error,
  URLSearchParams,
};
vm.createContext(configureSandbox);
vm.runInContext("var liveRetryMs = 1500; const LIVE_RETRY_BASE_MS = 1500; const SERVICE_CONFIG_KEY = \"serviceConfig\";\n" + configureSrc, configureSandbox);

function configureHarness(overrides) {
  const calls = { permission: 0, request: 0, set: [], sync: 0, seenOpts: null };
  configureSandbox.readServiceConfig = async () => overrides.existing;
  configureSandbox.hasServicePermission = async () => {
    calls.permission += 1;
    return overrides.permission;
  };
  configureSandbox.serviceRequest = async (path, opts, savedConfig) => {
    calls.request += 1;
    calls.savedConfig = savedConfig;
    calls.seenOpts = opts;
    if (overrides.requestThrows) throw overrides.requestThrows;
    return { ok: true };
  };
  configureSandbox.chrome = {
    storage: {
      local: {
        set: async (value) => {
          calls.set.push(value);
        },
      },
    },
  };
  configureSandbox.stopLiveSocket = () => {
    calls.stopped = (calls.stopped || 0) + 1;
  };
  configureSandbox.connectLiveSocket = () => {
    calls.connected = (calls.connected || 0) + 1;
  };
  configureSandbox.syncLocaleSettings = async () => {
    calls.sync += 1;
  };
  configureSandbox.safeConfigStatus = (cfg) => ({ marker: "status", cfg });
  return calls;
}

await acheck("configure: new URL with blank token throws before permission or save", async () => {
  const calls = configureHarness({ existing: null, permission: true });
  await assert.rejects(
    () => configureSandbox.configureService({ serviceUrl: "https://svc.example", apiToken: "" }),
    /API token/i
  );
  assert.equal(calls.permission, 0);
  assert.equal(calls.set.length, 0);
});

await acheck("configure: same URL with blank token keeps the existing token", async () => {
  const calls = configureHarness({
    existing: { serviceUrl: "https://svc.example", apiToken: "old-token" },
    permission: true,
  });
  await configureSandbox.configureService({ serviceUrl: "https://svc.example/", apiToken: "   " });
  assert.equal(calls.set.length, 1);
  assert.equal(calls.set[0].serviceConfig.apiToken, "old-token");
});

await acheck("configure: same URL with a padded token rotates it trimmed", async () => {
  const calls = configureHarness({
    existing: { serviceUrl: "https://svc.example", apiToken: "old-token" },
    permission: true,
  });
  await configureSandbox.configureService({ serviceUrl: "https://svc.example", apiToken: "  new-token  " });
  assert.equal(calls.set[0].serviceConfig.apiToken, "new-token");
});

await acheck("configure: permission denied throws before validating or saving", async () => {
  const calls = configureHarness({
    existing: { serviceUrl: "https://svc.example", apiToken: "tok" },
    permission: false,
  });
  await assert.rejects(
    () => configureSandbox.configureService({ serviceUrl: "https://svc.example", apiToken: "tok" }),
    /permission/i
  );
  assert.equal(calls.request, 0);
  assert.equal(calls.set.length, 0);
});

await acheck("configure: failed validation propagates and storage is never set", async () => {
  const failure = new Error("Unauthorized");
  failure.status = 401;
  const calls = configureHarness({
    existing: { serviceUrl: "https://svc.example", apiToken: "tok" },
    permission: true,
    requestThrows: failure,
  });
  await assert.rejects(
    () => configureSandbox.configureService({ serviceUrl: "https://svc.example", apiToken: "tok" }),
    /Unauthorized/
  );
  assert.equal(calls.set.length, 0);
});

await acheck("configure: success resets retry, restarts socket, syncs locale, returns status", async () => {
  configureSandbox.liveRetryMs = 9999;
  const calls = configureHarness({
    existing: { serviceUrl: "https://svc.example", apiToken: "tok" },
    permission: true,
  });
  const result = await configureSandbox.configureService({ serviceUrl: "https://svc.example", apiToken: "tok" });
  assert.equal(configureSandbox.liveRetryMs, 1500);
  assert.equal(calls.stopped, 1);
  assert.equal(calls.connected, 1);
  assert.equal(calls.sync, 1);
  assert.equal(result.marker, "status");
  assert.equal(calls.seenOpts && calls.seenOpts.method, "GET");
});

// Context 3: real serviceRequest, plus the real URL helpers it now uses
// to normalize the base URL before joining the request path.
const requestSrc =
  between("function normalizeServiceUrl(value) {", "\nasync function readServiceConfig()") +
  between("async function serviceRequest(path, options = {}, savedConfig = null) {", "\nfunction serializeSentQueue(");
const requestSandbox = {
  console,
  JSON,
  Math,
  Number,
  String,
  Array,
  Object,
  Map,
  Set,
  URL,
  Promise,
  Error,
  Headers,
  AbortSignal,
};
vm.createContext(requestSandbox);
vm.runInContext(requestSrc, requestSandbox);

function requestHarness(overrides) {
  const seen = { fetchOpts: null, fetchUrl: null };
  requestSandbox.readServiceConfig = async () => overrides.config;
  requestSandbox.hasServicePermission = async () => overrides.permission;
  requestSandbox.fetch = async (url, opts) => {
    seen.fetchUrl = url;
    seen.fetchOpts = opts;
    if (overrides.fetchThrows) throw overrides.fetchThrows;
    return overrides.response;
  };
  return seen;
}

const configured = { serviceUrl: "https://svc.example", apiToken: "secret-token" };

await acheck("request: missing config throws configure-first", async () => {
  requestHarness({ config: null, permission: true, response: { ok: true, status: 200, text: async () => "{}" } });
  await assert.rejects(() => requestSandbox.serviceRequest("/api/settings"), /Configure your tracking service first/);
});

await acheck("request: permission false throws grant message", async () => {
  requestHarness({ config: configured, permission: false, response: { ok: true, status: 200, text: async () => "{}" } });
  await assert.rejects(() => requestSandbox.serviceRequest("/api/settings"), /permission/i);
});

await acheck("request: fetch rejection throws could-not-reach", async () => {
  requestHarness({ config: configured, permission: true, fetchThrows: new Error("network down") });
  await assert.rejects(() => requestSandbox.serviceRequest("/api/settings"), /Could not reach/);
});

await acheck("request: ok with invalid JSON throws invalid response", async () => {
  requestHarness({
    config: configured,
    permission: true,
    response: { ok: true, status: 200, text: async () => "not json" },
  });
  await assert.rejects(() => requestSandbox.serviceRequest("/api/settings"), /invalid response/i);
});

await acheck("request: error payload detail is sliced to 240 and carries status", async () => {
  const longError = "E" + "x".repeat(500);
  requestHarness({
    config: configured,
    permission: true,
    response: { ok: false, status: 403, text: async () => JSON.stringify({ error: longError }) },
  });
  let captured = null;
  try {
    await requestSandbox.serviceRequest("/api/settings");
  } catch (error) {
    captured = error;
  }
  assert.ok(captured, "expected a thrown error");
  assert.equal(captured.message.length, 240);
  assert.equal(captured.status, 403);
});

await acheck("request: non-JSON error text falls back to status message", async () => {
  requestHarness({
    config: configured,
    permission: true,
    response: { ok: false, status: 503, text: async () => "upstream exploded" },
  });
  let captured = null;
  try {
    await requestSandbox.serviceRequest("/api/settings");
  } catch (error) {
    captured = error;
  }
  assert.ok(captured, "expected a thrown error");
  assert.equal(captured.message, "Service request failed (503).");
  assert.equal(captured.status, 503);
});

await acheck("request: ok JSON returns payload", async () => {
  requestHarness({
    config: configured,
    permission: true,
    response: { ok: true, status: 200, text: async () => JSON.stringify({ hello: "world" }) },
  });
  const payload = await requestSandbox.serviceRequest("/api/settings");
  assert.deepEqual(payload, { hello: "world" });
});

await acheck("request: ok empty text returns empty object", async () => {
  requestHarness({
    config: configured,
    permission: true,
    response: { ok: true, status: 204, text: async () => "" },
  });
  const payload = await requestSandbox.serviceRequest("/api/settings");
  assert.equal(Object.keys(payload).length, 0);
});

await acheck("request: ok whitespace-only text throws invalid response", async () => {
  requestHarness({
    config: configured,
    permission: true,
    response: { ok: true, status: 200, text: async () => "   " },
  });
  await assert.rejects(() => requestSandbox.serviceRequest("/api/settings"), /invalid response/i);
});

await acheck("request: headers carry auth, omit credentials, error redirect, content type only with body", async () => {
  const seen = requestHarness({
    config: configured,
    permission: true,
    response: { ok: true, status: 200, text: async () => "{}" },
  });
  await requestSandbox.serviceRequest("/api/messages", { method: "POST", body: JSON.stringify({ a: 1 }) });
  const opts = seen.fetchOpts;
  assert.equal(opts.credentials, "omit");
  assert.equal(opts.redirect, "error");
  assert.equal(opts.headers.get("Authorization"), "Bearer secret-token");
  assert.equal(opts.headers.get("Content-Type"), "application/json");
  assert.equal(opts.method, "POST");
  await requestSandbox.serviceRequest("/api/settings");
  assert.equal(seen.fetchOpts.headers.get("Content-Type"), null);
});

await acheck("request: trailing slash in saved config joins to a single-slash path", async () => {
  const seen = requestHarness({
    config: { serviceUrl: "https://svc.example/", apiToken: "secret-token" },
    permission: true,
    response: { ok: true, status: 200, text: async () => "{}" },
  });
  await requestSandbox.serviceRequest("/api/settings");
  assert.equal(seen.fetchUrl, "https://svc.example/api/settings");
});

// Context 4: real readServiceConfig over stubbed storage.
const configSrc =
  between("function normalizeServiceUrl(value) {", "\nasync function readServiceConfig()") +
  between("async function readServiceConfig() {", "\nasync function hasServicePermission(");
const configSandbox = {
  console,
  JSON,
  Math,
  Number,
  String,
  Array,
  Object,
  Map,
  Set,
  URL,
  Promise,
  Error,
};
vm.createContext(configSandbox);
vm.runInContext('const SERVICE_CONFIG_KEY = "serviceConfig";\n' + configSrc, configSandbox);

function configHarness(stored) {
  const calls = { set: 0 };
  configSandbox.chrome = {
    storage: {
      local: {
        get: async () => stored,
        set: async () => { calls.set += 1; },
      },
    },
  };
  return calls;
}

await acheck("readconfig: trailing slash stored URL returns normalized origin, storage untouched", async () => {
  const calls = configHarness({ serviceConfig: { serviceUrl: "https://svc.example/", apiToken: "tok" } });
  const config = await configSandbox.readServiceConfig();
  assert.equal(config.serviceUrl, "https://svc.example");
  assert.equal(config.apiToken, "tok");
  assert.equal(calls.set, 0);
});

await acheck("readconfig: uppercase scheme and host normalize to origin", async () => {
  configHarness({ serviceConfig: { serviceUrl: "HTTPS://SVC.EXAMPLE/", apiToken: "tok" } });
  const config = await configSandbox.readServiceConfig();
  assert.equal(config.serviceUrl, "https://svc.example");
});

await acheck("readconfig: malformed stored URL reads as unconfigured", async () => {
  configHarness({ serviceConfig: { serviceUrl: "not a url at all", apiToken: "tok" } });
  assert.equal(await configSandbox.readServiceConfig(), null);
});

await acheck("readconfig: non-string token reads as unconfigured", async () => {
  configHarness({ serviceConfig: { serviceUrl: "https://svc.example", apiToken: 42 } });
  assert.equal(await configSandbox.readServiceConfig(), null);
});

console.log("\n" + passed + " passed, " + failed + " failed");
if (failures.length) {
  console.log("Failures:");
  for (const f of failures) console.log(" - " + f);
}
process.exit(failed ? 1 : 0);
