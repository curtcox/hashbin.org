// Prepaid download reservations and the availability counts reported with them (S23,
// todo/availability_stats.md). Kept apart from content-metadata.js, which calls these with its
// storage while holding blockConcurrencyWhile.
import { COST_POLICY, DOWNLOAD_PRICE_DOLLARS, downloadAllowance } from '../utils/cost-policy.js';
import { readCostSafety } from '../utils/cost-safety-state.js';
import { addCounts, emptyCounts, validReport, LIMIT_REASONS } from '../utils/availability-report.js';

const HOUR_DAYS = 14;
const DAY_LIMIT = 400;
const SEEN_IDS = 32;
const PRUNE_BATCH = 100;
const DAY_MS = 86400000;

const hourKey = date => `avail:h:${date.toISOString().slice(0, 13)}`;
const dayKey = date => `avail:d:${date.toISOString().slice(0, 10)}`;
const live = content => content && !content.deleted_at && new Date(content.expires_at).getTime() > Date.now();

function purchasedRemaining(content, budget, now = Date.now()) {
  return (content.rate_limit_records || []).filter(p => new Date(p.expires_at).getTime() > now)
    .map(p => ({ id: p.record_id, left: Math.max(0, Math.min(p.max_requests || 0,
      Math.floor((p.price_cents || 0) / 100 / DOWNLOAD_PRICE_DOLLARS)) - (budget.purchases[p.record_id] || 0)) }));
}

// Reservations are deducted BEFORE serving and never returned. Isolate eviction
// can waste allowance but cannot create extra allowance. Serialize reservations
// across all colos; each lease lasts at most a minute for takedowns/brakes.
/**
 * Reserves up to one lease of downloads for the content Worker.
 * @returns {Promise<Response>} { count, expires_at, source } or a refusal with { count: 0, reason? }
 */
export async function reserveDownloads(storage, env, funded = false) {
  const content = await storage.get('content');
  if (!content || content.deleted_at || !Number.isFinite(new Date(content.expires_at).getTime()) || new Date(content.expires_at).getTime() <= Date.now()) {
    return Response.json({ count: 0 }, { status: 404 });
  }
  if (content.disputed || content.contested) return Response.json({ count: 0 }, { status: 451 });
  const budget = (await storage.get('download-budget')) || { reserved: 0, purchases: {} };
  const remaining = Math.max(0, downloadAllowance(content) - budget.reserved);
  let count = Math.min(COST_POLICY.leaseSize, remaining);
  let source = 'included';
  budget.reserved += count;
  // Bandwidth purchases prepay a finite request count at DOWNLOAD_PRICE_DOLLARS or more.
  let safety;
  try { safety = await readCostSafety(env); }
  catch { return Response.json({ count: 0 }, { status: 503 }); }
  if (safety.hard_stop) return Response.json({ count: 0 }, { status: 503 });
  const purchases = count ? [] : purchasedRemaining(content, budget);
  // The brake withholds purchased requests from everyone but funded requesters.
  if (safety.brake && !funded) {
    if (!count) return Response.json({ count: 0, reason: purchases.some(p => p.left) ? 'brake' : 'allowance' }, { status: 429 });
  } else {
    for (const purchase of purchases) {
      count = Math.min(COST_POLICY.leaseSize, purchase.left);
      if (count) {
        budget.purchases[purchase.id] = (budget.purchases[purchase.id] || 0) + count;
        source = 'purchased';
        break;
      }
    }
  }
  if (!count) return Response.json({ count: 0, reason: 'allowance' }, { status: 429 });
  await storage.put('download-budget', budget);
  return Response.json({ count, source, expires_at: Math.min(Date.now() + COST_POLICY.leaseSeconds * 1000,
    new Date(content.expires_at).getTime()), allowance: downloadAllowance(content), reserved: budget.reserved });
}

/**
 * Adds one report from the content Worker to the hourly, daily and lifetime rows, in one write.
 * Reports for deleted or expired content are accepted and dropped; a repeated id is accepted once.
 * @returns {Promise<boolean>} whether the report was accepted (false only when it is invalid)
 */
export async function recordAvailability(storage, raw, now = new Date()) {
  const report = validReport(raw);
  if (!report) return false;
  if (!live(await storage.get('content'))) return true;
  const seen = (await storage.get('avail:seen')) || [];
  if (seen.includes(report.id)) return true;
  const [hour, day] = [hourKey(now), dayKey(now)];
  const rows = await storage.get([hour, day, 'avail:total']);
  const total = rows.get('avail:total') || { counted_since: now.toISOString(), ...emptyCounts() };
  const newDay = !rows.has(day);
  await storage.put({
    [hour]: addCounts(rows.get(hour) || emptyCounts(), report),
    [day]: addCounts(rows.get(day) || emptyCounts(), report),
    'avail:total': addCounts(total, report),
    'avail:seen': [...seen, report.id].slice(-SEEN_IDS)
  });
  if (newDay) await prune(storage, now);
  return true;
}

// Bounded per call: a day's first report removes up to PRUNE_BATCH stale rows of each kind.
async function prune(storage, now) {
  const stale = [
    ...(await storage.list({ prefix: 'avail:h:', end: hourKey(new Date(now - HOUR_DAYS * DAY_MS)), limit: PRUNE_BATCH })).keys(),
    ...(await storage.list({ prefix: 'avail:d:', end: dayKey(new Date(now - DAY_LIMIT * DAY_MS)), limit: PRUNE_BATCH })).keys()
  ];
  if (stale.length) await storage.delete(stale);
}

function summarize(counts) {
  const served = counts.served.included + counts.served.purchased + counts.served.funded;
  const limited = LIMIT_REASONS.reduce((sum, reason) => sum + counts.limited[reason], 0);
  return { served, limited, limited_fraction: served + limited ? limited / (served + limited) : null,
    limited_by: { ...counts.limited }, served_by: { ...counts.served },
    unavailable: counts.unavailable.gone + counts.unavailable.legal + counts.unavailable.error };
}

/**
 * Availability windows, remaining allowance and (when asked) the hourly or daily series.
 * @param {object} storage the ContentMetadata object's storage
 * @param {'hourly'|'daily'|null} series which buckets to include, if any
 * @param {Date} now the time windows end at
 * @returns {Promise<object|null>} null when there is no content record
 */
export async function availabilityStats(storage, series = null, now = new Date()) {
  const content = await storage.get('content');
  if (!content) return null;
  const hours = await storage.list({ prefix: 'avail:h:', start: hourKey(new Date(now - 23 * 3600000)) });
  const days = await storage.list({ prefix: 'avail:d:', start: dayKey(new Date(now - 29 * DAY_MS)) });
  const weekStart = dayKey(new Date(now - 6 * DAY_MS));
  const sum = rows => rows.reduce((total, counts) => addCounts(total, counts), emptyCounts());
  const total = await storage.get('avail:total');
  const week = summarize(sum([...days].filter(([key]) => key >= weekStart).map(([, v]) => v)));
  const budget = (await storage.get('download-budget')) || { reserved: 0, purchases: {} };
  const included = Math.max(0, downloadAllowance(content) - budget.reserved);
  const purchased = purchasedRemaining(content, budget, now.getTime()).reduce((n, p) => n + p.left, 0);
  const rate = week.served / (7 * DAY_MS);
  const stats = {
    counted_since: total?.counted_since || null,
    windows: { '24h': summarize(sum([...hours.values()])), '7d': week, '30d': summarize(sum([...days.values()])),
      lifetime: summarize(total || emptyCounts()) },
    allowance: { included_remaining: included, purchased_remaining: purchased,
      projected_exhaustion_at: rate && included + purchased ? new Date(now.getTime() + (included + purchased) / rate).toISOString() : null },
    fixable_limited_7d: week.limited_by.allowance + week.limited_by.brake
  };
  if (series === 'hourly' || series === 'daily') {
    stats.series = [...(series === 'hourly' ? await storage.list({ prefix: 'avail:h:' }) : days)]
      .map(([key, counts]) => ({ at: key.slice(8), ...summarize(counts) }));
  }
  return stats;
}
