import { ack, fetchIncidents } from './api.js';

const REFRESH_MS = 2000;

const board = document.querySelector('[data-testid="board"]');
const list = document.querySelector('[data-testid="incident-list"]');

const ackedIds = new Set();
const pendingIds = new Set();
let lastIncidents = [];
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

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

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
    board.insertBefore(el, list);
  } else if (!show && existing) {
    existing.remove();
  }
}

function render(incidents) {
  if (!loaded) {
    loaded = true;
    board.querySelector('[data-testid="loader"]')?.remove();
  }

  setEmptyState(incidents.length === 0);

  list.innerHTML = incidents
    .map((i) => {
      const id = escapeHtml(i.id);
      const severity = escapeHtml(i.severity);
      const what = `${escapeHtml(i.service)} · ${escapeHtml(i.region)} · ${escapeHtml(i.summary)}`;
      const openedAt = escapeHtml(i.openedAt);
      const localTime = escapeHtml(formatLocalTime(i.openedAt));
      const action = ackedIds.has(i.id)
        ? '<span data-testid="acked" class="acked">Acked</span>'
        : `<button type="button" data-testid="ack" class="ack"${pendingIds.has(i.id) ? ' disabled' : ''}>Ack</button>`;

      return `<li data-testid="incident-row" data-id="${id}" class="row ${severity}">
        <span class="id">${id}</span>
        <span class="sev">${severity}</span>
        <span class="what">${what}</span>
        <time datetime="${openedAt}">${localTime}</time>
        ${action}
      </li>`;
    })
    .join('');
}

list.addEventListener('click', async (event) => {
  const btn = event.target.closest('[data-testid="ack"]');
  if (!btn) return;
  const row = btn.closest('[data-testid="incident-row"]');
  if (!row) return;
  const id = row.dataset.id;
  if (!id || ackedIds.has(id) || pendingIds.has(id)) return;

  pendingIds.add(id);
  btn.disabled = true;
  try {
    await ack(id);
    ackedIds.add(id);
  } catch (err) {
    console.error('ack failed', id, err);
  } finally {
    pendingIds.delete(id);
    render(lastIncidents);
  }
});

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const page = await fetchIncidents();
    lastIncidents = page.incidents;
    render(lastIncidents);
  } catch (err) {
    console.error('refresh failed', err);
  } finally {
    refreshing = false;
  }
}

await refresh();
setInterval(refresh, REFRESH_MS);
