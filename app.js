import { ack, fetchIncidents } from './api.js';

const REFRESH_MS = 2000;

const board = document.querySelector('[data-testid="board"]');
const list = document.querySelector('[data-testid="incident-list"]');
const panel = document.querySelector('[data-testid="incident-panel"]');

const ackedIds = new Set();
const pendingIds = new Set();
const rowById = new Map();
const incidentById = new Map();

let selectedId = null;
let renderedPanelKey = null;
let loaded = false;
let refreshing = false;

const timeFormatter = new Intl.DateTimeFormat(undefined, {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function formatLocalTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return timeFormatter.format(date);
}

function setEmptyState(show) {
  const existing = board.querySelector('[data-testid="empty"]');
  if (show && !existing) {
    const el = document.createElement('p');
    el.dataset.testid = 'empty';
    el.className = 'empty';
    el.textContent = 'No incidents tonight.';
    board.insertBefore(el, board.querySelector('.layout'));
  } else if (!show && existing) {
    existing.remove();
  }
}

function updateRow(li, incident) {
  const isSelected = incident.id === selectedId;
  li.className = `row ${incident.severity}${isSelected ? ' selected' : ''}`;
  li.querySelector('.id').textContent = incident.id;
  li.querySelector('.sev').textContent = incident.severity;
  li.querySelector('.what').textContent = `${incident.service} · ${incident.region} · ${incident.summary}`;
  const timeEl = li.querySelector('time');
  timeEl.setAttribute('datetime', incident.openedAt);
  timeEl.textContent = formatLocalTime(incident.openedAt);

  const statusCell = li.querySelector('.status');
  const existingAcked = statusCell.querySelector('[data-testid="acked"]');
  if (ackedIds.has(incident.id)) {
    if (!existingAcked) {
      statusCell.textContent = '';
      const badge = document.createElement('span');
      badge.dataset.testid = 'acked';
      badge.className = 'acked';
      badge.textContent = 'Acked';
      statusCell.appendChild(badge);
    }
  } else if (existingAcked) {
    statusCell.textContent = '';
  }
}

function createRow(incident) {
  const li = document.createElement('li');
  li.dataset.testid = 'incident-row';
  li.dataset.id = incident.id;
  li.tabIndex = 0;

  const idSpan = document.createElement('span');
  idSpan.className = 'id';
  const sevSpan = document.createElement('span');
  sevSpan.className = 'sev';
  const whatSpan = document.createElement('span');
  whatSpan.className = 'what';
  const timeEl = document.createElement('time');
  const statusSpan = document.createElement('span');
  statusSpan.className = 'status';

  li.append(idSpan, sevSpan, whatSpan, timeEl, statusSpan);
  updateRow(li, incident);
  return li;
}

function renderPanel() {
  if (!selectedId || !incidentById.has(selectedId)) {
    renderedPanelKey = null;
    panel.hidden = true;
    panel.textContent = '';
    return;
  }

  const incident = incidentById.get(selectedId);
  const nextKey = `${incident.id}|${ackedIds.has(incident.id)}|${pendingIds.has(incident.id)}`;
  if (renderedPanelKey === nextKey && !panel.hidden) {
    const panelTime = panel.querySelector('time');
    if (panelTime) {
      panelTime.setAttribute('datetime', incident.openedAt);
      panelTime.textContent = formatLocalTime(incident.openedAt);
    }
    return;
  }
  renderedPanelKey = nextKey;

  panel.hidden = false;
  panel.textContent = '';

  const head = document.createElement('div');
  head.className = 'panel-head';

  const title = document.createElement('h2');
  title.className = 'panel-id';
  title.textContent = incident.id;

  const sev = document.createElement('span');
  sev.className = `sev ${incident.severity}`;
  sev.textContent = incident.severity;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'panel-close';
  closeBtn.setAttribute('aria-label', 'Close incident panel');
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => {
    const prev = selectedId;
    selectedId = null;
    if (prev && rowById.has(prev) && incidentById.has(prev)) {
      updateRow(rowById.get(prev), incidentById.get(prev));
    }
    renderPanel();
  });

  head.append(title, sev, closeBtn);

  const meta = document.createElement('dl');
  meta.className = 'panel-meta';
  const fields = [
    ['Service', incident.service],
    ['Region', incident.region],
    ['Summary', incident.summary],
  ];
  for (const [label, value] of fields) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    meta.append(dt, dd);
  }
  const dtTime = document.createElement('dt');
  dtTime.textContent = 'Opened';
  const ddTime = document.createElement('dd');
  const timeEl = document.createElement('time');
  timeEl.setAttribute('datetime', incident.openedAt);
  timeEl.textContent = formatLocalTime(incident.openedAt);
  ddTime.appendChild(timeEl);
  meta.append(dtTime, ddTime);

  const actions = document.createElement('div');
  actions.className = 'panel-actions';
  if (ackedIds.has(incident.id)) {
    const badge = document.createElement('span');
    badge.className = 'acked';
    badge.textContent = `Acked ${incident.id}`;
    actions.appendChild(badge);
  } else {
    const ackBtn = document.createElement('button');
    ackBtn.type = 'button';
    ackBtn.dataset.testid = 'panel-ack';
    ackBtn.dataset.id = incident.id;
    ackBtn.className = 'ack';
    ackBtn.disabled = pendingIds.has(incident.id);
    ackBtn.textContent = pendingIds.has(incident.id) ? `Acking ${incident.id}…` : `Ack ${incident.id}`;
    actions.appendChild(ackBtn);
  }

  panel.append(head, meta, actions);
}

function render(incidents) {
  if (!loaded) {
    loaded = true;
    board.querySelector('[data-testid="loader"]')?.remove();
  }

  setEmptyState(incidents.length === 0);

  const nextIds = new Set(incidents.map((i) => i.id));
  for (const [id, li] of rowById.entries()) {
    if (!nextIds.has(id)) {
      li.remove();
      rowById.delete(id);
      incidentById.delete(id);
    }
  }

  // Reconcile from bottom to top so prepending new incidents never detaches existing rows.
  let nextSibling = null;
  for (let idx = incidents.length - 1; idx >= 0; idx -= 1) {
    const incident = incidents[idx];
    incidentById.set(incident.id, incident);
    let li = rowById.get(incident.id);
    if (li) {
      updateRow(li, incident);
      if (li.nextSibling !== nextSibling) {
        list.insertBefore(li, nextSibling);
      }
    } else {
      li = createRow(incident);
      rowById.set(incident.id, li);
      list.insertBefore(li, nextSibling);
    }
    nextSibling = li;
  }

  renderPanel();
}

function selectRow(id) {
  if (!id || !incidentById.has(id)) return;
  const prev = selectedId;
  selectedId = id;
  if (prev && prev !== id && rowById.has(prev) && incidentById.has(prev)) {
    updateRow(rowById.get(prev), incidentById.get(prev));
  }
  if (rowById.has(id)) {
    updateRow(rowById.get(id), incidentById.get(id));
  }
  renderPanel();
}

list.addEventListener('click', (event) => {
  const row = event.target.closest('[data-testid="incident-row"]');
  if (!row) return;
  selectRow(row.dataset.id);
});

list.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const row = event.target.closest('[data-testid="incident-row"]');
  if (!row) return;
  event.preventDefault();
  selectRow(row.dataset.id);
});

panel.addEventListener('click', async (event) => {
  const btn = event.target.closest('[data-testid="panel-ack"]');
  if (!btn) return;
  const id = btn.dataset.id;
  if (!id || ackedIds.has(id) || pendingIds.has(id)) return;

  pendingIds.add(id);
  renderPanel();
  try {
    await ack(id);
    ackedIds.add(id);
  } catch (err) {
    console.error('ack failed', id, err);
  } finally {
    pendingIds.delete(id);
    if (rowById.has(id) && incidentById.has(id)) {
      updateRow(rowById.get(id), incidentById.get(id));
    }
    renderPanel();
  }
});

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const page = await fetchIncidents();
    render(page.incidents);
  } catch (err) {
    console.error('refresh failed', err);
  } finally {
    refreshing = false;
  }
}

await refresh();
setInterval(refresh, REFRESH_MS);
