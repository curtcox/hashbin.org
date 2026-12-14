// /dashboard/availability/: the account's paid files with served versus limited numbers (S23).
import { requireAuth } from '/js/auth-gate.js';
import { escapeHtml } from '/js/html.js';
import { fetchUserAvailability, percent, buyLink, REASONS } from '/js/availability.js';

await requireAuth();

const params = new URLSearchParams(location.search);
const controls = { sort: document.getElementById('sort'), role: document.getElementById('role'), limited: document.getElementById('limited-only') };
controls.sort.value = params.get('sort') || 'last_paid_at';
controls.role.value = params.get('role') || '';
controls.limited.checked = params.get('limited_only') === 'true';

function query() {
  const q = new URLSearchParams({ sort: controls.sort.value });
  if (controls.role.value) q.set('role', controls.role.value);
  if (controls.limited.checked) q.set('limited_only', 'true');
  return q;
}

function row(item) {
  const short = `${item.cid.slice(0, 12)}…`;
  const file = `<a href="/info.html?cid=${encodeURIComponent(item.cid)}#availability" title="${escapeHtml(item.cid)}"><code>${escapeHtml(short)}</code></a>`;
  if (!item.tracked) {
    return `<tr><td>${file}</td><td>${escapeHtml(item.roles.join(', '))}</td><td colspan="5">Not counted (inline or no longer stored)</td></tr>`;
  }
  const w = item.window;
  const reasons = Object.entries(w.limited_by).filter(([, n]) => n > 0)
    .map(([reason, n]) => `<span title="${escapeHtml(REASONS[reason])}">${escapeHtml(reason)} ${n.toLocaleString()}</span>`).join(', ') || '—';
  const fixable = w.limited_by.allowance + w.limited_by.brake > 0;
  const action = fixable ? `<a href="${escapeHtml(buyLink(item.cid, item.cost_to_cover))}">Buy bandwidth ($${(item.cost_to_cover.price_cents / 100).toFixed(2)})</a>` : '';
  const remaining = item.allowance.included_remaining + item.allowance.purchased_remaining;
  return `<tr><td>${file}</td><td>${escapeHtml(item.roles.join(', '))}</td>
    <td class="number">${w.served.toLocaleString()}</td>
    <td class="number">${w.limited.toLocaleString()} (${escapeHtml(percent(w.limited_fraction))})</td>
    <td>${reasons}</td><td class="number">${remaining.toLocaleString()}</td><td>${action}</td></tr>`;
}

async function load() {
  const status = document.getElementById('status');
  const table = document.getElementById('table');
  const q = query();
  history.replaceState(null, '', `?${q}`);
  status.textContent = 'Loading…';
  try {
    const data = await fetchUserAvailability(q);
    // eslint-disable-next-line no-unsanitized/property -- row() escapes every API string; the rest is numeric
    document.getElementById('rows').innerHTML = data.items.map(row).join('');
    table.hidden = data.items.length === 0;
    status.textContent = data.items.length ? `${data.total} file${data.total === 1 ? '' : 's'}` +
      (data.paid_total > data.considered ? ` (of the ${data.considered} most recently paid; ${data.paid_total} in all)` : '')
      : controls.limited.checked ? 'No file had more than 10% of its requests limited by allowance or the brake.' : 'You haven\'t paid to store or serve any files yet.';
  } catch (error) {
    table.hidden = true;
    status.textContent = `Could not load availability: ${error.message}`;
  }
}

for (const control of Object.values(controls)) control.addEventListener('change', load);
load();
