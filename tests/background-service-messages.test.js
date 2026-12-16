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

// Context 3: real serviceRequest.
const requestSrc = between("async function serviceRequest(path, options = {}, savedConfig = null) {", "\nfunction serializeSentQueue(");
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

console.log("\n" + passed + " passed, " + failed + " failed");
if (failures.length) {
  console.log("Failures:");
  for (const f of failures) console.log(" - " + f);
}
process.exit(failed ? 1 : 0);
