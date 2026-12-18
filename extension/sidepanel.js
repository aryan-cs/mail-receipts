const elements = {
  refreshButton: document.getElementById('refreshButton'),
  scopeLabel: document.getElementById('scopeLabel'),
  connectionIndicator: document.getElementById('connectionIndicator'),
  connectionText: document.getElementById('connectionText'),
  overviewDescription: document.getElementById('overviewDescription'),
  summary: document.getElementById('summary'),
  openedCount: document.getElementById('openedCount'),
  waitingCount: document.getElementById('waitingCount'),
  visibleCount: document.getElementById('visibleCount'),
  sectionDescription: document.getElementById('sectionDescription'),
  rowCount: document.getElementById('rowCount'),
  filters: document.getElementById('filters'),
  messageList: document.getElementById('messageList'),
  emptyState: document.getElementById('emptyState'),
  emptyTitle: document.getElementById('emptyTitle'),
  emptyDescription: document.getElementById('emptyDescription'),
  lastUpdated: document.getElementById('lastUpdated'),
  serviceState: document.getElementById('serviceState'),
  serviceDescription: document.getElementById('serviceDescription'),
  serviceDeliveryWarning: document.getElementById('serviceDeliveryWarning'),
  serviceSettings: document.getElementById('serviceSettings'),
  serviceConfigForm: document.getElementById('serviceConfigForm'),
  serviceUrl: document.getElementById('serviceUrl'),
  serviceToken: document.getElementById('serviceToken'),
  toggleServiceTokenButton: document.getElementById('toggleServiceTokenButton'),
  serviceTokenHint: document.getElementById('serviceTokenHint'),
  saveServiceButton: document.getElementById('saveServiceButton'),
  serviceConfigMessage: document.getElementById('serviceConfigMessage'),
  serviceRefreshButton: document.getElementById('serviceRefreshButton'),
  serviceListDescription: document.getElementById('serviceListDescription'),
  serviceMessageList: document.getElementById('serviceMessageList'),
  serviceEmptyState: document.getElementById('serviceEmptyState'),
  serviceEmptyTitle: document.getElementById('serviceEmptyTitle'),
  serviceEmptyDescription: document.getElementById('serviceEmptyDescription'),
  globalTrackingToggle: document.getElementById('globalTrackingToggle'),
  linkTrackingToggle: document.getElementById('linkTrackingToggle'),
  autoTrackToggle: document.getElementById('autoTrackToggle'),
  reminder24Toggle: document.getElementById('reminder24Toggle'),
  reminder48Toggle: document.getElementById('reminder48Toggle'),
  reminder72Toggle: document.getElementById('reminder72Toggle'),
  trackingPrefsMessage: document.getElementById('trackingPrefsMessage'),
  serviceStats: document.getElementById('serviceStats'),
  svcTotalCount: document.getElementById('svcTotalCount'),
  svcOpenedCount: document.getElementById('svcOpenedCount'),
  svcClickedCount: document.getElementById('svcClickedCount'),
  svcUnopenedCount: document.getElementById('svcUnopenedCount'),
  serviceSearch: document.getElementById('serviceSearch'),
  serviceFilters: document.getElementById('serviceFilters'),
};

const state = {
  activeTabId: null,
  snapshot: null,
  filter: 'all',
  generation: 0,
  serviceConfig: null,
  serviceRows: [],
  serviceGeneration: 0,
  settingsGeneration: 0,
  serviceEventTimer: null,
  serviceFilter: 'all',
  serviceSearchText: '',
  serviceDetails: {},
  settingsLoaded: false,
  tokenVisible: false,
  showingSavedToken: false,
  revealedSavedToken: '',
};

function isGmailUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'mail.google.com';
  } catch {
    return false;
  }
}

function setConnection(text, status) {
  elements.connectionText.textContent = text;
  elements.connectionIndicator.dataset.state = status;
}

function showEmpty(title, description) {
  elements.emptyTitle.textContent = title;
  elements.emptyDescription.textContent = description;
  elements.emptyState.hidden = false;
  elements.messageList.hidden = true;
}

function showUnavailable(kind) {
  state.snapshot = null;
  elements.summary.hidden = true;
  elements.filters.hidden = true;
  elements.rowCount.hidden = true;
  elements.messageList.replaceChildren();
  elements.lastUpdated.textContent = 'Only messages visible in Sent appear here.';

  if (kind === 'other') {
    elements.scopeLabel.textContent = 'Gmail';
    setConnection('Connected', 'active');
    elements.overviewDescription.textContent = 'Open Sent in Gmail to see the tracking status shown on that page.';
    elements.sectionDescription.textContent = 'Status from your current Gmail Sent page';
    showEmpty('Open your Sent folder', 'The panel reads the messages currently visible in Gmail Sent.');
  } else if (kind === 'loading') {
    elements.scopeLabel.textContent = 'Current tab';
    setConnection('Checking', 'idle');
    elements.overviewDescription.textContent = 'Checking the current tab for tracking status.';
    elements.sectionDescription.textContent = 'Status from your current Gmail Sent page';
    showEmpty('Checking Gmail', 'Looking for messages and tracking status.');
  } else if (kind === 'error') {
    elements.scopeLabel.textContent = 'Gmail';
    setConnection('Waiting', 'warning');
    elements.overviewDescription.textContent = 'Gmail is open, but tracking status is not available yet.';
    elements.sectionDescription.textContent = 'Status from your current Gmail Sent page';
    showEmpty('Status unavailable', 'Wait for Gmail to load, or reload Gmail after installing the extension, then use Refresh.');
  } else {
    elements.scopeLabel.textContent = 'Current tab';
    setConnection('Not on Gmail', 'idle');
    elements.overviewDescription.textContent = 'Open Gmail to view the status of sent messages.';
    elements.sectionDescription.textContent = 'Status from your current Gmail Sent page';
    showEmpty('Open Gmail to get started', 'The panel shows tracking status when your active tab is Gmail Sent.');
  }
}

function statusLabel(status) {
  switch (status) {
    case 'clicked': return 'Link clicked';
    case 'opened': return 'Opened';
    case 'tracked': return 'Awaiting open';
    case 'untracked': return 'Not tracked';
    default: return 'Status unavailable';
  }
}

// Official Material Symbols Outlined glyphs: full done_all in gray before
// send and in green once opened or clicked, plus one muted check (24 grid)
// after send, so all three states read at the same size.
const DONE_ALL_FULL_PATH = "M268-240 42-466l57-56 170 170 56 56-57 56Zm226 0L268-466l56-57 170 170 368-368 56 57-424 424Zm0-226-57-56 198-198 57 56-198 198Z";
const DONE_ALL_LEFT_PATH = "M268-240 42-466l57-56 170 170 56 56-57 56Zm226-226-57-56 198-198 57 56-198 198Z";
const DONE_ALL_RIGHT_PATH = "M494-240 268-466l56-57 170 170 368-368 56 57-424 424Z";
const QUESTION_MARK_PATH = "M10.6 16Q10.6 13.97 10.96 13.09Q11.32 12.2 12.5 11.15Q13.53 10.25 14.06 9.59Q14.6 8.93 14.6 8.07Q14.6 7.05 13.91 6.38Q13.22 5.7 12 5.7Q10.72 5.7 10.06 6.47Q9.4 7.25 9.12 8.05L6.55 6.95Q7.08 5.35 8.47 4.17Q9.88 3 12 3Q14.62 3 16.04 4.46Q17.45 5.92 17.45 7.97Q17.45 9.22 16.91 10.11Q16.38 11 15.22 12.12Q14 13.3 13.74 13.91Q13.47 14.53 13.47 16ZM12 22Q11.18 22 10.59 21.41Q10 20.82 10 20Q10 19.18 10.59 18.59Q11.18 18 12 18Q12.82 18 13.41 18.59Q14 19.18 14 20Q14 20.82 13.41 21.41Q12.82 22 12 22Z";

function statusCheckSvg(status) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const addPath = (d, className, transform) => {
    const path = document.createElementNS(namespace, 'path');
    path.setAttribute('d', d);
    if (className) path.setAttribute('class', className);
    if (transform) path.setAttribute('transform', transform);
    svg.append(path);
  };
  if (status === 'opened' || status === 'clicked') {
    svg.setAttribute('viewBox', '0 -960 960 960');
    addPath(DONE_ALL_FULL_PATH, 'mv-check-green');
  } else if (status === 'tracked' || status === 'unopened') {
    svg.setAttribute('viewBox', '0 -960 960 960');
    addPath(DONE_ALL_LEFT_PATH, 'mv-check-green');
    addPath(DONE_ALL_RIGHT_PATH, 'mv-check-muted');
  } else if (status === 'pending') {
    svg.setAttribute('viewBox', '0 -960 960 960');
    addPath(DONE_ALL_FULL_PATH, 'mv-check-muted');
  } else {
    svg.setAttribute('viewBox', '0 0 24 24');
    addPath(QUESTION_MARK_PATH);
  }
  return svg;
}

function statusIcon(status) {
  return statusCheckSvg(status);
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function normalizedSources(sources) {
  if (!Array.isArray(sources)) return [];
  return [...new Set(sources.filter(source => typeof source === 'string'))];
}

function sourceLabel(source) {
  if (source === 'trackmailbox') return 'TrackMailBox';
  if (source === 'mailsuite') return 'MailSuite';
  return source;
}

function makeMessage(row) {
  const status = ['clicked', 'opened', 'tracked', 'untracked'].includes(row.status) ? row.status : 'unknown';
  const item = makeElement('li', 'message-card');
  item.dataset.status = status;

  const top = makeElement('div', 'message-topline');
  const mark = makeElement('span', 'status-mark');
  mark.setAttribute('aria-hidden', 'true');
  mark.append(statusIcon(status));
  const copy = makeElement('div', 'message-copy');
  const subject = makeElement('p', 'message-subject', typeof row.subject === 'string' && row.subject.trim() ? row.subject.trim() : 'Subject not shown');
  subject.title = subject.textContent;
  copy.append(subject);
  if (typeof row.recipient === 'string' && row.recipient.trim()) {
    const recipient = makeElement('p', 'message-recipient', row.recipient.trim());
    recipient.title = recipient.textContent;
    copy.append(recipient);
  }
  top.append(mark, copy);
  item.append(top);

  const statusRow = makeElement('div', 'message-status-row');
  statusRow.append(makeElement('span', 'status-label', statusLabel(status)));
  const counts = [];
  if (Number.isFinite(row.openCount) && row.openCount > 0) counts.push(`${row.openCount} ${row.openCount === 1 ? 'open' : 'opens'}`);
  if (Number.isFinite(row.clickCount) && row.clickCount > 0) counts.push(`${row.clickCount} ${row.clickCount === 1 ? 'click' : 'clicks'}`);
  if (counts.length) statusRow.append(makeElement('span', 'event-count', counts.join(' · ')));
  item.append(statusRow);

  const sources = normalizedSources(row.sources);
  const dateText = typeof row.dateText === 'string' ? row.dateText.trim() : '';
  if (sources.length || dateText) {
    const meta = makeElement('div', 'message-meta');
    sources.forEach(source => meta.append(makeElement('span', 'source-tag', sourceLabel(source))));
    if (dateText) {
      if (sources.length) meta.append(makeElement('span', 'meta-separator'));
      meta.append(makeElement('span', 'message-date', dateText));
    }
    item.append(meta);
  }
  return item;
}

function filteredRows(rows) {
  if (state.filter === 'opened') return rows.filter(row => row.status === 'opened' || row.status === 'clicked');
  if (state.filter === 'waiting') return rows.filter(row => row.status === 'tracked');
  return rows;
}

function renderRows() {
  const rows = Array.isArray(state.snapshot?.rows) ? state.snapshot.rows : [];
  const visible = filteredRows(rows);
  const fragment = document.createDocumentFragment();
  for (const row of visible) fragment.append(makeMessage(row));
  elements.messageList.replaceChildren(fragment);
  elements.messageList.hidden = visible.length === 0;
  if (visible.length) {
    elements.emptyState.hidden = true;
  } else if (rows.length === 0) {
    showEmpty('No statuses on this page', 'Tracked messages will appear after their status is shown in Gmail Sent.');
  } else {
    showEmpty('No matching messages', 'Choose another filter to see the statuses on this page.');
  }
  elements.rowCount.textContent = String(visible.length);
}

function renderSnapshot(snapshot) {
  if (!snapshot || snapshot.type !== 'SNAPSHOT' || !isGmailUrl(snapshot.url)) {
    showUnavailable('error');
    return;
  }
  if (snapshot.view !== 'sent') {
    showUnavailable('other');
    return;
  }
  state.snapshot = snapshot;
  const rows = Array.isArray(snapshot.rows) ? snapshot.rows : [];
  const opened = rows.filter(row => row.status === 'opened' || row.status === 'clicked').length;
  const waiting = rows.filter(row => row.status === 'tracked').length;
  elements.scopeLabel.textContent = 'Gmail Sent';
  setConnection('Connected', 'active');
  elements.overviewDescription.textContent = 'Tracking status from messages visible on your current Sent page.';
  elements.sectionDescription.textContent = 'Current page in Gmail Sent';
  elements.openedCount.textContent = String(opened);
  elements.waitingCount.textContent = String(waiting);
  elements.visibleCount.textContent = String(rows.length);
  elements.summary.hidden = false;
  elements.filters.hidden = rows.length === 0;
  elements.rowCount.hidden = rows.length === 0;
  if (Number.isFinite(snapshot.capturedAt)) {
    elements.lastUpdated.textContent = `Last checked ${new Date(snapshot.capturedAt).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit', timeZoneName: 'short'})} · Only visible Sent rows appear here.`;
  } else {
    elements.lastUpdated.textContent = 'Only messages visible in Sent appear here.';
  }
  renderRows();
}

async function serviceRequest(type, payload = {}) {
  if (!globalThis.chrome?.runtime?.sendMessage) throw new Error('Extension messaging is unavailable.');
  const response = await chrome.runtime.sendMessage({type, ...payload});
  if (!response || response.ok !== true) {
    const error = new Error(typeof response?.error === 'string' && response.error.trim()
      ? response.error
      : 'The tracking service did not return a usable response.');
    if (Number.isFinite(response?.status)) error.status = response.status;
    throw error;
  }
  return response.data;
}

function normalizeServiceUrl(value) {
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error('Enter a valid service URL.');
  }
  const localHttpHosts = new Set(['localhost', '127.0.0.1']);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && localHttpHosts.has(parsed.hostname))) {
    throw new Error('Use an HTTPS URL. HTTP is allowed only for localhost.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Remove any username, password, query, or fragment from the service URL.');
  }
  if (parsed.pathname !== '/') {
    throw new Error('Enter the Worker URL without a path.');
  }
  return {
    url: parsed.origin,
    permissionPattern: `${parsed.protocol}//${parsed.hostname}/*`,
  };
}

function setServiceState(text, status = 'idle') {
  elements.serviceState.textContent = text;
  elements.serviceState.dataset.state = status;
}

function updateDeliveryWarning(config) {
  if (config?.deliverySupported === false) {
    elements.serviceDeliveryWarning.textContent = typeof config.deliveryWarning === 'string' && config.deliveryWarning.trim()
      ? config.deliveryWarning.trim()
      : 'This local service cannot receive tracking pixels from recipients. Sending tracked emails is disabled for this service.';
    elements.serviceDeliveryWarning.hidden = false;
  } else {
    elements.serviceDeliveryWarning.textContent = '';
    elements.serviceDeliveryWarning.hidden = true;
  }
}

function setConfiguredServiceState() {
  const config = state.serviceConfig;
  if (config?.deliverySupported === false) {
    setServiceState('Local test only', 'warning');
  } else if (config?.connected === false) {
    setServiceState('Live updates offline', 'warning');
  } else if (config?.connected === true) {
    setServiceState('Live updates on', 'active');
  } else {
    setServiceState('Connected', 'active');
  }
}

function setServiceMessage(text, status = '') {
  elements.serviceConfigMessage.textContent = text;
  elements.serviceConfigMessage.dataset.state = status;
}

function showServiceEmpty(title, description) {
  elements.serviceEmptyTitle.textContent = title;
  elements.serviceEmptyDescription.textContent = description;
  elements.serviceEmptyState.hidden = false;
  elements.serviceMessageList.hidden = true;
}

function syncTokenVisibilityUi() {
  const visible = Boolean(state.tokenVisible);
  elements.serviceToken.type = visible ? 'text' : 'password';
  const btn = elements.toggleServiceTokenButton;
  if (!btn) return;
  btn.setAttribute('aria-pressed', String(visible));
  btn.setAttribute('aria-label', visible ? 'Hide API token' : 'Show API token');
  btn.title = visible ? 'Hide token' : 'Show token';
  const openIcon = typeof btn.querySelector === 'function' ? btn.querySelector('.eye-open-icon') : null;
  const offIcon = typeof btn.querySelector === 'function' ? btn.querySelector('.eye-off-icon') : null;
  if (openIcon?.toggleAttribute) openIcon.toggleAttribute('hidden', visible);
  if (offIcon?.toggleAttribute) offIcon.toggleAttribute('hidden', !visible);
}

function resetTokenVisibility() {
  if (state.showingSavedToken && elements.serviceToken.value === state.revealedSavedToken) {
    elements.serviceToken.value = '';
  }
  state.tokenVisible = false;
  state.showingSavedToken = false;
  state.revealedSavedToken = '';
  syncTokenVisibilityUi();
}

async function readSavedTokenForReveal() {
  if (globalThis.chrome?.storage?.local?.get) {
    try {
      const stored = await chrome.storage.local.get('serviceConfig');
      const token = stored?.serviceConfig?.apiToken;
      if (typeof token === 'string' && token) return token;
    } catch { /* Fall through to runtime message. */ }
  }
  const data = await serviceRequest('SERVICE_REVEAL_TOKEN');
  return typeof data?.apiToken === 'string' ? data.apiToken : '';
}

async function toggleServiceTokenVisibility() {
  setServiceMessage('');
  if (state.tokenVisible) {
    resetTokenVisibility();
    return;
  }
  const previousUrl = state.serviceConfig?.serviceUrl || '';
  let sameUrl = false;
  try {
    sameUrl = normalizeServiceUrl(elements.serviceUrl.value).url === normalizeServiceUrl(previousUrl).url;
  } catch {
    sameUrl = false;
  }
  if (!elements.serviceToken.value && state.serviceConfig?.hasApiToken && sameUrl) {
    try {
      const token = await readSavedTokenForReveal();
      if (token) {
        elements.serviceToken.value = token;
        state.showingSavedToken = true;
        state.revealedSavedToken = token;
      }
    } catch (error) {
      setServiceMessage(error.message || 'Could not reveal the saved API token.', 'error');
      return;
    }
  }
  state.tokenVisible = true;
  syncTokenVisibilityUi();
}

function updateServiceTokenHint() {
  const previousUrl = state.serviceConfig?.serviceUrl || '';
  let sameUrl = false;
  try {
    sameUrl = normalizeServiceUrl(elements.serviceUrl.value).url === normalizeServiceUrl(previousUrl).url;
  } catch {
    sameUrl = false;
  }
  if (!sameUrl && state.showingSavedToken && elements.serviceToken.value === state.revealedSavedToken) {
    resetTokenVisibility();
  }
  const hasSavedToken = Boolean(state.serviceConfig?.hasApiToken && sameUrl);
  elements.serviceToken.placeholder = hasSavedToken ? '••••••••••••••••••••••••' : 'Paste token';
  if (elements.serviceToken.dataset) {
    elements.serviceToken.dataset.saved = hasSavedToken ? 'true' : 'false';
  }
  elements.serviceTokenHint.textContent = hasSavedToken
    ? 'The saved token stays masked. Leave this blank to keep it for this URL.'
    : 'Enter the API token for this service URL.';
}

function serviceStatus(row) {
  const opens = Number(row.openCount);
  const clicks = Number(row.clickCount);
  if ((Number.isFinite(clicks) && clicks > 0)) return 'clicked';
  if ((Number.isFinite(opens) && opens > 0) || row.firstOpenAt || row.lastOpenAt) return 'opened';
  if (!row.sentAt || Date.parse(row.sentAt) > Date.now()) return 'pending';
  return 'tracked';
}

function serviceStatusLabel(status) {
  if (status === 'clicked') return 'Link clicked';
  if (status === 'opened') return 'Opened';
  if (status === 'tracked') return 'Awaiting open';
  if (status === 'pending') return 'Pending send';
  return 'Status unavailable';
}

function serviceStatusIcon(status) {
  return statusCheckSvg(status);
}

function serviceRecipients(value) {
  const display = item => {
    if (typeof item === 'string') return item.trim();
    if (!item || typeof item !== 'object') return '';
    return [item.name, item.email].filter(part => typeof part === 'string' && part.trim()).join(' ');
  };
  if (Array.isArray(value)) return value.map(display).filter(Boolean).join(', ');
  if (typeof value === 'string') return value.trim();
  return display(value);
}

function serviceDate(value) {
  if (value === null || value === undefined || value === '') return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString([], {month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'});
}

function makeServiceMessage(row) {
  const status = serviceStatus(row);
  const item = makeElement('li', 'service-message-card');
  item.dataset.status = status;

  const top = makeElement('div', 'service-message-topline');
  const mark = makeElement('span', 'service-status-mark');
  mark.setAttribute('aria-hidden', 'true');
  mark.append(serviceStatusIcon(status));

  const copy = makeElement('div', 'service-message-copy');
  const subjectText = typeof row.subject === 'string' && row.subject.trim()
    ? row.subject.trim()
    : 'Subject not shown';
  const subject = makeElement('p', 'service-subject', subjectText);
  subject.title = subjectText;
  copy.append(subject);

  const recipientText = serviceRecipients(row.recipients);
  if (recipientText) {
    const recipient = makeElement('p', 'service-recipient', recipientText);
    recipient.title = recipientText;
    copy.append(recipient);
  }
  top.append(mark, copy);
  item.append(top);

  const statusRow = makeElement('div', 'service-status-row');
  statusRow.append(makeElement('span', 'service-status-label', serviceStatusLabel(status)));
  const openCount = Number(row.openCount);
  const clickCount = Number(row.clickCount);
  const counts = [];
  if (Number.isSafeInteger(openCount) && openCount > 0) counts.push(`${openCount} ${openCount === 1 ? 'open' : 'opens'}`);
  if (Number.isSafeInteger(clickCount) && clickCount > 0) counts.push(`${clickCount} ${clickCount === 1 ? 'click' : 'clicks'}`);
  if (counts.length) statusRow.append(makeElement('span', 'service-event-count', counts.join(' · ')));
  item.append(statusRow);

  const meta = makeElement('div', 'service-meta');
  const sentDate = serviceDate(row.sentAt);
  const createdDate = serviceDate(row.createdAt);
  if (sentDate) meta.append(makeElement('span', '', `${status === 'pending' && Date.parse(row.sentAt) > Date.now() ? 'Scheduled' : 'Sent'} ${sentDate}`));
  else if (createdDate) meta.append(makeElement('span', '', `Created ${createdDate}`));
  const firstOpen = serviceDate(row.firstOpenAt);
  const lastOpen = serviceDate(row.lastOpenAt);
  if (firstOpen) meta.append(makeElement('span', '', `First open ${firstOpen}`));
  if (lastOpen && lastOpen !== firstOpen) meta.append(makeElement('span', '', `Last open ${lastOpen}`));
  if (meta.childElementCount) item.append(meta);

  const detailWrap = makeElement('div', 'service-detail-wrap');
  const detailButton = makeElement('button', 'secondary-button service-detail-button', 'Details');
  detailButton.type = 'button';
  detailButton.setAttribute('aria-expanded', 'false');
  const detailBody = makeElement('div', 'service-detail-body');
  detailBody.hidden = true;
  detailButton.addEventListener('click', () => { void toggleServiceDetail(row, detailButton, detailBody); });
  detailWrap.append(detailButton, detailBody);
  item.append(detailWrap);
  return item;
}

function renderServiceStats(rows) {
  const all = Array.isArray(rows) ? rows : [];
  let opened = 0;
  let clicked = 0;
  let unopened = 0;
  for (const row of all) {
    const status = serviceStatus(row);
    if (status === 'clicked') clicked++;
    if (status === 'opened' || status === 'clicked') opened++;
    if (status === 'tracked') unopened++;
  }
  elements.svcTotalCount.textContent = String(all.length);
  elements.svcOpenedCount.textContent = String(opened);
  elements.svcClickedCount.textContent = String(clicked);
  elements.svcUnopenedCount.textContent = String(unopened);
  elements.serviceStats.hidden = all.length === 0;
}

function filteredServiceRows(rows) {
  const query = state.serviceSearchText.trim().toLowerCase();
  return rows.filter(row => {
    const status = serviceStatus(row);
    if (state.serviceFilter === 'opened' && status !== 'opened') return false;
    if (state.serviceFilter === 'clicked' && status !== 'clicked') return false;
    if (state.serviceFilter === 'unopened' && status !== 'tracked') return false;
    if (state.serviceFilter === 'pending' && status !== 'pending') return false;
    if (!query) return true;
    return [row.subject, serviceRecipients(row.recipients)].join(' ').toLowerCase().includes(query);
  });
}

function timelineLabel(entry) {
  switch (entry?.type) {
    case 'created': return 'Created';
    case 'sent': return 'Sent';
    case 'opened': return 'Opened';
    case 'clicked': return 'Link clicked';
    default: return 'Event';
  }
}

function renderServiceDetail(detailBody, detail) {
  detailBody.replaceChildren();
  const stats = makeElement('div', 'service-detail-stats');
  const openCount = Number(detail.openCount);
  const clickCount = Number(detail.clickCount);
  stats.append(makeElement('span', '', `${Number.isFinite(openCount) ? openCount : 0} opens`));
  stats.append(makeElement('span', '', `${Number.isFinite(clickCount) ? clickCount : 0} clicks`));
  detailBody.append(stats);

  const hasLinks = Array.isArray(detail.links) && detail.links.length > 0;
  if (hasLinks) {
    detailBody.append(makeElement('p', 'service-detail-heading', 'Links'));
    const list = makeElement('ul', 'service-detail-links');
    for (const link of detail.links) {
      const li = makeElement('li');
      const urlEl = makeElement('span', 'service-detail-link-url', typeof link.url === 'string' ? link.url : '');
      urlEl.title = urlEl.textContent;
      li.append(urlEl);
      const count = Number(link.clickCount);
      const countText = `${Number.isFinite(count) ? count : 0} clicks` +
        (link.lastClickedAt ? ` · last ${serviceDate(link.lastClickedAt)}` : '');
      li.append(makeElement('span', 'service-detail-link-count', countText));
      list.append(li);
    }
    detailBody.append(list);
  }

  if (Array.isArray(detail.timeline) && detail.timeline.length) {
    detailBody.append(makeElement('p', 'service-detail-heading', 'Timeline'));
    const list = makeElement('ol', 'service-timeline');
    for (const entry of detail.timeline) {
      const li = makeElement('li');
      li.append(makeElement('span', 'timeline-event', timelineLabel(entry)));
      const metaParts = [serviceDate(entry.at) || ''];
      const platform = typeof entry.platform === 'string' ? entry.platform.trim() : '';
      const device = typeof entry.device === 'string' ? entry.device.trim() : '';
      const clientPart = platform && device ? `${platform} on ${device}` : (platform || device);
      const context = [entry.location, clientPart, entry.network].filter(value => typeof value === 'string' && value.trim()).join(' · ');
      if (context) metaParts.push(context);
      li.append(makeElement('span', 'timeline-time', metaParts.filter(Boolean).join(' · ')));
      if (entry.type === 'clicked' && typeof entry.url === 'string' && entry.url) {
        const urlEl = makeElement('span', 'timeline-url', entry.url);
        urlEl.title = entry.url;
        li.append(urlEl);
      }
      list.append(li);
    }
    detailBody.append(list);
  } else if (!hasLinks) {
    detailBody.append(makeElement('p', 'service-detail-empty', 'No activity recorded yet.'));
  }
}

async function toggleServiceDetail(row, button, detailBody) {
  const opening = detailBody.hidden;
  detailBody.hidden = !opening;
  button.setAttribute('aria-expanded', String(opening));
  button.textContent = opening ? 'Hide details' : 'Details';
  if (!opening) return;
  const id = typeof row.id === 'string' ? row.id : '';
  if (!id) {
    detailBody.replaceChildren(makeElement('p', 'service-detail-empty', 'Details are not available for this record.'));
    return;
  }
  const cached = state.serviceDetails[id];
  if (cached?.detail) {
    renderServiceDetail(detailBody, cached.detail);
    return;
  }
  detailBody.replaceChildren(makeElement('p', 'service-detail-empty', 'Loading details…'));
  try {
    const detail = await serviceRequest('SERVICE_DETAIL', {id});
    if (!detail || typeof detail !== 'object') throw new Error('The service returned incomplete details.');
    state.serviceDetails[id] = {detail};
    if (!detailBody.hidden) renderServiceDetail(detailBody, detail);
  } catch (error) {
    detailBody.replaceChildren(makeElement('p', 'service-detail-empty', error.message || 'Details are unavailable.'));
  }
}

function renderServiceRows(rows) {
  renderServiceStats(rows);
  const visible = filteredServiceRows(rows);
  const fragment = document.createDocumentFragment();
  visible.forEach(row => fragment.append(makeServiceMessage(row)));
  elements.serviceMessageList.replaceChildren(fragment);
  if (visible.length) {
    elements.serviceMessageList.hidden = false;
    elements.serviceEmptyState.hidden = true;
    elements.serviceListDescription.textContent = `${visible.length} ${visible.length === 1 ? 'record' : 'records'} from your service`;
  } else {
    elements.serviceMessageList.hidden = true;
    if (rows.length === 0) {
      showServiceEmpty('No tracked messages yet', 'Messages tracked by your service will appear here after they are sent.');
    } else {
      showServiceEmpty('No matching messages', 'Try a different search or filter.');
    }
    elements.serviceListDescription.textContent = 'Records from your configured service';
  }
}

function applySettings(settings) {
  if (!settings || typeof settings !== 'object') return;
  const map = [
    ['globalTrackingEnabled', elements.globalTrackingToggle],
    ['linkTrackingEnabled', elements.linkTrackingToggle],
    ['autoTrackEnabled', elements.autoTrackToggle],
    ['reminder24Enabled', elements.reminder24Toggle],
    ['reminder48Enabled', elements.reminder48Toggle],
    ['reminder72Enabled', elements.reminder72Toggle],
  ];
  for (const [key, el] of map) {
    if (el && typeof settings[key] === 'boolean') el.checked = settings[key];
  }
  state.settingsLoaded = true;
}

function setTrackingPrefsEnabled(enabled) {
  for (const el of [elements.globalTrackingToggle, elements.linkTrackingToggle, elements.autoTrackToggle, elements.reminder24Toggle, elements.reminder48Toggle, elements.reminder72Toggle]) {
    if (el) el.disabled = !enabled;
  }
}

function setPrefsMessage(text, status = '') {
  elements.trackingPrefsMessage.textContent = text;
  elements.trackingPrefsMessage.dataset.state = status;
}

function serviceConfigured() {
  const config = state.serviceConfig;
  return Boolean(config?.serviceUrl && config.hasApiToken && config.permissionGranted !== false);
}

async function loadTrackingSettings() {
  if (!serviceConfigured()) {
    setTrackingPrefsEnabled(false);
    return;
  }
  const generation = ++state.settingsGeneration;
  try {
    const settings = await serviceRequest('SERVICE_GET_SETTINGS');
    if (generation !== state.settingsGeneration) return;
    applySettings(settings);
    setTrackingPrefsEnabled(true);
    setPrefsMessage('');
  } catch (error) {
    if (generation !== state.settingsGeneration) return;
    setTrackingPrefsEnabled(false);
    setPrefsMessage(error.message || 'Tracking preferences are unavailable.', 'error');
  }
}

async function updateSetting(key, value, toggle) {
  const generation = ++state.settingsGeneration;
  setPrefsMessage('Saving…');
  try {
    const settings = await serviceRequest('SERVICE_UPDATE_SETTINGS', {settings: {[key]: value}});
    if (generation !== state.settingsGeneration) return;
    applySettings(settings);
    setPrefsMessage('Saved.');
  } catch (error) {
    if (generation !== state.settingsGeneration) return;
    if (toggle) toggle.checked = !value;
    setPrefsMessage(error.message || 'Could not save that preference.', 'error');
  }
}

async function loadServiceRows() {
  const generation = ++state.serviceGeneration;
  const config = state.serviceConfig;
  if (!config?.serviceUrl) {
    elements.serviceRefreshButton.disabled = false;
    elements.serviceSettings.open = true;
    setServiceState('Not configured', 'idle');
    showServiceEmpty('Set up your service', 'Enter the service URL and API token, then choose Save service.');
    return;
  }
  if (!config.hasApiToken) {
    elements.serviceRefreshButton.disabled = false;
    elements.serviceSettings.open = true;
    setServiceState('Token needed', 'warning');
    showServiceEmpty('Add an API token', 'Enter the token for this service URL and choose Save service.');
    return;
  }
  if (config.permissionGranted === false) {
    elements.serviceRefreshButton.disabled = false;
    elements.serviceSettings.open = true;
    setServiceState('Permission needed', 'warning');
    showServiceEmpty('Allow service access', 'Save the service again to grant this extension access to its URL.');
    return;
  }

  setServiceState('Refreshing', 'idle');
  elements.serviceRefreshButton.disabled = true;
  try {
    const data = await serviceRequest('SERVICE_LIST');
    if (generation !== state.serviceGeneration) return;
    if (!data || !Array.isArray(data.rows)) throw new Error('The service returned an unexpected message list.');
    state.serviceRows = data.rows;
    // A fresh list can carry new opens or clicks, so any cached message
    // detail is stale. Clearing it here forces Details to refetch.
    state.serviceDetails = {};
    setConfiguredServiceState();
    elements.serviceSettings.open = false;
    renderServiceRows(state.serviceRows);
    elements.serviceDescription.textContent = 'Live opens and reminders from your tracking service.';
    void loadTrackingSettings();
  } catch (error) {
    if (generation !== state.serviceGeneration) return;
    const keptRows = Array.isArray(state.serviceRows) ? state.serviceRows : [];
    const authFailure = error?.status === 401 || error?.status === 403;
    if (keptRows.length && !authFailure) {
      // Transient failure: keep the last good list on screen and say so,
      // instead of blanking tracked mail the user was just looking at.
      // Auth failures still clear, since the saved credentials may be wrong.
      setServiceState('Unavailable', 'warning');
      setServiceMessage(`${error.message || 'Could not refresh the service list.'} Showing the last loaded list.`, 'error');
      elements.serviceListDescription.textContent = 'Showing the last loaded list; the refresh failed.';
      return;
    }
    state.serviceRows = [];
    renderServiceStats([]);
    setTrackingPrefsEnabled(false);
    elements.serviceMessageList.replaceChildren();
    setServiceState('Unavailable', 'warning');
    elements.serviceSettings.open = true;
    showServiceEmpty('Could not load service messages', error.message || 'Check the service URL and API token, then try again.');
    elements.serviceListDescription.textContent = 'Records from your configured service';
  } finally {
    if (generation === state.serviceGeneration) elements.serviceRefreshButton.disabled = false;
  }
}

async function loadServiceConfig() {
  setServiceState('Checking', 'idle');
  try {
    const config = await serviceRequest('SERVICE_GET_CONFIG');
    if (!config || typeof config !== 'object') throw new Error('The service configuration response was incomplete.');
    state.serviceConfig = config;
    elements.serviceUrl.value = typeof config.serviceUrl === 'string' ? config.serviceUrl : '';
    updateDeliveryWarning(config.serviceUrl ? config : null);
    updateServiceTokenHint();
    void loadTrackingSettings();
    if (config.serviceUrl) {
      await loadServiceRows();
    } else {
      elements.serviceSettings.open = true;
      setServiceState('Not configured', 'idle');
      elements.serviceDescription.textContent = 'Connect the Worker to show tracked mail, live opens, and reminders.';
      showServiceEmpty('Set up your service', 'Enter the service URL and API token, then choose Save service.');
    }
  } catch (error) {
    state.serviceConfig = null;
    updateDeliveryWarning(null);
    elements.serviceSettings.open = true;
    setServiceState('Unavailable', 'warning');
    showServiceEmpty('Setup status unavailable', error.message || 'Could not read the saved service configuration.');
    setServiceMessage(error.message || 'Could not read saved configuration.', 'error');
  }
}

async function saveServiceConfig(event) {
  event.preventDefault();
  setServiceMessage('');

  let endpoint;
  try {
    endpoint = normalizeServiceUrl(elements.serviceUrl.value);
  } catch (error) {
    setServiceMessage(error.message, 'error');
    elements.serviceUrl.focus();
    return;
  }

  const apiToken = (state.showingSavedToken && elements.serviceToken.value === state.revealedSavedToken)
    ? ''
    : elements.serviceToken.value.trim();
  const previousUrl = state.serviceConfig?.serviceUrl || '';
  let isSameUrl = false;
  try {
    isSameUrl = normalizeServiceUrl(previousUrl).url === endpoint.url;
  } catch {
    isSameUrl = false;
  }
  if (!apiToken && !(state.serviceConfig?.hasApiToken && isSameUrl)) {
    setServiceMessage('Enter an API token for this service URL.', 'error');
    elements.serviceToken.focus();
    return;
  }

  if (!chrome.permissions?.request) {
    setServiceMessage('This extension cannot request access to custom service URLs.', 'error');
    return;
  }

  elements.saveServiceButton.disabled = true;
  elements.saveServiceButton.textContent = 'Requesting access…';
  try {
    // Keep this permission request directly in the explicit Save gesture.
    const granted = await chrome.permissions.request({origins: [endpoint.permissionPattern]});
    if (!granted) throw new Error('Service access was not granted. The configuration was not saved.');

    await serviceRequest('SERVICE_CONFIGURE', {
      serviceUrl: endpoint.url,
      apiToken,
    });
    const data = await serviceRequest('SERVICE_GET_CONFIG');
    state.serviceConfig = data;
    updateDeliveryWarning(data);
    elements.serviceUrl.value = typeof data.serviceUrl === 'string' ? data.serviceUrl : endpoint.url;
    elements.serviceToken.value = '';
    resetTokenVisibility();
    updateServiceTokenHint();
    setServiceMessage('Service configuration saved.', '');
    setConfiguredServiceState();
    await loadServiceRows();
  } catch (error) {
    setServiceState('Unavailable', 'warning');
    setServiceMessage(error.message || 'Could not save this service configuration.', 'error');
  } finally {
    elements.saveServiceButton.disabled = false;
    elements.saveServiceButton.textContent = 'Save service';
  }
}

async function refreshGmail() {
  const generation = ++state.generation;
  state.activeTabId = null;
  elements.refreshButton.classList.add('is-busy');
  elements.refreshButton.disabled = true;
  showUnavailable('loading');
  try {
    if (!globalThis.chrome?.tabs?.query) {
      showUnavailable('not-gmail');
      return;
    }
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    if (generation !== state.generation) return;
    state.activeTabId = tab?.id ?? null;
    if (!tab || !Number.isInteger(tab.id)) {
      showUnavailable('not-gmail');
      return;
    }
    // tabs.query may omit tab.url without broad host access. Ask the Gmail
    // content script first; its snapshot carries the URL we validate below.
    const snapshot = await chrome.tabs.sendMessage(tab.id, {type: 'GET_SNAPSHOT'});
    if (generation !== state.generation) return;
    renderSnapshot(snapshot);
  } catch {
    // No reply means there is no Gmail content script on the active tab.
    if (generation === state.generation) showUnavailable('not-gmail');
  } finally {
    if (generation === state.generation) {
      elements.refreshButton.classList.remove('is-busy');
      elements.refreshButton.disabled = false;
    }
  }
}

function refreshAll() {
  void refreshGmail();
  if (state.serviceConfig) void loadServiceRows();
  else void loadServiceConfig();
}

function queueServiceRefresh() {
  clearTimeout(state.serviceEventTimer);
  state.serviceEventTimer = setTimeout(() => { void loadServiceRows(); }, 120);
}

elements.refreshButton.addEventListener('click', refreshAll);
elements.serviceRefreshButton.addEventListener('click', () => {
  if (state.serviceConfig) void loadServiceRows();
  else void loadServiceConfig();
});
elements.serviceConfigForm.addEventListener('submit', saveServiceConfig);
elements.serviceUrl.addEventListener('input', updateServiceTokenHint);
elements.toggleServiceTokenButton?.addEventListener('click', () => { void toggleServiceTokenVisibility(); });
elements.filters.addEventListener('click', event => {
  const button = event.target.closest('button[data-filter]');
  if (!button) return;
  state.filter = button.dataset.filter;
  for (const filter of elements.filters.querySelectorAll('button[data-filter]')) {
    const active = filter === button;
    filter.classList.toggle('is-active', active);
    filter.setAttribute('aria-pressed', String(active));
  }
  renderRows();
});

elements.serviceSearch.addEventListener('input', () => {
  state.serviceSearchText = elements.serviceSearch.value;
  renderServiceRows(state.serviceRows);
});
elements.serviceFilters.addEventListener('click', event => {
  const button = event.target.closest('button[data-service-filter]');
  if (!button) return;
  state.serviceFilter = button.dataset.serviceFilter;
  for (const filter of elements.serviceFilters.querySelectorAll('button[data-service-filter]')) {
    const active = filter === button;
    filter.classList.toggle('is-active', active);
    filter.setAttribute('aria-pressed', String(active));
  }
  renderServiceRows(state.serviceRows);
});

const settingToggles = [
  ['globalTrackingEnabled', elements.globalTrackingToggle],
  ['linkTrackingEnabled', elements.linkTrackingToggle],
  ['autoTrackEnabled', elements.autoTrackToggle],
  ['reminder24Enabled', elements.reminder24Toggle],
  ['reminder48Enabled', elements.reminder48Toggle],
  ['reminder72Enabled', elements.reminder72Toggle],
];
for (const [key, toggle] of settingToggles) {
  if (toggle) toggle.addEventListener('change', () => { void updateSetting(key, toggle.checked, toggle); });
}

if (globalThis.chrome?.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (message?.type === 'SNAPSHOT_UPDATED' && sender?.tab?.id === state.activeTabId) {
      renderSnapshot(message.snapshot);
      return;
    }
    if (message?.type === 'SERVICE_OPEN_EVENT' || message?.type === 'SERVICE_CLICK_EVENT' || message?.type === 'SERVICE_SENT_CONFIRMED') {
      queueServiceRefresh();
      return;
    }
    if (message?.type === 'SERVICE_CONNECTION_STATUS' && state.serviceConfig?.serviceUrl) {
      state.serviceConfig.connected = Boolean(message.connected);
      setConfiguredServiceState();
    }
  });
  chrome.tabs.onActivated.addListener(() => { void refreshGmail(); });
  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (tabId === state.activeTabId && (changeInfo.status === 'complete' || changeInfo.url)) void refreshGmail();
  });
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshAll();
});

void refreshGmail();
void loadServiceConfig();
