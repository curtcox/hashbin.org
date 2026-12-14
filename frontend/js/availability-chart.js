// Hourly served-versus-limited chart for a file's payer, beside the bandwidth purchase form
// (S23, todo/availability_stats.md section 5). Limited is striped as well as red, and a table
// view carries the same numbers.
import { escapeHtml } from '/js/html.js';
import { fetchJson, percent } from '/js/availability.js';

const HOURS = 48, WIDTH = 640, HEIGHT = 160, GAP = 2;

/** Last HOURS hours, oldest first, with empty hours filled in as zero. */
export function lastHours(series, now = new Date()) {
  const byHour = new Map(series.map(row => [row.at, row]));
  return Array.from({ length: HOURS }, (_, i) => {
    const at = new Date(now.getTime() - (HOURS - 1 - i) * 3600000).toISOString().slice(0, 13);
    const row = byHour.get(at);
    return { at, served: row?.served || 0, limited: row?.limited || 0, limited_fraction: row?.limited_fraction ?? null };
  });
}

/**
 * Renders the chart, or a note when the caller hasn't paid for the file or nothing was counted.
 * @param {HTMLElement} container where the chart goes
 * @param {string} cid the file
 */
export async function renderAvailabilityChart(container, cid) {
  let data;
  try { data = await fetchJson(`/api/content/${encodeURIComponent(cid)}/availability?series=hourly`); }
  catch { container.textContent = 'Availability numbers are not available for this file.'; return; }
  if (!data.series) { container.textContent = 'Hourly numbers are shown to people who paid to store or serve this file.'; return; }
  const hours = lastHours(data.series);
  const max = Math.max(1, ...hours.map(h => h.served + h.limited));
  const step = WIDTH / hours.length, barWidth = Math.max(2, step - GAP);
  const scale = value => value / max * (HEIGHT - 4);
  const bars = hours.map((h, i) => {
    const x = (i * step).toFixed(1), served = scale(h.served), limited = scale(h.limited);
    const label = `${h.at}:00 UTC — ${h.served} served, ${h.limited} limited (${percent(h.limited_fraction)})`;
    return `<g><title>${escapeHtml(label)}</title>
      <rect x="${x}" y="0" width="${step.toFixed(1)}" height="${HEIGHT}" fill="transparent"></rect>
      ${h.served ? `<rect class="chart-served" x="${x}" y="${(HEIGHT - served).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${served.toFixed(1)}" rx="2"></rect>` : ''}
      ${h.limited ? `<rect class="chart-limited" x="${x}" y="${(HEIGHT - served - limited - (h.served ? GAP : 0)).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${limited.toFixed(1)}" rx="2"></rect>` : ''}</g>`;
  }).join('');
  const rows = hours.filter(h => h.served || h.limited).reverse()
    .map(h => `<tr><td>${escapeHtml(h.at)}:00</td><td class="number">${h.served.toLocaleString()}</td><td class="number">${h.limited.toLocaleString()}</td><td class="number">${escapeHtml(percent(h.limited_fraction))}</td></tr>`).join('');
  // eslint-disable-next-line no-unsanitized/property -- labels and dates are escaped; every other value is numeric
  container.innerHTML = `<p class="availability-legend"><span class="swatch chart-served-swatch"></span> Served
      <span class="swatch chart-limited-swatch"></span> Limited (429) · last ${HOURS} hours, highest hour ${max.toLocaleString()} requests</p>
    <svg class="availability-chart" viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="none" role="img"
      aria-label="Requests served and limited per hour over the last ${HOURS} hours">
      <defs><pattern id="limited-stripes" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="6" height="6" fill="var(--color-error)"></rect><rect width="3" height="6" fill="#fca5a5"></rect></pattern></defs>
      <line x1="0" y1="${HEIGHT - 0.5}" x2="${WIDTH}" y2="${HEIGHT - 0.5}" class="chart-baseline"></line>${bars}</svg>
    <details><summary>Table view</summary>${rows ? `<table class="availability-table"><thead><tr><th scope="col">Hour (UTC)</th>
      <th scope="col">Served</th><th scope="col">Limited</th><th scope="col">Share limited</th></tr></thead><tbody>${rows}</tbody></table>`
      : '<p>No requests were counted in the last 48 hours.</p>'}</details>`;
}
