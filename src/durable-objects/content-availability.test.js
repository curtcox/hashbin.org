import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentMetadata } from './content-metadata.js';
import { MAX_REPORT_FIELD } from '../utils/availability-report.js';

// The Durable Object storage API, as far as these modules use it.
function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  const sorted = () => [...data.entries()].sort(([a], [b]) => a < b ? -1 : 1);
  return {
    data,
    get: async key => Array.isArray(key) ? new Map(key.filter(k => data.has(k)).map(k => [k, data.get(k)])) : data.get(key),
    put: async (key, value) => { if (typeof key === 'object') for (const [k, v] of Object.entries(key)) data.set(k, v); else data.set(key, value); },
    delete: async key => { for (const k of [].concat(key)) data.delete(k); },
    list: async ({ prefix = '', start, end, limit = Infinity }) => new Map(sorted()
      .filter(([k]) => k.startsWith(prefix) && (!start || k >= start) && (!end || k < end)).slice(0, limit))
  };
}

const content = (overrides = {}) => ({
  hash_256t: 'cid', size_bytes: 1024 ** 3, retention_months: 12, expires_at: '2028-01-01T00:00:00Z',
  retention_payments: [{ amount_cents: 1000 }], rate_limit_records: [], ...overrides
});
const report = (id, counts = {}) => ({ id, served: { included: 5, cache_hits: 2, ...counts.served },
  limited: { allowance: 3, requester: 1, ...counts.limited }, unavailable: counts.unavailable });

describe('ContentMetadata availability (S23)', () => {
  let storage, metadata, env;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T10:30:00Z'));
    storage = memoryStorage({ content: content() });
    env = { ENVIRONMENT: 'local' };
    metadata = new ContentMetadata({ storage, blockConcurrencyWhile: fn => fn() }, env);
  });
  afterEach(() => vi.useRealTimers());

  const post = (path, body) => metadata.handleRequest(new Request(`https://internal${path}`, { method: 'POST', body: JSON.stringify(body) }));
  const stats = async (query = '') => (await metadata.handleRequest(new Request(`https://internal/availability/stats${query}`))).json();

  it('records a report sent with a reservation once, even if it is sent again', async () => {
    const first = await (await post('/download/reserve', { report: report('r1') })).json();
    expect(first).toMatchObject({ count: 250, source: 'included', report_accepted: true });
    expect((await (await post('/availability/report', { report: report('r1') })).json()).report_accepted).toBe(true);
    const result = await stats();
    expect(result.windows['24h']).toMatchObject({ served: 5, limited: 4, limited_fraction: 4 / 9,
      limited_by: { allowance: 3, brake: 0, requester: 1, budget: 0 } });
    expect(result.windows.lifetime.served).toBe(5);
    expect(result.counted_since).toBe('2026-12-14T10:30:00.000Z');
    expect(result.fixable_limited_7d).toBe(3);
  });

  it('refuses an invalid report without failing the reservation', async () => {
    const reply = await (await post('/download/reserve', { report: report('bad', { served: { included: MAX_REPORT_FIELD + 1 } }) })).json();
    expect(reply).toMatchObject({ count: 250, report_accepted: false });
    expect((await stats()).windows.lifetime.served).toBe(0);
  });

  it('accepts and drops reports for deleted content', async () => {
    storage.data.set('content', content({ deleted_at: '2026-12-01T00:00:00Z' }));
    const reply = await post('/download/reserve', { report: report('r1') });
    expect(reply.status).toBe(404);
    expect((await reply.json()).report_accepted).toBe(true);
    expect(storage.data.get('download-budget')).toBeUndefined();
  });

  it('reports zero traffic as a null fraction, not NaN', async () => {
    expect((await stats()).windows['7d']).toMatchObject({ served: 0, limited: 0, limited_fraction: null });
  });

  it('rolls hours and days at UTC boundaries and drops hours older than 14 days', async () => {
    storage.data.set('download-budget', { reserved: 0, purchases: {}, avail: { since: '2026-11-01T00:00:00Z', seen: [], h: { '2026-11-20T05': [1] }, d: {} } });
    await post('/availability/report', { report: report('a') });
    vi.setSystemTime(new Date('2026-12-14T23:59:59Z'));
    await post('/availability/report', { report: report('b') });
    vi.setSystemTime(new Date('2026-12-15T00:00:00Z'));
    await post('/availability/report', { report: report('c') });
    const avail = storage.data.get('download-budget').avail;
    expect(Object.keys(avail.h)).toEqual(['2026-12-14T10', '2026-12-14T23', '2026-12-15T00']);
    expect(avail.d['2026-12-14'][0]).toBe(10);
    expect(avail.d['2026-12-15'][0]).toBe(5);
    const hourly = await stats('?series=hourly');
    expect(hourly.series.map(row => row.at)).toEqual(['2026-12-14T10', '2026-12-14T23', '2026-12-15T00']);
    expect(hourly.windows['24h'].served).toBe(15);
    expect((await stats('?series=daily')).series).toHaveLength(2);
  });

  it('writes one row when a report rides a granted reservation, and none for a duplicate refusal report', async () => {
    const put = vi.spyOn(storage, 'put');
    await post('/download/reserve', { report: report('r1') });
    expect(put).toHaveBeenCalledTimes(1);
    storage.data.set('content', content({ retention_payments: [] }));
    await post('/download/reserve', { report: report('r1') });
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('says why a reservation was refused: allowance, or the brake withholding purchases', async () => {
    storage.data.set('content', content({ retention_payments: [], rate_limit_records: [{ record_id: 'p', expires_at: '2027-01-01T00:00:00Z', max_requests: 1000, price_cents: 100 }] }));
    env.COST_SAFETY_ALLOWANCE_ONLY = 'true'; // turns the brake on
    const braked = await post('/download/reserve', {});
    expect(braked.status).toBe(429);
    expect(await braked.json()).toMatchObject({ count: 0, reason: 'brake' });
    const funded = await (await post('/download/reserve?funded=true', {})).json();
    expect(funded).toMatchObject({ source: 'purchased' });
    expect((await stats()).allowance).toMatchObject({ included_remaining: 0, purchased_remaining: 1000 - funded.count });
    storage.data.set('content', content({ retention_payments: [] }));
    expect(await (await post('/download/reserve', {})).json()).toMatchObject({ reason: 'allowance' });
  });

  it('projects when the remaining allowance runs out at last week\'s rate', async () => {
    await post('/availability/report', { report: { id: 'w', served: { included: 7000 } } });
    const { allowance } = await stats();
    expect(allowance.included_remaining).toBeGreaterThan(0);
    const days = allowance.included_remaining / 1000;
    expect(Date.parse(allowance.projected_exhaustion_at)).toBeCloseTo(Date.now() + days * 86400000, -3);
  });
});
