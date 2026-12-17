// Fixture evidence only: extracts the real sidepanel helper/render code from
// extension/sidepanel.js (isGmailUrl through updateSetting) and runs it in a
// vm context with a minimal fake DOM plus stubbed chrome messaging. Covers
// URL checks, label/status mapping, filtering, settings application, service
// request errors, row/detail rendering, and generation guards. This is not a
// real Gmail or live service check.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../extension/sidepanel.js", import.meta.url), "utf8");
const start = src.indexOf("function isGmailUrl(url) {");
const end = src.indexOf("\nelements.refreshButton.addEventListener('click', refreshAll);");
assert.ok(start >= 0 && end > start, "sidepanel extraction markers missing");
const bodySrc = src.slice(start, end);

class FakeNode {
  constructor(tag) {
    this.tagName = String(tag || "").toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.className = "";
    this._text = "";
    this.hidden = false;
    this.title = "";
    this.type = "";
    this.listeners = {};
    this.checked = false;
    this.disabled = false;
    this.value = "";
    this.open = false;
    this.focusCalls = 0;
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, force) => { if (force === undefined ? !classes.has(c) : force) classes.add(c); else classes.delete(c); },
      contains: (c) => classes.has(c),
    };
  }
  focus() { this.focusCalls += 1; }
  append(...nodes) {
    for (const n of nodes) {
      if (!n) continue;
      if (n.isFragment) { this.children.push(...n.children); n.children = []; }
      else this.children.push(n);
    }
  }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; }
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
  replaceChildren(...nodes) { this.children = []; this._text = ""; this.append(...nodes); }
  get childElementCount() { return this.children.length; }
}

function makeFragment() {
  return {
    isFragment: true,
    children: [],
    append(...nodes) { this.children.push(...nodes); },
  };
}

const fakeDocument = {
  createElement: (tag) => new FakeNode(tag),
  createElementNS: (_ns, tag) => new FakeNode(tag),
  createDocumentFragment: () => makeFragment(),
};

function el(extra) {
  const n = new FakeNode("div");
  if (extra) Object.assign(n, extra);
  return n;
}

const elements = {
  connectionText: el(), connectionIndicator: el(),
  summary: el(), filters: el(), rowCount: el(), messageList: el(),
  lastUpdated: el(), scopeLabel: el(), overviewDescription: el(),
  sectionDescription: el(), emptyState: el(), emptyTitle: el(),
  emptyDescription: el(), openedCount: el(), waitingCount: el(), visibleCount: el(),
  serviceState: el(), serviceDeliveryWarning: el(), serviceConfigMessage: el(),
  serviceUrl: el({ value: "" }), serviceTokenHint: el(),
  serviceStats: el(), svcTotalCount: el(), svcOpenedCount: el(),
  svcClickedCount: el(), svcUnopenedCount: el(),
  serviceMessageList: el(), serviceEmptyState: el(), serviceEmptyTitle: el(),
  serviceEmptyDescription: el(), serviceListDescription: el(),
  globalTrackingToggle: el(), linkTrackingToggle: el(), autoTrackToggle: el(),
  reminder24Toggle: el(), reminder48Toggle: el(), reminder72Toggle: el(),
  trackingPrefsMessage: el(),
  refreshButton: el(), serviceSettings: el(), serviceRefreshButton: el(),
  saveServiceButton: el(), serviceToken: el({ value: "" }), serviceConfigForm: el(),
  serviceDescription: el(),
};

const toggleEls = [
  elements.globalTrackingToggle, elements.linkTrackingToggle, elements.autoTrackToggle,
  elements.reminder24Toggle, elements.reminder48Toggle, elements.reminder72Toggle,
];

const state = {
  snapshot: null, filter: "all", serviceConfig: null, serviceRows: [],
  serviceDetails: {}, settingsLoaded: false, settingsGeneration: 0,
  serviceFilter: "all", serviceSearchText: "",
  generation: 0, serviceGeneration: 0, activeTabId: null,
};

let sendBehavior = async () => ({ ok: true, data: {} });
const sentMessages = [];
let permissionResult = true;
const permissionRequests = [];
let tabQueryResult = [];
let tabSendBehavior = async () => { throw new Error("no content script"); };
const chrome = {
  runtime: {
    sendMessage: (msg) => { sentMessages.push(msg); return sendBehavior(msg); },
  },
  permissions: {
    request: async (perms) => { permissionRequests.push(perms); return permissionResult; },
  },
  tabs: {
    query: async () => tabQueryResult,
    sendMessage: async () => tabSendBehavior(),
  },
};

const sandbox = { URL, chrome, document: fakeDocument, elements, state, console, setTimeout, clearTimeout };
vm.createContext(sandbox);
vm.runInContext(bodySrc, sandbox, { filename: "sidepanel-extract.js" });
const realServiceRequest = sandbox.serviceRequest;
const realLoadServiceRows = sandbox.loadServiceRows;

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

function flush() { return new Promise((r) => setTimeout(r, 0)).then(() => new Promise((r) => setTimeout(r, 0))); }

function findAll(node, pred, out = []) {
  if (!node || typeof node !== "object") return out;
  if (pred(node)) out.push(node);
  for (const c of node.children || []) findAll(c, pred, out);
  return out;
}
function byClass(node, cls) {
  return findAll(node, (n) => typeof n.className === "string" && n.className.split(" ").includes(cls));
}
function oneByClass(node, cls) { return byClass(node, cls)[0]; }

function resetAll() {
  state.snapshot = null; state.filter = "all"; state.serviceConfig = null;
  state.serviceRows = []; state.serviceDetails = {}; state.settingsLoaded = false;
  state.settingsGeneration = 0; state.serviceFilter = "all"; state.serviceSearchText = "";
  state.generation = 0; state.serviceGeneration = 0; state.activeTabId = null;
  for (const t of toggleEls) { t.checked = false; t.disabled = false; }
  elements.serviceUrl.value = "";
  sandbox.serviceRequest = realServiceRequest;
  sandbox.loadServiceRows = realLoadServiceRows;
  elements.serviceSettings.open = false;
  elements.serviceToken.value = "";
  elements.saveServiceButton.disabled = false;
  elements.saveServiceButton.textContent = "";
  elements.serviceRefreshButton.disabled = false;
  permissionResult = true;
  permissionRequests.length = 0;
  tabQueryResult = [];
  tabSendBehavior = async () => { throw new Error("no content script"); };
  sendBehavior = async () => ({ ok: true, data: {} });
  sentMessages.length = 0;
}

const fullSettings = () => ({
  globalTrackingEnabled: true, linkTrackingEnabled: false, autoTrackEnabled: true,
  reminder24Enabled: false, reminder48Enabled: true, reminder72Enabled: false,
});

await acheck("isGmailUrl accepts only https mail.google.com", () => {
  assert.equal(sandbox.isGmailUrl("https://mail.google.com/mail/u/0/#inbox"), true);
  assert.equal(sandbox.isGmailUrl("http://mail.google.com/mail/u/0/"), false);
  assert.equal(sandbox.isGmailUrl("https://mail.google.com.evil.example/"), false);
  assert.equal(sandbox.isGmailUrl("https://sub.mail.google.com/"), false);
  assert.equal(sandbox.isGmailUrl("https://example.com/"), false);
});

await acheck("isGmailUrl rejects garbage and empty input", () => {
  assert.equal(sandbox.isGmailUrl("not a url"), false);
  assert.equal(sandbox.isGmailUrl(""), false);
  assert.equal(sandbox.isGmailUrl(null), false);
  assert.equal(sandbox.isGmailUrl(undefined), false);
});

await acheck("statusLabel maps each known status and defaults safely", () => {
  assert.equal(sandbox.statusLabel("clicked"), "Link clicked");
  assert.equal(sandbox.statusLabel("opened"), "Opened");
  assert.equal(sandbox.statusLabel("tracked"), "Awaiting open");
  assert.equal(sandbox.statusLabel("untracked"), "Not tracked");
  assert.equal(sandbox.statusLabel("pending"), "Status unavailable");
  assert.equal(sandbox.statusLabel("unknown"), "Status unavailable");
  assert.equal(sandbox.statusLabel(null), "Status unavailable");
  assert.equal(sandbox.statusLabel(undefined), "Status unavailable");
});

await acheck("normalizedSources dedupes strings and drops non-strings", () => {
  assert.deepEqual([...sandbox.normalizedSources(["a", "b", "a", 3, null, "b"])], ["a", "b"]);
  assert.deepEqual([...sandbox.normalizedSources("a")], []);
  assert.deepEqual([...sandbox.normalizedSources(null)], []);
  assert.deepEqual([...sandbox.normalizedSources([])], []);
  assert.equal(sandbox.normalizedSources(["", "x"]).length, 2);
});

await acheck("sourceLabel maps vendor names and passes others through", () => {
  assert.equal(sandbox.sourceLabel("trackmailbox"), "TrackMailBox");
  assert.equal(sandbox.sourceLabel("mailsuite"), "MailSuite");
  assert.equal(sandbox.sourceLabel("custom"), "custom");
  assert.equal(sandbox.sourceLabel(undefined), undefined);
});

await acheck("filteredRows honors opened, waiting, and all filters", () => {
  resetAll();
  const rows = [
    { status: "opened" }, { status: "clicked" }, { status: "tracked" },
    { status: "untracked" }, { status: "unknown" },
  ];
  state.filter = "all";
  assert.equal(sandbox.filteredRows(rows).length, 5);
  state.filter = "opened";
  assert.deepEqual(sandbox.filteredRows(rows).map((r) => r.status), ["opened", "clicked"]);
  state.filter = "waiting";
  assert.deepEqual(sandbox.filteredRows(rows).map((r) => r.status), ["tracked"]);
  state.filter = "something-else";
  assert.equal(sandbox.filteredRows(rows).length, 5);
});

await acheck("serviceStatus prefers clicks, then opens, then pending or tracked", () => {
  const past = new Date(Date.now() - 60000).toISOString();
  const future = new Date(Date.now() + 60000).toISOString();
  assert.equal(sandbox.serviceStatus({ clickCount: 1, openCount: 9, sentAt: past }), "clicked");
  assert.equal(sandbox.serviceStatus({ clickCount: 0, openCount: 2, sentAt: past }), "opened");
  assert.equal(sandbox.serviceStatus({ clickCount: 0, openCount: 0, firstOpenAt: past, sentAt: past }), "opened");
  assert.equal(sandbox.serviceStatus({ clickCount: 0, openCount: 0, lastOpenAt: past, sentAt: past }), "opened");
  assert.equal(sandbox.serviceStatus({ clickCount: 0, openCount: 0, sentAt: null }), "pending");
  assert.equal(sandbox.serviceStatus({ clickCount: 0, openCount: 0, sentAt: future }), "pending");
  assert.equal(sandbox.serviceStatus({ clickCount: 0, openCount: 0, sentAt: past }), "tracked");
});

await acheck("serviceStatus coerces numeric strings and pins invalid sentAt handling", () => {
  const past = new Date(Date.now() - 60000).toISOString();
  assert.equal(sandbox.serviceStatus({ openCount: "2", sentAt: past }), "opened");
  assert.equal(sandbox.serviceStatus({ clickCount: "1", sentAt: past }), "clicked");
  assert.equal(sandbox.serviceStatus({ openCount: null, clickCount: null, sentAt: past }), "tracked");
  assert.equal(sandbox.serviceStatus({ openCount: 0, clickCount: 0, sentAt: "not-a-date" }), "tracked");
});

await acheck("serviceStatusLabel maps labels and defaults untracked to unavailable", () => {
  assert.equal(sandbox.serviceStatusLabel("clicked"), "Link clicked");
  assert.equal(sandbox.serviceStatusLabel("opened"), "Opened");
  assert.equal(sandbox.serviceStatusLabel("tracked"), "Awaiting open");
  assert.equal(sandbox.serviceStatusLabel("pending"), "Pending send");
  assert.equal(sandbox.serviceStatusLabel("untracked"), "Status unavailable");
  assert.equal(sandbox.serviceStatusLabel(undefined), "Status unavailable");
});

await acheck("serviceRecipients formats strings, objects, and mixed arrays", () => {
  assert.equal(sandbox.serviceRecipients([" a@x.example ", "", "b@y.example"]), "a@x.example, b@y.example");
  assert.equal(sandbox.serviceRecipients([{ name: "Lee", email: "lee@x.example" }]), "Lee lee@x.example");
  assert.equal(sandbox.serviceRecipients([{ name: "Lee" }, { email: "e@x.example" }, {}]), "Lee, e@x.example");
  assert.equal(sandbox.serviceRecipients(["s@x.example", { name: "N", email: "n@x.example" }, null, 42]), "s@x.example, N n@x.example");
  assert.equal(sandbox.serviceRecipients("  solo@x.example  "), "solo@x.example");
  assert.equal(sandbox.serviceRecipients({ email: "one@x.example" }), "one@x.example");
  assert.equal(sandbox.serviceRecipients(null), "");
  assert.equal(sandbox.serviceRecipients(undefined), "");
  assert.equal(sandbox.serviceRecipients(42), "");
});

await acheck("serviceDate formats valid dates and blanks invalid ones", () => {
  assert.equal(sandbox.serviceDate(null), "");
  assert.equal(sandbox.serviceDate(undefined), "");
  assert.equal(sandbox.serviceDate(""), "");
  assert.equal(sandbox.serviceDate("not-a-date"), "");
  const formatted = sandbox.serviceDate("2026-12-15T13:05:00Z");
  assert.ok(formatted.includes("2026"), formatted);
  assert.ok(formatted.length > 12, formatted);
});

await acheck("timelineLabel maps event types and defaults to Event", () => {
  assert.equal(sandbox.timelineLabel({ type: "created" }), "Created");
  assert.equal(sandbox.timelineLabel({ type: "sent" }), "Sent");
  assert.equal(sandbox.timelineLabel({ type: "opened" }), "Opened");
  assert.equal(sandbox.timelineLabel({ type: "clicked" }), "Link clicked");
  assert.equal(sandbox.timelineLabel({ type: "mystery" }), "Event");
  assert.equal(sandbox.timelineLabel({}), "Event");
  assert.equal(sandbox.timelineLabel(null), "Event");
  assert.equal(sandbox.timelineLabel(undefined), "Event");
});

await acheck("filteredServiceRows applies status filters including pending", () => {
  resetAll();
  const past = new Date(Date.now() - 60000).toISOString();
  const future = new Date(Date.now() + 60000).toISOString();
  const rows = [
    { subject: "opened one", openCount: 1, clickCount: 0, sentAt: past, recipients: [] },
    { subject: "clicked one", openCount: 1, clickCount: 2, sentAt: past, recipients: [] },
    { subject: "waiting one", openCount: 0, clickCount: 0, sentAt: past, recipients: [] },
    { subject: "scheduled one", openCount: 0, clickCount: 0, sentAt: future, recipients: [] },
  ];
  state.serviceFilter = "all";
  assert.equal(sandbox.filteredServiceRows(rows).length, 4);
  state.serviceFilter = "opened";
  assert.deepEqual(sandbox.filteredServiceRows(rows).map((r) => r.subject), ["opened one"]);
  state.serviceFilter = "clicked";
  assert.deepEqual(sandbox.filteredServiceRows(rows).map((r) => r.subject), ["clicked one"]);
  state.serviceFilter = "unopened";
  assert.deepEqual(sandbox.filteredServiceRows(rows).map((r) => r.subject), ["waiting one"]);
  state.serviceFilter = "pending";
  assert.deepEqual(sandbox.filteredServiceRows(rows).map((r) => r.subject), ["scheduled one"]);
  state.serviceFilter = "bogus";
  assert.equal(sandbox.filteredServiceRows(rows).length, 4);
});

await acheck("filteredServiceRows search matches subject and recipients case-insensitively", () => {
  resetAll();
  const past = new Date(Date.now() - 60000).toISOString();
  const rows = [
    { subject: "Quarterly Report", openCount: 0, clickCount: 0, sentAt: past, recipients: ["Lee@Example.com"] },
    { subject: "Other note", openCount: 0, clickCount: 0, sentAt: past, recipients: [{ name: "Sam Person", email: "sam@x.example" }] },
  ];
  state.serviceSearchText = "  quarterly ";
  assert.deepEqual(sandbox.filteredServiceRows(rows).map((r) => r.subject), ["Quarterly Report"]);
  state.serviceSearchText = "LEE@EXAMPLE";
  assert.equal(sandbox.filteredServiceRows(rows).length, 1);
  state.serviceSearchText = "sam person";
  assert.deepEqual(sandbox.filteredServiceRows(rows).map((r) => r.subject), ["Other note"]);
  state.serviceSearchText = "missing";
  assert.equal(sandbox.filteredServiceRows(rows).length, 0);
  state.serviceSearchText = "quarterly";
  state.serviceFilter = "opened";
  assert.equal(sandbox.filteredServiceRows(rows).length, 0);
});

await acheck("applySettings sets only boolean toggle values and marks loaded", () => {
  resetAll();
  sandbox.applySettings(fullSettings());
  assert.equal(elements.globalTrackingToggle.checked, true);
  assert.equal(elements.linkTrackingToggle.checked, false);
  assert.equal(elements.autoTrackToggle.checked, true);
  assert.equal(elements.reminder48Toggle.checked, true);
  assert.equal(state.settingsLoaded, true);
  elements.globalTrackingToggle.checked = false;
  sandbox.applySettings({ globalTrackingEnabled: "yes" });
  assert.equal(elements.globalTrackingToggle.checked, false);
});

await acheck("applySettings ignores null and non-object settings", () => {
  resetAll();
  sandbox.applySettings(null);
  assert.equal(state.settingsLoaded, false);
  sandbox.applySettings("nope");
  assert.equal(state.settingsLoaded, false);
  sandbox.applySettings(undefined);
  assert.equal(state.settingsLoaded, false);
});

await acheck("setTrackingPrefsEnabled toggles all six preference switches", () => {
  resetAll();
  sandbox.setTrackingPrefsEnabled(false);
  assert.ok(toggleEls.every((t) => t.disabled === true));
  sandbox.setTrackingPrefsEnabled(true);
  assert.ok(toggleEls.every((t) => t.disabled === false));
});

await acheck("serviceConfigured requires URL, token, and granted permission", () => {
  resetAll();
  assert.equal(sandbox.serviceConfigured(), false);
  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: true, permissionGranted: true };
  assert.equal(sandbox.serviceConfigured(), true);
  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: true, permissionGranted: false };
  assert.equal(sandbox.serviceConfigured(), false);
  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: false, permissionGranted: true };
  assert.equal(sandbox.serviceConfigured(), false);
  state.serviceConfig = { serviceUrl: "", hasApiToken: true, permissionGranted: true };
  assert.equal(sandbox.serviceConfigured(), false);
  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: true };
  assert.equal(sandbox.serviceConfigured(), true);
});

await acheck("normalizeServiceUrl accepts clean roots and rejects unsafe shapes", () => {
  const ok = sandbox.normalizeServiceUrl("  https://svc.example  ");
  assert.equal(ok.url, "https://svc.example");
  assert.equal(ok.permissionPattern, "https://svc.example/*");
  const local = sandbox.normalizeServiceUrl("http://localhost:8799/");
  assert.equal(local.url, "http://localhost:8799");
  assert.equal(local.permissionPattern, "http://localhost/*");
  assert.throws(() => sandbox.normalizeServiceUrl("http://svc.example"), /HTTPS URL/);
  assert.throws(() => sandbox.normalizeServiceUrl("https://svc.example/api"), /without a path/);
  assert.throws(() => sandbox.normalizeServiceUrl("https://svc.example/?x=1"), /Remove any username/);
  assert.throws(() => sandbox.normalizeServiceUrl("https://svc.example/#frag"), /Remove any username/);
  assert.throws(() => sandbox.normalizeServiceUrl("https://user:pass@svc.example"), /Remove any username/);
  assert.throws(() => sandbox.normalizeServiceUrl("not a url"), /valid service URL/);
});

await acheck("serviceRequest returns data and spreads the payload", async () => {
  resetAll();
  const data = { rows: [] };
  sendBehavior = async () => ({ ok: true, data });
  const out = await sandbox.serviceRequest("SERVICE_LIST", { page: 2 });
  assert.equal(out, data);
  assert.equal(sentMessages[0].type, "SERVICE_LIST");
  assert.equal(sentMessages[0].page, 2);
});

await acheck("serviceRequest surfaces service errors with status", async () => {
  resetAll();
  sendBehavior = async () => ({ ok: false, error: "Boom from service", status: 503 });
  await assert.rejects(() => sandbox.serviceRequest("SERVICE_LIST"), /Boom from service/);
  try {
    await sandbox.serviceRequest("SERVICE_LIST");
    assert.fail("should throw");
  } catch (e) {
    assert.equal(e.status, 503);
  }
  sendBehavior = async () => ({ ok: false, error: "   " });
  await assert.rejects(() => sandbox.serviceRequest("SERVICE_LIST"), /did not return a usable response/);
  sendBehavior = async () => null;
  await assert.rejects(() => sandbox.serviceRequest("SERVICE_LIST"), /did not return a usable response/);
});

await acheck("serviceRequest throws when extension messaging is unavailable", async () => {
  const saved = sandbox.chrome;
  sandbox.chrome = {};
  try {
    await assert.rejects(() => realServiceRequest("SERVICE_LIST"), /Extension messaging is unavailable/);
  } finally {
    sandbox.chrome = saved;
  }
});

await acheck("updateServiceTokenHint keeps masked hint only for same URL with token", () => {
  resetAll();
  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: true };
  elements.serviceUrl.value = "https://svc.example";
  sandbox.updateServiceTokenHint();
  assert.equal(elements.serviceTokenHint.textContent, "The saved token stays masked. Leave this blank to keep it for this URL.");
  elements.serviceUrl.value = "https://other.example";
  sandbox.updateServiceTokenHint();
  assert.equal(elements.serviceTokenHint.textContent, "Enter the API token for this service URL.");
  elements.serviceUrl.value = "not a url";
  sandbox.updateServiceTokenHint();
  assert.equal(elements.serviceTokenHint.textContent, "Enter the API token for this service URL.");
  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: false };
  elements.serviceUrl.value = "https://svc.example";
  sandbox.updateServiceTokenHint();
  assert.equal(elements.serviceTokenHint.textContent, "Enter the API token for this service URL.");
});

await acheck("setConfiguredServiceState reflects delivery, connection, and default states", () => {
  resetAll();
  state.serviceConfig = { deliverySupported: false, connected: true };
  sandbox.setConfiguredServiceState();
  assert.equal(elements.serviceState.textContent, "Local test only");
  assert.equal(elements.serviceState.dataset.state, "warning");
  state.serviceConfig = { deliverySupported: true, connected: false };
  sandbox.setConfiguredServiceState();
  assert.equal(elements.serviceState.textContent, "Live updates offline");
  state.serviceConfig = { connected: true };
  sandbox.setConfiguredServiceState();
  assert.equal(elements.serviceState.textContent, "Live updates on");
  assert.equal(elements.serviceState.dataset.state, "active");
  state.serviceConfig = {};
  sandbox.setConfiguredServiceState();
  assert.equal(elements.serviceState.textContent, "Connected");
});

await acheck("updateDeliveryWarning shows custom or default text only when unsupported", () => {
  resetAll();
  sandbox.updateDeliveryWarning({ deliverySupported: false, deliveryWarning: "  Custom warning.  " });
  assert.equal(elements.serviceDeliveryWarning.hidden, false);
  assert.equal(elements.serviceDeliveryWarning.textContent, "Custom warning.");
  sandbox.updateDeliveryWarning({ deliverySupported: false, deliveryWarning: "   " });
  assert.ok(elements.serviceDeliveryWarning.textContent.includes("cannot receive tracking pixels"));
  sandbox.updateDeliveryWarning({ deliverySupported: true });
  assert.equal(elements.serviceDeliveryWarning.hidden, true);
  assert.equal(elements.serviceDeliveryWarning.textContent, "");
  sandbox.updateDeliveryWarning(null);
  assert.equal(elements.serviceDeliveryWarning.hidden, true);
});

await acheck("makeMessage renders subject fallback, recipient, counts, and source tags", () => {
  resetAll();
  const item = sandbox.makeMessage({
    status: "opened", subject: "  Hello there ", recipient: " lee@x.example ",
    openCount: 1, clickCount: 2, sources: ["mailsuite", "mailsuite", "custom"], dateText: " Dec 15 ",
  });
  assert.equal(item.dataset.status, "opened");
  assert.equal(oneByClass(item, "message-subject").textContent, "Hello there");
  assert.equal(oneByClass(item, "message-recipient").textContent, "lee@x.example");
  assert.equal(oneByClass(item, "status-label").textContent, "Opened");
  assert.equal(oneByClass(item, "event-count").textContent, "1 open · 2 clicks");
  assert.deepEqual(byClass(item, "source-tag").map((n) => n.textContent), ["MailSuite", "custom"]);
  assert.equal(oneByClass(item, "message-date").textContent, "Dec 15");
  assert.ok(oneByClass(item, "meta-separator"));
});

await acheck("makeMessage normalizes unknown status and omits empty recipient and counts", () => {
  resetAll();
  const item = sandbox.makeMessage({
    status: "weird", subject: "   ", recipient: "  ",
    openCount: "3", clickCount: 0, sources: [], dateText: "",
  });
  assert.equal(item.dataset.status, "unknown");
  assert.equal(oneByClass(item, "message-subject").textContent, "Subject not shown");
  assert.equal(oneByClass(item, "status-label").textContent, "Status unavailable");
  assert.equal(byClass(item, "message-recipient").length, 0);
  assert.equal(byClass(item, "event-count").length, 0);
  assert.equal(byClass(item, "message-meta").length, 0);
});

await acheck("renderRows applies the snapshot filter and empty states", () => {
  resetAll();
  state.snapshot = { rows: [
    { status: "tracked", subject: "Waiting one" },
    { status: "opened", subject: "Opened one" },
  ] };
  state.filter = "waiting";
  sandbox.renderRows();
  assert.equal(elements.messageList.children.length, 1);
  assert.equal(elements.rowCount.textContent, "1");
  assert.equal(elements.emptyState.hidden, true);
  state.filter = "opened";
  state.snapshot = { rows: [{ status: "tracked", subject: "Waiting one" }] };
  sandbox.renderRows();
  assert.equal(elements.messageList.hidden, true);
  assert.equal(elements.emptyState.hidden, false);
  assert.equal(elements.emptyTitle.textContent, "No matching messages");
  state.snapshot = { rows: [] };
  sandbox.renderRows();
  assert.equal(elements.emptyTitle.textContent, "No statuses on this page");
  assert.equal(elements.rowCount.textContent, "0");
});

await acheck("renderSnapshot rejects wrong shapes and non-sent views", () => {
  resetAll();
  sandbox.renderSnapshot(null);
  assert.equal(elements.scopeLabel.textContent, "Gmail");
  assert.equal(elements.connectionText.textContent, "Waiting");
  assert.equal(elements.connectionIndicator.dataset.state, "warning");
  assert.equal(elements.emptyTitle.textContent, "Status unavailable");
  assert.equal(elements.summary.hidden, true);
  sandbox.renderSnapshot({ type: "SNAPSHOT", url: "https://example.com/", view: "sent", rows: [] });
  assert.equal(elements.emptyTitle.textContent, "Status unavailable");
  sandbox.renderSnapshot({ type: "SNAPSHOT", url: "https://mail.google.com/mail/u/0/#inbox", view: "inbox", rows: [] });
  assert.equal(elements.emptyTitle.textContent, "Open your Sent folder");
  assert.equal(elements.connectionText.textContent, "Connected");
});

await acheck("renderSnapshot counts sent rows and shows the summary", () => {
  resetAll();
  sandbox.renderSnapshot({
    type: "SNAPSHOT", url: "https://mail.google.com/mail/u/0/#sent", view: "sent",
    rows: [
      { status: "opened", subject: "A" }, { status: "clicked", subject: "B" },
      { status: "tracked", subject: "C" }, { status: "untracked", subject: "D" },
    ],
  });
  assert.equal(elements.scopeLabel.textContent, "Gmail Sent");
  assert.equal(elements.openedCount.textContent, "2");
  assert.equal(elements.waitingCount.textContent, "1");
  assert.equal(elements.visibleCount.textContent, "4");
  assert.equal(elements.summary.hidden, false);
  assert.equal(elements.lastUpdated.textContent, "Only messages visible in Sent appear here.");
  assert.equal(state.snapshot.rows.length, 4);
});

await acheck("makeServiceMessage renders scheduled, sent, and created meta lines", () => {
  resetAll();
  const past = new Date(Date.now() - 3600000);
  const future = new Date(Date.now() + 3600000);
  const scheduled = sandbox.makeServiceMessage({
    subject: "Later", recipients: [{ name: "Lee", email: "lee@x.example" }],
    openCount: 0, clickCount: 0, sentAt: future.toISOString(), createdAt: past.toISOString(),
  });
  assert.equal(scheduled.dataset.status, "pending");
  assert.equal(oneByClass(scheduled, "service-status-label").textContent, "Pending send");
  assert.equal(oneByClass(scheduled, "service-recipient").textContent, "Lee lee@x.example");
  assert.ok(oneByClass(scheduled, "service-meta").textContent.startsWith("Scheduled "));
  const sent = sandbox.makeServiceMessage({
    subject: "Done", recipients: [], openCount: 0, clickCount: 0,
    sentAt: past.toISOString(), createdAt: past.toISOString(),
  });
  assert.equal(sent.dataset.status, "tracked");
  assert.ok(oneByClass(sent, "service-meta").textContent.startsWith("Sent "));
  const createdOnly = sandbox.makeServiceMessage({
    subject: "Draftish", recipients: [], openCount: 0, clickCount: 0,
    sentAt: null, createdAt: past.toISOString(),
  });
  assert.ok(oneByClass(createdOnly, "service-meta").textContent.startsWith("Created "));
});

await acheck("makeServiceMessage counts safe integers and open date lines", () => {
  resetAll();
  const past = new Date(Date.now() - 7200000).toISOString();
  const item = sandbox.makeServiceMessage({
    subject: "Counts", recipients: [], openCount: "2", clickCount: 1.5,
    sentAt: past, firstOpenAt: past, lastOpenAt: past,
  });
  assert.equal(oneByClass(item, "service-event-count").textContent, "2 opens");
  const metaText = oneByClass(item, "service-meta").textContent;
  assert.ok(metaText.includes("First open "));
  assert.ok(!metaText.includes("Last open"));
  const item2 = sandbox.makeServiceMessage({
    subject: "Counts2", recipients: [], openCount: 1, clickCount: 1,
    sentAt: past, firstOpenAt: past, lastOpenAt: new Date(Date.now() - 3600000).toISOString(),
  });
  assert.equal(oneByClass(item2, "service-event-count").textContent, "1 open · 1 click");
  assert.ok(oneByClass(item2, "service-meta").textContent.includes("Last open "));
});

await acheck("renderServiceStats counts opened, clicked, and unopened rows", () => {
  resetAll();
  const past = new Date(Date.now() - 60000).toISOString();
  const future = new Date(Date.now() + 60000).toISOString();
  sandbox.renderServiceStats([
    { openCount: 1, clickCount: 0, sentAt: past },
    { openCount: 2, clickCount: 1, sentAt: past },
    { openCount: 0, clickCount: 0, sentAt: past },
    { openCount: 0, clickCount: 0, sentAt: future },
  ]);
  assert.equal(elements.svcTotalCount.textContent, "4");
  assert.equal(elements.svcOpenedCount.textContent, "2");
  assert.equal(elements.svcClickedCount.textContent, "1");
  assert.equal(elements.svcUnopenedCount.textContent, "1");
  assert.equal(elements.serviceStats.hidden, false);
  sandbox.renderServiceStats([]);
  assert.equal(elements.svcTotalCount.textContent, "0");
  assert.equal(elements.serviceStats.hidden, true);
  sandbox.renderServiceStats(null);
  assert.equal(elements.svcTotalCount.textContent, "0");
});

await acheck("renderServiceDetail renders stats, links, and timeline entries", () => {
  resetAll();
  const body = new FakeNode("div");
  const at = new Date(Date.now() - 60000).toISOString();
  sandbox.renderServiceDetail(body, {
    openCount: 3, clickCount: 2,
    links: [
      { url: "https://example.com/a", clickCount: 2, lastClickedAt: at },
      { url: "https://example.com/b", clickCount: 0, lastClickedAt: null },
    ],
    timeline: [
      { type: "created", at },
      { type: "clicked", at, url: "https://example.com/a" },
    ],
  });
  const text = body.textContent;
  assert.ok(text.includes("3 opens"));
  assert.ok(text.includes("2 clicks"));
  assert.equal(byClass(body, "service-detail-link-url").length, 2);
  assert.ok(byClass(body, "service-detail-link-count")[0].textContent.includes("2 clicks"));
  assert.ok(byClass(body, "service-detail-link-count")[0].textContent.includes("last "));
  assert.equal(byClass(body, "timeline-event")[0].textContent, "Created");
  assert.equal(byClass(body, "timeline-event")[1].textContent, "Link clicked");
  assert.equal(oneByClass(body, "timeline-url").textContent, "https://example.com/a");
  assert.equal(byClass(body, "service-detail-empty").length, 0);
});

await acheck("renderServiceDetail shows the empty note only without links or timeline", () => {
  resetAll();
  const body = new FakeNode("div");
  sandbox.renderServiceDetail(body, { openCount: "bad", clickCount: null, links: [], timeline: [] });
  assert.ok(body.textContent.includes("0 opens"));
  assert.ok(body.textContent.includes("0 clicks"));
  assert.equal(oneByClass(body, "service-detail-empty").textContent, "No activity recorded yet.");
  const body2 = new FakeNode("div");
  sandbox.renderServiceDetail(body2, {
    openCount: 0, clickCount: 0,
    links: [{ url: "https://example.com/x", clickCount: 1 }],
    timeline: [],
  });
  assert.equal(byClass(body2, "service-detail-empty").length, 0);
});

await acheck("toggleServiceDetail explains missing ids without a request", async () => {
  resetAll();
  let calls = 0;
  sandbox.serviceRequest = async () => { calls += 1; return {}; };
  const button = new FakeNode("button");
  const body = new FakeNode("div");
  body.hidden = true;
  await sandbox.toggleServiceDetail({ subject: "No id" }, button, body);
  assert.equal(calls, 0);
  assert.equal(button.getAttribute("aria-expanded"), "true");
  assert.equal(button.textContent, "Hide details");
  assert.equal(body.hidden, false);
  assert.ok(body.textContent.includes("Details are not available for this record."));
  await sandbox.toggleServiceDetail({ subject: "No id" }, button, body);
  assert.equal(button.textContent, "Details");
  assert.equal(body.hidden, true);
});

await acheck("toggleServiceDetail fetches once, caches, and reuses the detail", async () => {
  resetAll();
  const detail = { openCount: 1, clickCount: 0, links: [], timeline: [{ type: "sent", at: new Date().toISOString() }] };
  let calls = 0;
  const seen = [];
  sandbox.serviceRequest = async (type, payload) => { calls += 1; seen.push([type, payload]); return detail; };
  const button = new FakeNode("button");
  const body = new FakeNode("div");
  body.hidden = true;
  const row = { id: "msg-1" };
  await sandbox.toggleServiceDetail(row, button, body);
  assert.equal(calls, 1);
  assert.equal(seen[0][0], "SERVICE_DETAIL");
  assert.equal(seen[0][1].id, "msg-1");
  assert.equal(state.serviceDetails["msg-1"].detail, detail);
  assert.ok(body.textContent.includes("1 opens"));
  await sandbox.toggleServiceDetail(row, button, body);
  assert.equal(body.hidden, true);
  await sandbox.toggleServiceDetail(row, button, body);
  assert.equal(calls, 1);
  assert.ok(body.textContent.includes("1 opens"));
});

await acheck("toggleServiceDetail shows request errors and incomplete replies", async () => {
  resetAll();
  const button = new FakeNode("button");
  const body = new FakeNode("div");
  body.hidden = true;
  sandbox.serviceRequest = async () => { throw new Error("Detail service down"); };
  await sandbox.toggleServiceDetail({ id: "msg-x" }, button, body);
  assert.ok(body.textContent.includes("Detail service down"));
  sandbox.serviceRequest = async () => null;
  body.hidden = true;
  await sandbox.toggleServiceDetail({ id: "msg-y" }, button, body);
  assert.ok(body.textContent.includes("The service returned incomplete details."));
});

await acheck("loadTrackingSettings skips requests when unconfigured", async () => {
  resetAll();
  let calls = 0;
  sandbox.serviceRequest = async () => { calls += 1; return fullSettings(); };
  await sandbox.loadTrackingSettings();
  assert.equal(calls, 0);
  assert.ok(toggleEls.every((t) => t.disabled === true));
  assert.equal(state.settingsLoaded, false);
});

await acheck("loadTrackingSettings applies settings when configured", async () => {
  resetAll();
  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: true, permissionGranted: true };
  sandbox.serviceRequest = async (type) => {
    assert.equal(type, "SERVICE_GET_SETTINGS");
    return fullSettings();
  };
  await sandbox.loadTrackingSettings();
  assert.equal(elements.globalTrackingToggle.checked, true);
  assert.equal(elements.reminder24Toggle.checked, false);
  assert.ok(toggleEls.every((t) => t.disabled === false));
  assert.equal(elements.trackingPrefsMessage.textContent, "");
  assert.equal(state.settingsLoaded, true);
});

await acheck("loadTrackingSettings disables toggles and reports failures", async () => {
  resetAll();
  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: true, permissionGranted: true };
  sandbox.serviceRequest = async () => { throw new Error("Settings unavailable here"); };
  await sandbox.loadTrackingSettings();
  assert.ok(toggleEls.every((t) => t.disabled === true));
  assert.equal(elements.trackingPrefsMessage.textContent, "Settings unavailable here");
  assert.equal(elements.trackingPrefsMessage.dataset.state, "error");
});

await acheck("loadTrackingSettings ignores stale generations", async () => {
  resetAll();
  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: true, permissionGranted: true };
  elements.globalTrackingToggle.checked = true;
  sandbox.serviceRequest = async () => {
    state.settingsGeneration += 1;
    return { ...fullSettings(), globalTrackingEnabled: false };
  };
  await sandbox.loadTrackingSettings();
  assert.equal(elements.globalTrackingToggle.checked, true);
  assert.equal(state.settingsLoaded, false);
});

await acheck("updateSetting saves through the service and applies the reply", async () => {
  resetAll();
  const seen = [];
  sandbox.serviceRequest = async (type, payload) => {
    seen.push([type, payload]);
    return { ...fullSettings(), reminder24Enabled: true };
  };
  const toggle = el({ checked: true });
  await sandbox.updateSetting("reminder24Enabled", true, toggle);
  assert.equal(seen[0][0], "SERVICE_UPDATE_SETTINGS");
  assert.deepEqual({ ...seen[0][1].settings }, { reminder24Enabled: true });
  assert.equal(elements.reminder24Toggle.checked, true);
  assert.equal(elements.trackingPrefsMessage.textContent, "Saved.");
});

await acheck("updateSetting reverts the toggle and reports failures", async () => {
  resetAll();
  sandbox.serviceRequest = async () => { throw new Error("Save failed here"); };
  const toggle = el({ checked: false });
  await sandbox.updateSetting("autoTrackEnabled", false, toggle);
  assert.equal(toggle.checked, true);
  assert.equal(elements.trackingPrefsMessage.textContent, "Save failed here");
  assert.equal(elements.trackingPrefsMessage.dataset.state, "error");
});

await acheck("updateSetting ignores stale failures without reverting", async () => {
  resetAll();
  sandbox.serviceRequest = async () => {
    state.settingsGeneration += 1;
    throw new Error("Late failure");
  };
  const toggle = el({ checked: false });
  await sandbox.updateSetting("autoTrackEnabled", false, toggle);
  assert.equal(toggle.checked, false);
  assert.equal(elements.trackingPrefsMessage.textContent, "Saving…");
});

await acheck("renderServiceRows renders filtered rows and empty states", () => {
  resetAll();
  const past = new Date(Date.now() - 60000).toISOString();
  const rows = [
    { subject: "Waiting", recipients: [], openCount: 0, clickCount: 0, sentAt: past },
    { subject: "Opened", recipients: [], openCount: 1, clickCount: 0, sentAt: past },
  ];
  state.serviceFilter = "unopened";
  sandbox.renderServiceRows(rows);
  assert.equal(elements.serviceMessageList.children.length, 1);
  assert.equal(elements.serviceListDescription.textContent, "1 record from your service");
  assert.equal(elements.serviceEmptyState.hidden, true);
  state.serviceFilter = "all";
  state.serviceSearchText = "nomatch";
  sandbox.renderServiceRows(rows);
  assert.equal(elements.serviceMessageList.hidden, true);
  assert.equal(elements.serviceEmptyTitle.textContent, "No matching messages");
  state.serviceSearchText = "";
  sandbox.renderServiceRows([]);
  assert.equal(elements.serviceEmptyTitle.textContent, "No tracked messages yet");
  assert.equal(elements.serviceListDescription.textContent, "Records from your configured service");
});


await acheck("loadServiceRows gates missing URL, token, and permission without requests", async () => {
  resetAll();
  let calls = 0;
  sandbox.serviceRequest = async () => { calls += 1; return { rows: [] }; };
  state.serviceConfig = null;
  await sandbox.loadServiceRows();
  assert.equal(calls, 0);
  assert.equal(elements.serviceSettings.open, true);
  assert.equal(elements.serviceState.textContent, "Not configured");
  assert.equal(elements.serviceEmptyTitle.textContent, "Set up your service");
  assert.equal(elements.serviceRefreshButton.disabled, false);

  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: false, permissionGranted: true };
  elements.serviceSettings.open = false;
  await sandbox.loadServiceRows();
  assert.equal(calls, 0);
  assert.equal(elements.serviceState.textContent, "Token needed");
  assert.equal(elements.serviceEmptyTitle.textContent, "Add an API token");

  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: true, permissionGranted: false };
  elements.serviceSettings.open = false;
  await sandbox.loadServiceRows();
  assert.equal(calls, 0);
  assert.equal(elements.serviceSettings.open, true);
  assert.equal(elements.serviceState.textContent, "Permission needed");
  assert.equal(elements.serviceEmptyTitle.textContent, "Allow service access");
});

await acheck("loadServiceRows success stores rows, clears cached details, and renders live state", async () => {
  resetAll();
  const past = new Date(Date.now() - 60000).toISOString();
  const rows = [{ id: "m1", subject: "Hello", recipients: ["person@example.com"], openCount: 1, clickCount: 0, sentAt: past }];
  const seen = [];
  state.serviceConfig = {
    serviceUrl: "https://svc.example", hasApiToken: true, permissionGranted: true,
    connected: true, deliverySupported: true,
  };
  state.serviceDetails = { stale: { detail: { openCount: 0 } } };
  sandbox.serviceRequest = async (type) => {
    seen.push(type);
    if (type === "SERVICE_LIST") return { rows };
    if (type === "SERVICE_GET_SETTINGS") return fullSettings();
    throw new Error("unexpected " + type);
  };
  await sandbox.loadServiceRows();
  await flush();
  assert.equal(state.serviceRows, rows);
  assert.deepEqual(Object.keys(state.serviceDetails), []);
  assert.equal(elements.serviceSettings.open, false);
  assert.equal(elements.serviceState.textContent, "Live updates on");
  assert.equal(elements.serviceMessageList.children.length, 1);
  assert.equal(elements.serviceDescription.textContent, "Live opens and reminders from your tracking service.");
  assert.ok(seen.includes("SERVICE_LIST"));
  assert.ok(seen.includes("SERVICE_GET_SETTINGS"));
});

await acheck("loadServiceRows transient failure keeps the last loaded rows", async () => {
  resetAll();
  const kept = [{ id: "kept", subject: "Kept", recipients: [], openCount: 0, clickCount: 0, sentAt: new Date(Date.now() - 60000).toISOString() }];
  state.serviceRows = kept;
  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: true, permissionGranted: true };
  sandbox.serviceRequest = async () => { throw new Error("network down"); };
  await sandbox.loadServiceRows();
  assert.equal(state.serviceRows, kept);
  assert.equal(elements.serviceState.textContent, "Unavailable");
  assert.ok(elements.serviceConfigMessage.textContent.includes("network down"));
  assert.ok(elements.serviceConfigMessage.textContent.includes("Showing the last loaded list."));
  assert.equal(elements.serviceListDescription.textContent, "Showing the last loaded list; the refresh failed.");
});

await acheck("loadServiceRows auth failure clears rows and shows the error", async () => {
  resetAll();
  state.serviceRows = [{ id: "old", subject: "Old", recipients: [], openCount: 0, clickCount: 0, sentAt: new Date(Date.now() - 60000).toISOString() }];
  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: true, permissionGranted: true };
  const authError = new Error("bad token");
  authError.status = 401;
  sandbox.serviceRequest = async () => { throw authError; };
  await sandbox.loadServiceRows();
  assert.equal(state.serviceRows.length, 0);
  assert.equal(elements.serviceSettings.open, true);
  assert.equal(elements.serviceEmptyTitle.textContent, "Could not load service messages");
  assert.equal(elements.serviceEmptyDescription.textContent, "bad token");
  assert.equal(elements.svcTotalCount.textContent, "0");
});

await acheck("loadServiceRows stale generation keeps prior rows and leaves refresh disabled", async () => {
  resetAll();
  const kept = [{ id: "kept", subject: "Kept", recipients: [], openCount: 0, clickCount: 0, sentAt: new Date(Date.now() - 60000).toISOString() }];
  const fresh = [{ id: "fresh", subject: "Fresh", recipients: [], openCount: 2, clickCount: 0, sentAt: new Date(Date.now() - 60000).toISOString() }];
  state.serviceRows = kept;
  state.serviceConfig = { serviceUrl: "https://svc.example", hasApiToken: true, permissionGranted: true };
  sandbox.serviceRequest = async () => {
    state.serviceGeneration += 1;
    return { rows: fresh };
  };
  await sandbox.loadServiceRows();
  assert.equal(state.serviceRows, kept);
  assert.equal(elements.serviceRefreshButton.disabled, true);
});

await acheck("loadServiceConfig with a saved URL stores config and loads rows", async () => {
  resetAll();
  const savedConfig = {
    serviceUrl: "https://svc.example", hasApiToken: true, permissionGranted: true,
    connected: true, deliverySupported: true,
  };
  let loadCalls = 0;
  sandbox.loadServiceRows = async () => { loadCalls += 1; };
  sandbox.serviceRequest = async (type) => {
    if (type === "SERVICE_GET_CONFIG") return savedConfig;
    if (type === "SERVICE_GET_SETTINGS") return fullSettings();
    throw new Error("unexpected " + type);
  };
  await sandbox.loadServiceConfig();
  await flush();
  assert.equal(state.serviceConfig, savedConfig);
  assert.equal(elements.serviceUrl.value, "https://svc.example");
  assert.equal(loadCalls, 1);
});

await acheck("loadServiceConfig without a URL opens setup and skips row loading", async () => {
  resetAll();
  let loadCalls = 0;
  sandbox.loadServiceRows = async () => { loadCalls += 1; };
  const emptyConfig = { serviceUrl: "", hasApiToken: false, permissionGranted: true, deliverySupported: true };
  sandbox.serviceRequest = async (type) => {
    if (type === "SERVICE_GET_CONFIG") return emptyConfig;
    if (type === "SERVICE_GET_SETTINGS") return fullSettings();
    throw new Error("unexpected " + type);
  };
  await sandbox.loadServiceConfig();
  assert.equal(loadCalls, 0);
  assert.equal(elements.serviceSettings.open, true);
  assert.equal(elements.serviceState.textContent, "Not configured");
  assert.equal(elements.serviceEmptyTitle.textContent, "Set up your service");
});

await acheck("loadServiceConfig failure reports unavailable setup status", async () => {
  resetAll();
  sandbox.serviceRequest = async () => { throw new Error("config boom"); };
  await sandbox.loadServiceConfig();
  assert.equal(state.serviceConfig, null);
  assert.equal(elements.serviceSettings.open, true);
  assert.equal(elements.serviceState.textContent, "Unavailable");
  assert.equal(elements.serviceEmptyTitle.textContent, "Setup status unavailable");
  assert.equal(elements.serviceConfigMessage.textContent, "config boom");
});

await acheck("saveServiceConfig rejects bad URL and missing token before permissions", async () => {
  resetAll();
  elements.serviceUrl.focusCalls = 0;
  elements.serviceToken.focusCalls = 0;
  const event = { preventDefault: () => {} };

  state.serviceConfig = null;
  elements.serviceUrl.value = "not a url";
  elements.serviceToken.value = "tok";
  await sandbox.saveServiceConfig(event);
  assert.equal(elements.serviceConfigMessage.textContent, "Enter a valid service URL.");
  assert.equal(elements.serviceConfigMessage.dataset.state, "error");
  assert.ok(elements.serviceUrl.focusCalls >= 1);
  assert.equal(permissionRequests.length, 0);

  elements.serviceUrl.value = "https://svc.example";
  elements.serviceToken.value = "";
  await sandbox.saveServiceConfig(event);
  assert.equal(elements.serviceConfigMessage.textContent, "Enter an API token for this service URL.");
  assert.ok(elements.serviceToken.focusCalls >= 1);
  assert.equal(permissionRequests.length, 0);

  state.serviceConfig = { serviceUrl: "https://other.example", hasApiToken: true };
  elements.serviceToken.value = "   ";
  await sandbox.saveServiceConfig(event);
  assert.equal(elements.serviceConfigMessage.textContent, "Enter an API token for this service URL.");
  assert.equal(permissionRequests.length, 0);
});

await acheck("saveServiceConfig same-URL blank token keeps saved token flow and reloads rows", async () => {
  resetAll();
  const savedConfig = {
    serviceUrl: "https://svc.example", hasApiToken: true, permissionGranted: true,
    connected: true, deliverySupported: true,
  };
  const seen = [];
  let loadCalls = 0;
  state.serviceConfig = savedConfig;
  elements.serviceUrl.value = "https://svc.example";
  elements.serviceToken.value = "   ";
  permissionResult = true;
  sandbox.loadServiceRows = async () => { loadCalls += 1; };
  sandbox.serviceRequest = async (type, payload = {}) => {
    seen.push({ type, payload });
    if (type === "SERVICE_CONFIGURE") return {};
    if (type === "SERVICE_GET_CONFIG") return savedConfig;
    if (type === "SERVICE_GET_SETTINGS") return fullSettings();
    throw new Error("unexpected " + type);
  };
  await sandbox.saveServiceConfig({ preventDefault: () => {} });
  await flush();
  assert.equal(permissionRequests.length, 1);
  assert.equal(permissionRequests[0].origins[0], "https://svc.example/*");
  const configure = seen.find((entry) => entry.type === "SERVICE_CONFIGURE");
  assert.ok(configure);
  assert.equal(configure.payload.apiToken, "");
  assert.equal(configure.payload.serviceUrl, "https://svc.example");
  assert.equal(elements.serviceToken.value, "");
  assert.equal(elements.serviceConfigMessage.textContent, "Service configuration saved.");
  assert.equal(loadCalls, 1);
  assert.equal(elements.saveServiceButton.disabled, false);
  assert.equal(elements.saveServiceButton.textContent, "Save service");
});

await acheck("saveServiceConfig permission denial does not configure and restores the button", async () => {
  resetAll();
  const seen = [];
  state.serviceConfig = null;
  elements.serviceUrl.value = "https://svc.example";
  elements.serviceToken.value = "tok";
  permissionResult = false;
  sandbox.serviceRequest = async (type) => { seen.push(type); return {}; };
  await sandbox.saveServiceConfig({ preventDefault: () => {} });
  assert.equal(permissionRequests.length, 1);
  assert.equal(seen.filter((type) => type === "SERVICE_CONFIGURE").length, 0);
  assert.ok(elements.serviceConfigMessage.textContent.includes("was not granted"));
  assert.equal(elements.saveServiceButton.disabled, false);
  assert.equal(elements.saveServiceButton.textContent, "Save service");
});

await acheck("refreshGmail sent snapshot updates counts and clears busy state", async () => {
  resetAll();
  tabQueryResult = [{ id: 42 }];
  tabSendBehavior = async () => ({
    type: "SNAPSHOT",
    view: "sent",
    url: "https://mail.google.com/mail/u/0/#sent",
    capturedAt: Date.now(),
    rows: [
      { status: "opened", subject: "Opened", openCount: 2 },
      { status: "tracked", subject: "Waiting", openCount: 0 },
    ],
  });
  await sandbox.refreshGmail();
  assert.equal(state.activeTabId, 42);
  assert.equal(elements.openedCount.textContent, "1");
  assert.equal(elements.waitingCount.textContent, "1");
  assert.equal(elements.summary.hidden, false);
  assert.equal(elements.messageList.children.length, 2);
  assert.equal(elements.refreshButton.disabled, false);
  assert.equal(elements.refreshButton.classList.contains("is-busy"), false);
});

await acheck("refreshGmail falls back to the start empty state without a Gmail tab reply", async () => {
  resetAll();
  tabQueryResult = [];
  await sandbox.refreshGmail();
  assert.equal(state.activeTabId, null);
  assert.equal(elements.emptyTitle.textContent, "Open Gmail to get started");
  assert.equal(elements.refreshButton.disabled, false);

  resetAll();
  tabQueryResult = [{ id: 7 }];
  await sandbox.refreshGmail();
  assert.equal(elements.emptyTitle.textContent, "Open Gmail to get started");
  assert.equal(elements.refreshButton.disabled, false);
});

await acheck("queueServiceRefresh coalesces rapid calls into one load", async () => {
  resetAll();
  let calls = 0;
  sandbox.loadServiceRows = async () => { calls += 1; };
  sandbox.queueServiceRefresh();
  sandbox.queueServiceRefresh();
  sandbox.queueServiceRefresh();
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(calls, 1);
});


const DONE_ALL_D = "M268-240 42-466l57-56 170 170 56 56-57 56Zm226 0L268-466l56-57 170 170 368-368 56 57-424 424Zm0-226-57-56 198-198 57 56-198 198Z";
const DONE_ALL_LEFT_D = "M268-240 42-466l57-56 170 170 56 56-57 56Zm226-226-57-56 198-198 57 56-198 198Z";
const DONE_ALL_RIGHT_D = "M494-240 268-466l56-57 170 170 368-368 56 57-424 424Z";
const SINGLE_CHECK_D = "M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z";
const QUESTION_D = "M10.6 16Q10.6 13.97 10.96 13.09Q11.32 12.2 12.5 11.15Q13.53 10.25 14.06 9.59Q14.6 8.93 14.6 8.07Q14.6 7.05 13.91 6.38Q13.22 5.7 12 5.7Q10.72 5.7 10.06 6.47Q9.4 7.25 9.12 8.05L6.55 6.95Q7.08 5.35 8.47 4.17Q9.88 3 12 3Q14.62 3 16.04 4.46Q17.45 5.92 17.45 7.97Q17.45 9.22 16.91 10.11Q16.38 11 15.22 12.12Q14 13.3 13.74 13.91Q13.47 14.53 13.47 16ZM12 22Q11.18 22 10.59 21.41Q10 20.82 10 20Q10 19.18 10.59 18.59Q11.18 18 12 18Q12.82 18 13.41 18.59Q14 19.18 14 20Q14 20.82 13.41 21.41Q12.82 22 12 22Z";

function assertStatusSvg(fn, status, viewBox, expectedClass, expectedD) {
  const svg = fn(status);
  assert.equal(svg.tagName, "SVG");
  assert.equal(svg.getAttribute("aria-hidden"), "true");
  assert.equal(svg.getAttribute("viewBox"), viewBox);
  assert.equal(svg.children.length, 1);
  const path = svg.children[0];
  assert.equal(path.tagName, "PATH");
  assert.equal(path.getAttribute("d"), expectedD);
  if (expectedClass === null) {
    assert.equal(path.getAttribute("class"), null);
  } else {
    assert.equal(path.getAttribute("class"), expectedClass);
  }
}

await acheck("statusIcon and serviceStatusIcon render green done_all for opened and clicked", () => {
  resetAll();
  for (const status of ["opened", "clicked"]) {
    assertStatusSvg(sandbox.statusIcon, status, "0 -960 960 960", "mv-check-green", DONE_ALL_D);
    assertStatusSvg(sandbox.serviceStatusIcon, status, "0 -960 960 960", "mv-check-green", DONE_ALL_D);
  }
});

function assertSplitGreenGraySvg(fn, status) {
  const svg = fn(status);
  assert.equal(svg.tagName, "SVG");
  assert.equal(svg.getAttribute("aria-hidden"), "true");
  assert.equal(svg.getAttribute("viewBox"), "0 -960 960 960");
  assert.equal(svg.children.length, 2);
  assert.equal(svg.children[0].getAttribute("class"), "mv-check-green");
  assert.equal(svg.children[0].getAttribute("d"), DONE_ALL_LEFT_D);
  assert.equal(svg.children[1].getAttribute("class"), "mv-check-muted");
  assert.equal(svg.children[1].getAttribute("d"), DONE_ALL_RIGHT_D);
}

await acheck("statusIcon and serviceStatusIcon render green-gray done_all for tracked", () => {
  resetAll();
  assertSplitGreenGraySvg(sandbox.statusIcon, "tracked");
  assertSplitGreenGraySvg(sandbox.serviceStatusIcon, "tracked");
});

await acheck("statusIcon and serviceStatusIcon render muted done_all for pending", () => {
  resetAll();
  assertStatusSvg(sandbox.statusIcon, "pending", "0 -960 960 960", "mv-check-muted", DONE_ALL_D);
  assertStatusSvg(sandbox.serviceStatusIcon, "pending", "0 -960 960 960", "mv-check-muted", DONE_ALL_D);
});

await acheck("statusIcon and serviceStatusIcon render question mark without class for unknown statuses", () => {
  resetAll();
  for (const status of ["untracked", "unknown-status", "", undefined]) {
    assertStatusSvg(sandbox.statusIcon, status, "0 0 24 24", null, QUESTION_D);
    assertStatusSvg(sandbox.serviceStatusIcon, status, "0 0 24 24", null, QUESTION_D);
  }
});

await acheck("showEmpty sets title, description and visibility", () => {
  resetAll();
  elements.emptyTitle.textContent = "old title";
  elements.emptyDescription.textContent = "old description";
  elements.emptyState.hidden = true;
  elements.messageList.hidden = false;
  sandbox.showEmpty("Custom title", "Custom description");
  assert.equal(elements.emptyTitle.textContent, "Custom title");
  assert.equal(elements.emptyDescription.textContent, "Custom description");
  assert.equal(elements.emptyState.hidden, false);
  assert.equal(elements.messageList.hidden, true);
});

await acheck("setConnection sets text and indicator state", () => {
  resetAll();
  elements.connectionText.textContent = "old";
  elements.connectionIndicator.dataset.state = "old-state";
  sandbox.setConnection("Connected", "active");
  assert.equal(elements.connectionText.textContent, "Connected");
  assert.equal(elements.connectionIndicator.dataset.state, "active");
});

await acheck("setServiceMessage sets text with default and explicit status", () => {
  resetAll();
  elements.serviceConfigMessage.textContent = "old";
  elements.serviceConfigMessage.dataset.state = "warning";
  sandbox.setServiceMessage("Saved");
  assert.equal(elements.serviceConfigMessage.textContent, "Saved");
  assert.equal(elements.serviceConfigMessage.dataset.state, "");
  sandbox.setServiceMessage("Needs attention", "warning");
  assert.equal(elements.serviceConfigMessage.textContent, "Needs attention");
  assert.equal(elements.serviceConfigMessage.dataset.state, "warning");
});

function primeUnavailableState() {
  resetAll();
  state.snapshot = { rows: [{ status: "opened" }] };
  elements.summary.hidden = false;
  elements.filters.hidden = false;
  elements.rowCount.hidden = false;
  elements.messageList.replaceChildren(el());
  elements.lastUpdated.textContent = "old updated";
}

function assertUnavailableCommon() {
  assert.equal(state.snapshot, null);
  assert.equal(elements.summary.hidden, true);
  assert.equal(elements.filters.hidden, true);
  assert.equal(elements.rowCount.hidden, true);
  assert.equal(elements.messageList.children.length, 0);
  assert.equal(elements.lastUpdated.textContent, "Only messages visible in Sent appear here.");
  assert.equal(elements.sectionDescription.textContent, "Status from your current Gmail Sent page");
  assert.equal(elements.emptyState.hidden, false);
  assert.equal(elements.messageList.hidden, true);
}

await acheck("showUnavailable other shows the Sent folder empty state", () => {
  primeUnavailableState();
  sandbox.showUnavailable("other");
  assertUnavailableCommon();
  assert.equal(elements.scopeLabel.textContent, "Gmail");
  assert.equal(elements.connectionText.textContent, "Connected");
  assert.equal(elements.connectionIndicator.dataset.state, "active");
  assert.equal(elements.overviewDescription.textContent, "Open Sent in Gmail to see the tracking status shown on that page.");
  assert.equal(elements.emptyTitle.textContent, "Open your Sent folder");
  assert.equal(elements.emptyDescription.textContent, "The panel reads the messages currently visible in Gmail Sent.");
});

await acheck("showUnavailable loading shows the checking empty state", () => {
  primeUnavailableState();
  sandbox.showUnavailable("loading");
  assertUnavailableCommon();
  assert.equal(elements.scopeLabel.textContent, "Current tab");
  assert.equal(elements.connectionText.textContent, "Checking");
  assert.equal(elements.connectionIndicator.dataset.state, "idle");
  assert.equal(elements.overviewDescription.textContent, "Checking the current tab for tracking status.");
  assert.equal(elements.emptyTitle.textContent, "Checking Gmail");
  assert.equal(elements.emptyDescription.textContent, "Looking for messages and tracking status.");
});

await acheck("showUnavailable error shows the status unavailable empty state", () => {
  primeUnavailableState();
  sandbox.showUnavailable("error");
  assertUnavailableCommon();
  assert.equal(elements.scopeLabel.textContent, "Gmail");
  assert.equal(elements.connectionText.textContent, "Waiting");
  assert.equal(elements.connectionIndicator.dataset.state, "warning");
  assert.equal(elements.overviewDescription.textContent, "Gmail is open, but tracking status is not available yet.");
  assert.equal(elements.emptyTitle.textContent, "Status unavailable");
  assert.equal(elements.emptyDescription.textContent, "Wait for Gmail to load, or reload Gmail after installing the extension, then use Refresh.");
});

await acheck("showUnavailable default falls back to the not on Gmail empty state", () => {
  primeUnavailableState();
  sandbox.showUnavailable(undefined);
  assertUnavailableCommon();
  assert.equal(elements.scopeLabel.textContent, "Current tab");
  assert.equal(elements.connectionText.textContent, "Not on Gmail");
  assert.equal(elements.connectionIndicator.dataset.state, "idle");
  assert.equal(elements.overviewDescription.textContent, "Open Gmail to view the status of sent messages.");
  assert.equal(elements.emptyTitle.textContent, "Open Gmail to get started");
  assert.equal(elements.emptyDescription.textContent, "The panel shows tracking status when your active tab is Gmail Sent.");
});

await acheck("setServiceState sets text with default idle and explicit status", () => {
  resetAll();
  elements.serviceState.textContent = "old";
  elements.serviceState.dataset.state = "old-state";
  sandbox.setServiceState("Not connected");
  assert.equal(elements.serviceState.textContent, "Not connected");
  assert.equal(elements.serviceState.dataset.state, "idle");
  sandbox.setServiceState("Sign-in required", "error");
  assert.equal(elements.serviceState.textContent, "Sign-in required");
  assert.equal(elements.serviceState.dataset.state, "error");
});

await acheck("setPrefsMessage sets text with default empty state and explicit status", () => {
  resetAll();
  elements.trackingPrefsMessage.textContent = "old";
  elements.trackingPrefsMessage.dataset.state = "old-state";
  sandbox.setPrefsMessage("Saved");
  assert.equal(elements.trackingPrefsMessage.textContent, "Saved");
  assert.equal(elements.trackingPrefsMessage.dataset.state, "");
  sandbox.setPrefsMessage("Could not save", "error");
  assert.equal(elements.trackingPrefsMessage.textContent, "Could not save");
  assert.equal(elements.trackingPrefsMessage.dataset.state, "error");
});

await acheck("showServiceEmpty sets title, description and visibility", () => {
  resetAll();
  elements.serviceEmptyTitle.textContent = "old title";
  elements.serviceEmptyDescription.textContent = "old description";
  elements.serviceEmptyState.hidden = true;
  elements.serviceMessageList.hidden = false;
  sandbox.showServiceEmpty("No tracked messages", "Sent mail will appear here.");
  assert.equal(elements.serviceEmptyTitle.textContent, "No tracked messages");
  assert.equal(elements.serviceEmptyDescription.textContent, "Sent mail will appear here.");
  assert.equal(elements.serviceEmptyState.hidden, false);
  assert.equal(elements.serviceMessageList.hidden, true);
});

await acheck("makeElement applies tag, class, and text only when provided", () => {
  resetAll();
  const full = sandbox.makeElement("span", "row-name", "Hello");
  assert.equal(full.tagName, "SPAN");
  assert.equal(full.className, "row-name");
  assert.equal(full.textContent, "Hello");
  const bare = sandbox.makeElement("div");
  assert.equal(bare.className, "");
  assert.equal(bare.textContent, "");
  const zero = sandbox.makeElement("span", "", 0);
  assert.equal(zero.className, "");
  assert.equal(zero.textContent, "0");
});

await acheck("statusCheckSvg renders the same glyphs directly as the wrappers", () => {
  resetAll();
  assertStatusSvg(sandbox.statusCheckSvg, "opened", "0 -960 960 960", "mv-check-green", DONE_ALL_D);
  assertSplitGreenGraySvg(sandbox.statusCheckSvg, "tracked");
  assertStatusSvg(sandbox.statusCheckSvg, "pending", "0 -960 960 960", "mv-check-muted", DONE_ALL_D);
  assertStatusSvg(sandbox.statusCheckSvg, "untracked", "0 0 24 24", null, QUESTION_D);
});

console.log("");
console.log(passed + " passed, " + failed + " failed");
if (failures.length) console.log(failures.join("\n"));
process.exit(failed ? 1 : 0);
