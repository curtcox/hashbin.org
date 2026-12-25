// Prepaid download reservations and the availability counts reported with them (S23,
// todo/availability_stats.md). Kept apart from content-metadata.js, which calls these while
// holding blockConcurrencyWhile.
//
// The counts live inside the `download-budget` row, which a granted reservation writes anyway:
// counts that ride a granted reservation cost no extra row write, so served downloads stay
// within the prepaid allowance's cost model. Only reports that ride a refusal or an idle flush
// write the row on their own (one write each). Hourly and daily buckets are bounded maps in that
// row: 14 days of hours and 400 days of days, about 40 KB at most.
import { COST_POLICY, DOWNLOAD_PRICE_DOLLARS, downloadAllowance, singleReservations } from '../utils/cost-policy.js';
import { readCostSafety } from '../utils/cost-safety-state.js';
import { emptyCounts, validReport, REPORT_FIELDS, LIMIT_REASONS } from '../utils/availability-report.js';
import { activeSupplierUrls } from './supplier-redirects.js';
import { DAY_MS } from '../utils/units.js';

const HOUR_DAYS = 14;
const DAY_LIMIT = 400;
const SEEN_IDS = 32;
// Counts are stored as flat arrays in this field order, to keep the row small.
const ORDER = Object.entries(REPORT_FIELDS).flatMap(([group, keys]) => keys.map(key => [group, key]));

const hourKey = date => date.toISOString().slice(0, 13);
const dayKey = date => date.toISOString().slice(0, 10);
const live = content => content && !content.deleted_at && new Date(content.expires_at).getTime() > Date.now();
const flat = counts => ORDER.map(([group, key]) => counts[group][key]);
const addFlat = (into = ORDER.map(() => 0), add) => into.map((n, i) => n + (add[i] || 0));
function counts(values = []) {
  const result = emptyCounts();
  ORDER.forEach(([group, key], i) => { result[group][key] = values[i] || 0; });
  return result;
}

function purchasedRemaining(content, budget, now = Date.now()) {
  return (content.rate_limit_records || []).filter(p => new Date(p.expires_at).getTime() > now)
    .map(p => ({ id: p.record_id, left: Math.max(0, Math.min(p.max_requests || 0,
      Math.floor((p.price_cents || 0) / 100 / DOWNLOAD_PRICE_DOLLARS)) - (budget.purchases[p.record_id] || 0)) }));
}

/** The stored download budget, or a fresh one. */
export function loadBudget(stored) {
  return stored || { reserved: 0, purchases: {} };
}

// Reservations are deducted BEFORE serving and never returned. Isolate eviction
// can waste allowance but cannot create extra allowance. Serialize reservations
// across all colos; each lease lasts at most a minute for takedowns/brakes.
/**
 * How many included downloads to reserve next. The downloads an upload's flat price pays for go
 * one at a time, so none is lost with an idle isolate; its price covers a reservation each, and
 * `budget.singles` counts them so there are never more. The rest go in batches.
 */
function nextIncluded(content, budget) {
  const remaining = Math.max(0, downloadAllowance(content) - budget.reserved);
  const singles = Math.max(0, singleReservations(content) - (budget.singles || 0));
  if (remaining > singles) return { count: Math.min(COST_POLICY.leaseSize, remaining - singles), single: 0 };
  return remaining ? { count: 1, single: 1 } : { count: 0, single: 0 };
}

/**
 * Reserves up to one lease of downloads for the content Worker. Changes `budget` only when it
 * grants a lease; the caller writes it then.
 * @returns {Promise<{ body: object, status: number, granted: boolean }>}
 */
export async function reserveDownloads(env, content, budget, funded = false) {
  const refuse = (status, extra = {}) => ({ body: { count: 0, ...extra }, status, granted: false });
  if (!content || content.deleted_at || !Number.isFinite(new Date(content.expires_at).getTime()) || new Date(content.expires_at).getTime() <= Date.now()) {
    // An expired file names its verified suppliers so 256t.us can redirect (B10).
    const suppliers = await activeSupplierUrls(env, content);
    return refuse(404, suppliers.length ? { suppliers } : {});
  }
  if (content.disputed || content.contested) return refuse(451);
  const included = nextIncluded(content, budget);
  let { count } = included;
  let purchase = null;
  // Bandwidth purchases prepay a finite request count at DOWNLOAD_PRICE_DOLLARS or more.
  let safety;
  try { safety = await readCostSafety(env); }
  catch { return refuse(503); }
  if (safety.hard_stop) return refuse(503);
  if (!count) {
    const purchases = purchasedRemaining(content, budget);
    // The brake withholds purchased requests from everyone but funded requesters.
    if (safety.brake && !funded) return refuse(429, { reason: purchases.some(p => p.left) ? 'brake' : 'allowance' });
    purchase = purchases.find(p => p.left);
    if (!purchase) return refuse(429, { reason: 'allowance' });
    count = Math.min(COST_POLICY.leaseSize, purchase.left);
    budget.purchases[purchase.id] = (budget.purchases[purchase.id] || 0) + count;
  } else {
    budget.reserved += count;
    if (included.single) budget.singles = (budget.singles || 0) + 1;
  }
  return { status: 200, granted: true, body: { count, source: purchase ? 'purchased' : 'included',
    expires_at: Math.min(Date.now() + COST_POLICY.leaseSeconds * 1000, new Date(content.expires_at).getTime()),
    allowance: downloadAllowance(content), reserved: budget.reserved } };
}

/**
 * Adds one report from the content Worker to `budget.avail`. Reports for deleted or expired
 * content are accepted and dropped; a repeated id is accepted once.
 * @param {object} content the content record
 * @param {object} budget the download budget, changed in place
 * @param {unknown} raw the report
 * @param {Date} now when it arrived
 * @returns {'invalid'|'dropped'|'duplicate'|'recorded'} 'recorded' means budget must be written
 */
export function recordAvailability(content, budget, raw, now = new Date()) {
  const report = validReport(raw);
  if (!report) return 'invalid';
  if (!live(content)) return 'dropped';
  const avail = budget.avail ||= { since: now.toISOString(), seen: [], h: {}, d: {} };
  if (avail.seen.includes(report.id)) return 'duplicate';
  avail.seen = [...avail.seen, report.id].slice(-SEEN_IDS);
  const values = flat(report), hour = hourKey(now), day = dayKey(now);
  avail.total = addFlat(avail.total, values);
  avail.h[hour] = addFlat(avail.h[hour], values);
  avail.d[day] = addFlat(avail.d[day], values);
  const oldestHour = hourKey(new Date(now - HOUR_DAYS * DAY_MS)), oldestDay = dayKey(new Date(now - DAY_LIMIT * DAY_MS));
  for (const key of Object.keys(avail.h)) if (key < oldestHour) delete avail.h[key];
  for (const key of Object.keys(avail.d)) if (key < oldestDay) delete avail.d[key];
  return 'recorded';
}

function summarize(values) {
  const c = counts(values);
  const served = c.served.included + c.served.purchased + c.served.funded;
  const limited = LIMIT_REASONS.reduce((total, reason) => total + c.limited[reason], 0);
  return { served, limited, limited_fraction: served + limited ? limited / (served + limited) : null,
    limited_by: { ...c.limited }, served_by: { ...c.served },
    unavailable: c.unavailable.gone + c.unavailable.legal + c.unavailable.error };
}
const since = (map, first) => Object.entries(map || {}).filter(([key]) => key >= first);
const sum = rows => rows.reduce((total, [, values]) => addFlat(total, values), undefined);

/**
 * Availability windows, remaining allowance and (when asked) the hourly or daily series.
 * @param {object} content the content record
 * @param {object} budget the download budget
 * @param {'hourly'|'daily'|null} series which buckets to include, if any
 * @param {Date} now the time windows end at
 */
export function availabilityStats(content, budget, series = null, now = new Date()) {
  const avail = budget.avail || { h: {}, d: {} };
  const week = summarize(sum(since(avail.d, dayKey(new Date(now - 6 * DAY_MS)))));
  const included = Math.max(0, downloadAllowance(content) - budget.reserved);
  const purchased = purchasedRemaining(content, budget, now.getTime()).reduce((n, p) => n + p.left, 0);
  const rate = week.served / (7 * DAY_MS);
  const stats = {
    counted_since: avail.since || null,
    windows: { '24h': summarize(sum(since(avail.h, hourKey(new Date(now - 23 * 3600000))))), '7d': week,
      '30d': summarize(sum(since(avail.d, dayKey(new Date(now - 29 * DAY_MS))))), lifetime: summarize(avail.total) },
    allowance: { included_remaining: included, purchased_remaining: purchased,
      projected_exhaustion_at: rate && included + purchased ? new Date(now.getTime() + (included + purchased) / rate).toISOString() : null },
    fixable_limited_7d: week.limited_by.allowance + week.limited_by.brake
  };
  if (series === 'hourly' || series === 'daily') {
    stats.series = Object.entries(series === 'hourly' ? avail.h : avail.d).sort(([a], [b]) => a < b ? -1 : 1)
      .map(([at, values]) => ({ at, ...summarize(values) }));
  }
  return stats;
}
