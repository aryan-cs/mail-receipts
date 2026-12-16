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

const start = src.indexOf("function isValidTimeZoneName(value) {");
assert.ok(start >= 0, "missing isValidTimeZoneName");
const end = src.indexOf("\nasync function serviceRequest(", start);
assert.ok(end > start, "missing serviceRequest");
const localeSrc = src.slice(start, end);

function makeContext() {
  const requests = [];
  const sandbox = {
    console,
    JSON,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Promise,
    Error,
    Intl,
    readServiceConfig: async () => ({ serviceUrl: "https://svc.example", apiToken: "tok" }),
    hasServicePermission: async () => true,
    serviceRequest: async (path, opts) => {
      requests.push({ path, opts });
      return { settings: {} };
    },
  };
  vm.createContext(sandbox);
  vm.runInContext('var lastSyncedLocaleKey = "";\n' + localeSrc, sandbox);
  return { sandbox, requests };
}

await acheck("detected: explicit valid locale and timezone win", async () => {
  const { sandbox } = makeContext();
  const detected = sandbox.detectedLocaleSettings({ locale: "fr-FR", timezone: "Europe/London" });
  assert.equal(detected.locale, "fr-FR");
  assert.equal(detected.timezone, "Europe/London");
});

await acheck("detected: explicit values are trimmed", async () => {
  const { sandbox } = makeContext();
  const detected = sandbox.detectedLocaleSettings({ locale: "  de-DE ", timezone: " UTC " });
  assert.equal(detected.locale, "de-DE");
  assert.equal(detected.timezone, "UTC");
});

await acheck("detected: invalid explicit values fall back to Intl detection", async () => {
  const { sandbox } = makeContext();
  const detected = sandbox.detectedLocaleSettings({ locale: "!!!", timezone: "Mars/Olympus" });
  assert.ok(detected.locale.length > 0);
  assert.ok(detected.timezone.length > 0);
  assert.equal(sandbox.isValidLocaleTag(detected.locale), true);
  assert.equal(sandbox.isValidTimeZoneName(detected.timezone), true);
});

await acheck("detected: non-object explicit falls back to Intl detection", async () => {
  const { sandbox } = makeContext();
  const detected = sandbox.detectedLocaleSettings("fr-FR");
  assert.ok(detected.locale.length > 0);
  assert.ok(detected.timezone.length > 0);
});

await acheck("sync: no config returns detected without any request", async () => {
  const { sandbox, requests } = makeContext();
  sandbox.readServiceConfig = async () => null;
  const detected = await sandbox.syncLocaleSettings(false, { locale: "en-US", timezone: "UTC" });
  assert.equal(detected.locale, "en-US");
  assert.equal(detected.timezone, "UTC");
  assert.equal(requests.length, 0);
  assert.equal(sandbox.lastSyncedLocaleKey, "");
});

await acheck("sync: config without a token returns detected without any request", async () => {
  const { sandbox, requests } = makeContext();
  sandbox.readServiceConfig = async () => ({ serviceUrl: "https://svc.example" });
  const detected = await sandbox.syncLocaleSettings(false, { locale: "en-US", timezone: "UTC" });
  assert.equal(detected.timezone, "UTC");
  assert.equal(requests.length, 0);
});

await acheck("sync: denied permission returns detected without any request", async () => {
  const { sandbox, requests } = makeContext();
  sandbox.hasServicePermission = async () => false;
  const detected = await sandbox.syncLocaleSettings(false, { locale: "en-US", timezone: "UTC" });
  assert.equal(detected.locale, "en-US");
  assert.equal(requests.length, 0);
  assert.equal(sandbox.lastSyncedLocaleKey, "");
});

await acheck("sync: happy path puts locale and timezone and records the key", async () => {
  const { sandbox, requests } = makeContext();
  const detected = await sandbox.syncLocaleSettings(false, { locale: "en-GB", timezone: "Europe/London" });
  assert.equal(detected.locale, "en-GB");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, "/api/settings");
  assert.equal(requests[0].opts.method, "PUT");
  const body = JSON.parse(requests[0].opts.body);
  assert.equal(body.locale, "en-GB");
  assert.equal(body.timezone, "Europe/London");
  assert.equal(sandbox.lastSyncedLocaleKey, "en-GB\nEurope/London");
});

await acheck("sync: same values dedupe, force bypasses, changed values resend", async () => {
  const { sandbox, requests } = makeContext();
  await sandbox.syncLocaleSettings(false, { locale: "en-GB", timezone: "Europe/London" });
  assert.equal(requests.length, 1);
  await sandbox.syncLocaleSettings(false, { locale: "en-GB", timezone: "Europe/London" });
  assert.equal(requests.length, 1);
  await sandbox.syncLocaleSettings(true, { locale: "en-GB", timezone: "Europe/London" });
  assert.equal(requests.length, 2);
  await sandbox.syncLocaleSettings(false, { locale: "en-US", timezone: "UTC" });
  assert.equal(requests.length, 3);
  assert.equal(sandbox.lastSyncedLocaleKey, "en-US\nUTC");
});

await acheck("sync: request failure returns null, keeps the old key, and retries next time", async () => {
  const { sandbox, requests } = makeContext();
  await sandbox.syncLocaleSettings(false, { locale: "en-US", timezone: "UTC" });
  assert.equal(sandbox.lastSyncedLocaleKey, "en-US\nUTC");
  sandbox.serviceRequest = async () => {
    throw new Error("service down");
  };
  const failedResult = await sandbox.syncLocaleSettings(false, { locale: "ja-JP", timezone: "Asia/Tokyo" });
  assert.equal(failedResult, null);
  assert.equal(sandbox.lastSyncedLocaleKey, "en-US\nUTC");
  sandbox.serviceRequest = async (path, opts) => {
    requests.push({ path, opts });
    return { settings: {} };
  };
  const retried = await sandbox.syncLocaleSettings(false, { locale: "ja-JP", timezone: "Asia/Tokyo" });
  assert.equal(retried.locale, "ja-JP");
  assert.equal(sandbox.lastSyncedLocaleKey, "ja-JP\nAsia/Tokyo");
});

await acheck("sync: invalid explicit values fall back to detected Intl values in the patch", async () => {
  const { sandbox, requests } = makeContext();
  await sandbox.syncLocaleSettings(true, { locale: "!!!", timezone: "Mars/Olympus" });
  assert.equal(requests.length, 1);
  const body = JSON.parse(requests[0].opts.body);
  assert.ok(body.locale.length > 0 && body.locale !== "!!!");
  assert.ok(body.timezone.length > 0 && body.timezone !== "Mars/Olympus");
  assert.equal(sandbox.isValidLocaleTag(body.locale), true);
  assert.equal(sandbox.isValidTimeZoneName(body.timezone), true);
});

console.log("\n" + passed + " passed, " + failed + " failed");
if (failures.length) {
  console.log("Failures:");
  for (const f of failures) console.log(" - " + f);
}
process.exit(failed ? 1 : 0);
