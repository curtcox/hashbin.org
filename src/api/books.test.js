import { describe, it, expect, vi, afterEach } from 'vitest';
import { memoryState } from '../../test-utils/alias-fixture.js';
import { PlatformStats } from '../durable-objects/platform-stats.js';
import { InfrastructureCost } from '../durable-objects/infrastructure-cost.js';
import { BOOKS_FORMAT, handleBooks } from './books.js';
import { COST_POLICY } from '../utils/cost-policy.js';

afterEach(() => vi.unstubAllGlobals());

function env(revenue) {
  const period = new Date().toISOString().slice(0, 7);
  const stats = new PlatformStats(memoryState({ [`revenue:${period}`]: revenue }), {});
  const costs = new InfrastructureCost(memoryState(), {});
  const fetches = { stats: vi.fn(r => stats.fetch(r)), costs: vi.fn(r => costs.fetch(r)) };
  return { period, costs, fetches, env: {
    PLATFORM_STATS: { idFromName: n => n, get: () => ({ fetch: fetches.stats }) },
    INFRASTRUCTURE_COST: { idFromName: n => n, get: () => ({ fetch: fetches.costs }) },
  } };
}
const record = (costs, body) => costs.fetch(new Request('https://internal/record', { method: 'POST', body: JSON.stringify(body) }));

describe('GET /v1/books', () => {
  it('publishes twelve months of revenue, kept share, metered and fixed costs, and nothing per user', async () => {
    const t = env(10000);
    await record(t.costs, { service: 'workers', cost_cents: 300, period: t.period });
    await record(t.costs, { service: 'stripe', cost_cents: 500, period: t.period });
    const response = await handleBooks(new Request('https://hashbin.org/v1/books'), t.env);
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=3600');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const books = await response.json();
    expect(books.format).toBe(BOOKS_FORMAT);
    expect(books.months).toHaveLength(12);
    const month = books.months.at(-1);
    expect(month.period).toBe(t.period);
    expect(month.revenue_kept_cents).toBe(10000 * COST_POLICY.revenueKept);
    // Stripe fees are already outside the kept share
    expect(month.metered_costs_cents).toBe(300);
    expect(month.metered_costs_by_service_cents.stripe).toBeUndefined();
    expect(month.fixed_costs_cents).toBe(405);
    expect(month.surplus_cents).toBe(9200 - 300 - COST_POLICY.fixedMonthlyCents);
    expect(books.months[0].margin).toBeNull();
    expect(JSON.stringify(books)).not.toMatch(/user/);
  });

  it('serves repeat readers from the edge cache', async () => {
    const store = new Map();
    vi.stubGlobal('caches', { default: { match: async r => store.get(r.url)?.clone(), put: async (r, res) => { store.set(r.url, res); } } });
    const t = env(0);
    await handleBooks(new Request('https://hashbin.org/v1/books'), t.env);
    const again = await handleBooks(new Request('https://hashbin.org/v1/books?x=1'), t.env);
    expect(again.status).toBe(200);
    expect(t.fetches.stats).toHaveBeenCalledTimes(1);
    expect(t.fetches.costs).toHaveBeenCalledTimes(1);
  });
});
