// GET /v1/books (PRINCIPLES.md §4.3.4): HashBin's aggregate books, public, so anyone can check
// that the margin is small. Monthly revenue as PlatformStats records it, the share kept after
// payment fees, metered costs as InfrastructureCost estimates them from operation counts, and
// the fixed monthly budget. No user appears in it. The reserve target is modelled in
// docs/business/reserve.org; the reserve held is recorded in each quarterly price review.
import { COST_POLICY } from '../utils/cost-policy.js';
import { platformStats } from '../durable-objects/clients/platform-stats.js';
import { infrastructureCost } from '../durable-objects/clients/infrastructure-cost.js';
import { HOUR_SECONDS } from '../utils/units.js';

export const BOOKS_FORMAT = 'hashbin-books/1';
const MONTHS = 12;
const CACHE_SECONDS = HOUR_SECONDS;
const HEADERS = { 'Cache-Control': `public, max-age=${CACHE_SECONDS}`, 'Access-Control-Allow-Origin': '*' };

const round = value => Math.round(value * 100) / 100;

/**
 * The books for the last twelve calendar months, newest last.
 * @param {object} env - Worker bindings (PLATFORM_STATS, INFRASTRUCTURE_COST)
 * @returns {Promise<object>} the `hashbin-books/1` document
 */
export async function buildBooks(env) {
  const [revenue, costs] = await Promise.all([
    platformStats(env).getMonthlyRevenue({ months: MONTHS }).then(r => r.json()),
    infrastructureCost(env).getMonthly({ months: MONTHS + 1 }).then(r => r.json()),
  ]);
  const costByPeriod = new Map((costs.breakdown || []).map(entry => [entry.period, entry.costs || {}]));
  const months = (revenue.months || []).map(({ period, revenue_cents: gross }) => {
    const metered = costByPeriod.get(period) || {};
    const kept = gross * COST_POLICY.revenueKept;
    // Payment fees are already outside revenue_kept_cents, so recorded Stripe costs are not subtracted again.
    const meteredTotal = (Number(metered.total) || 0) - (Number(metered.stripe) || 0);
    const costTotal = meteredTotal + COST_POLICY.fixedMonthlyCents;
    return {
      period,
      revenue_cents: round(gross),
      revenue_kept_cents: round(kept),
      metered_costs_cents: round(meteredTotal),
      metered_costs_by_service_cents: Object.fromEntries(Object.entries(metered).filter(([key]) => key !== 'total' && key !== 'stripe').map(([key, value]) => [key, round(Number(value) || 0)])),
      fixed_costs_cents: COST_POLICY.fixedMonthlyCents,
      surplus_cents: round(kept - costTotal),
      margin: kept > 0 ? round((kept - costTotal) / kept * 100) / 100 : null,
    };
  });
  return {
    format: BOOKS_FORMAT,
    operator: 'hashbin.org',
    generated_at: new Date().toISOString(),
    currency: 'USD',
    revenue_kept_share: COST_POLICY.revenueKept,
    notes: [
      'revenue_cents is what PlatformStats recorded as charged in the month; revenue_kept_cents is the share left after payment fees.',
      'metered_costs_cents are estimates from counted operations and published Cloudflare rates, not invoices.',
      'fixed_costs_cents is HashBin\'s monthly fixed bills (its five domains; shared Workers Paid belongs to tally) in src/utils/cost-policy.js.',
      'The reserve target is modelled in docs/business/reserve.org; the reserve held is recorded in each quarterly price review.',
    ],
    prices_url: '/v1/prices',
    months,
  };
}

/** The books as JSON, cached for an hour at each edge so readers never add per-request work. */
export async function handleBooks(request, env) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(new URL('/v1/books', request.url).toString());
  const cached = cache && await cache.match(key);
  if (cached) return request.method === 'HEAD' ? new Response(null, cached) : cached;
  let books;
  try { books = await buildBooks(env); }
  catch (error) {
    console.error('Books unavailable', error.message);
    return Response.json({ error: 'books_unavailable' }, { status: 503, headers: { 'Retry-After': '60' } });
  }
  const response = Response.json(books, { headers: HEADERS });
  if (cache) {
    try { await cache.put(key, response.clone()); } catch (error) { console.error('Books not cached', error.message); }
  }
  return request.method === 'HEAD' ? new Response(null, response) : response;
}
