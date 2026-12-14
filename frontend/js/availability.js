// Availability numbers for a file: served versus refused with 429, and why (S23,
// todo/availability_stats.md section 5). Used by info.html's card and /dashboard/availability/.
import { escapeHtml } from '/js/html.js';

export const REASONS = {
  allowance: 'The file\'s included and purchased requests were used up. Buying bandwidth fixes this.',
  brake: 'The cost brake withheld purchased requests. An administrator releases it; funded downloads bypass it.',
  requester: 'One requester asked more than 30 times a minute. Downloads paid from a download budget avoid this limit.',
  budget: 'The requester\'s own download budget ran out. They can raise their caps or add funds.'
};
const WINDOWS = { '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days' };

/** Percentage text for a fraction, or "no traffic". */
export function percent(fraction) {
  return fraction === null || fraction === undefined ? 'no traffic' : `${Math.round(fraction * 1000) / 10}%`;
}

/** Signed in, the account's own numbers (cost to cover, series); otherwise the public ones. */
export async function fetchJson(url) {
  let response;
  try {
    const { authenticatedFetch } = await import('/js/utils.js');
    response = await authenticatedFetch(url);
  } catch { response = await fetch(url); }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.message || body.error || `Request failed (${response.status})`), { status: response.status, body });
  }
  return response.json();
}

/**
 * A served-versus-limited bar with the numbers in text, so color is never the only cue.
 * @param {string} label the window's name
 * @param {object} window { served, limited, limited_fraction }
 */
export function windowRow(label, window) {
  const total = window.served + window.limited;
  const servedWidth = total ? Math.round(window.served / total * 100) : 0;
  return `<div class="availability-row">
    <span class="availability-label">${escapeHtml(label)}</span>
    <span class="availability-bar" aria-hidden="true">
      <span class="availability-served" style="width: ${servedWidth}%"></span><span class="availability-limited" style="width: ${total ? 100 - servedWidth : 0}%"></span>
    </span>
    <span class="availability-text">${window.served.toLocaleString()} served · ${window.limited.toLocaleString()} limited (${escapeHtml(percent(window.limited_fraction))})</span>
  </div>`;
}

function reasonList(window) {
  const rows = Object.entries(window.limited_by).filter(([, n]) => n > 0)
    .map(([reason, n]) => `<li><strong>${escapeHtml(reason)}</strong>: ${n.toLocaleString()} — ${escapeHtml(REASONS[reason] || '')}</li>`);
  return rows.length ? `<p>Why requests were limited in the last 7 days:</p><ul class="availability-reasons">${rows.join('')}</ul>` : '';
}

/** Link to the bandwidth purchase form, pre-filled with last week's refused requests. */
export function buyLink(cid, cost) {
  const requests = cost?.['7d_limited_requests'] || 0;
  return `/dashboard/uploads/detail?cid=${encodeURIComponent(cid)}${requests ? `&requests=${requests}` : ''}#purchase-form-card`;
}

/**
 * Renders the availability card for one CID into container.
 * @param {HTMLElement} container where the card goes
 * @param {string} cid the file
 * @param {string|null} limitedReason the reason a 429 gave, when the page was opened from one
 */
export async function renderAvailabilityCard(container, cid, limitedReason = null) {
  const banner = limitedReason && REASONS[limitedReason]
    ? `<div class="alert alert-warning" role="status"><strong>Your download was rate limited (${escapeHtml(limitedReason)}).</strong> <span>${escapeHtml(REASONS[limitedReason])}</span></div>` : '';
  let data;
  try { data = await fetchJson(`/api/content/${encodeURIComponent(cid)}/availability`); }
  catch (error) {
    const message = error.body?.error === 'not_tracked' ? error.body.message : 'Availability numbers are not available for this file.';
    // eslint-disable-next-line no-unsanitized/property -- banner and message are escaped
    container.innerHTML = `${banner}<p class="availability-note">${escapeHtml(message)}</p>`;
    return;
  }
  const week = data.windows['7d'];
  const allowance = data.allowance;
  const actions = [];
  if (week.limited_by.allowance + week.limited_by.brake > 0 || limitedReason === 'allowance') {
    const price = data.cost_to_cover ? ` (last week's refusals: $${(data.cost_to_cover.price_cents / 100).toFixed(2)})` : '';
    actions.push(`<a class="btn btn-secondary" href="${escapeHtml(buyLink(cid, data.cost_to_cover))}">Buy bandwidth${escapeHtml(price)}</a>`);
  }
  if (week.limited_by.requester + week.limited_by.budget > 0 || ['requester', 'budget'].includes(limitedReason)) {
    actions.push(`<a class="btn btn-secondary" href="https://256t.us/a/${encodeURIComponent(cid)}">Use your download budget</a>`);
  }
  // eslint-disable-next-line no-unsanitized/property -- windowRow, reasonList and actions escape every API value; the rest is numeric
  container.innerHTML = `${banner}
    ${Object.entries(WINDOWS).map(([key, label]) => windowRow(label, data.windows[key])).join('')}
    ${reasonList(week)}
    <p>Remaining: ${allowance.included_remaining.toLocaleString()} included and ${allowance.purchased_remaining.toLocaleString()} purchased requests${allowance.projected_exhaustion_at
    ? `, used up around ${escapeHtml(new Date(allowance.projected_exhaustion_at).toLocaleDateString())} at last week's rate` : ''}.</p>
    ${actions.length ? `<p class="availability-actions">${actions.join(' ')}</p>` : ''}
    <p class="availability-note">Counts are at least these numbers: up to about a minute of traffic per edge location can be missing.
      Requests refused by the network firewall (5 per 10 seconds per address) never reach HashBin and are not counted.</p>`;
}

/**
 * The signed-in account's paid files with their 7-day numbers.
 * @param {URLSearchParams} query sort, order, role, limited_only, limit, offset
 */
export function fetchUserAvailability(query) {
  return fetchJson(`/api/user/availability?${query}`);
}
