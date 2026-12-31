import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContentMetadata } from '../durable-objects/content-metadata.js';
import { InfrastructureCost } from '../durable-objects/infrastructure-cost.js';
import { UserProfile } from '../durable-objects/user-profile.js';
import { COST_POLICY as P, DOWNLOAD_COST_DOLLARS, UPLOAD_COST_DOLLARS, downloadAllowance, includedDownloads } from '../utils/cost-policy.js';
import { calculateRetentionCost } from '../utils/pricing.js';
import { collectMonthUsage, priceUsage, runCostMonitor } from './cost-monitor.js';
import { calculateRateLimitPrice } from '../utils/rate-limit-pricing.js';
import { calculateRateLimitPrice as previewPrice } from '../../frontend/js/rate-limit-utils.js';

function state(initial = {}) {
  const map = new Map(Object.entries(structuredClone(initial)));
  let pending = Promise.resolve();
  const storage = { get: async key => structuredClone(map.get(key)),
    put: async (key, value) => map.set(key, structuredClone(value)),
    delete: async keys => { for (const key of Array.isArray(keys) ? keys : [keys]) map.delete(key); },
    list: async (options = {}) => new Map([...map].filter(([key]) => (!options.prefix || key.startsWith(options.prefix)) && (!options.end || key < options.end))),
    transaction: async fn => fn(storage) };
  return { storage, blockConcurrencyWhile(fn) {
    const next = pending.then(fn); pending = next.catch(() => {}); return next;
  } };
}
const binding = object => ({ idFromName: name => name, get: () => object });
const content = overrides => ({ availability_version: 2, r2_meta_version: 2, hash_256t: 'test', size_bytes: 1024, retention_months: 1,
  retention_payments: [{ amount_cents: 1 }], expires_at: '2030-01-01T00:00:00Z', ...overrides });
const reserve = object => object.fetch(new Request('https://internal/download/reserve', { method: 'POST' }));

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('prepaid cost safety', () => {
  it('keeps storage plus all reserved downloads within the margin floor for size and retention boundaries', () => {
    for (const size of [65, 1024, 1024 ** 2, Math.floor(1024 ** 3 / 3), 1024 ** 3, 5 * 1024 ** 3]) {
      for (const months of [1, 12, 120]) {
        // The price before 2026-12-25, which files already stored were paid at.
        const charge = Math.max(1, Math.ceil(size / 1e9 * months * 30000) / 10000);
        const file = content({ size_bytes: size, retention_months: months, retention_payments: [{ amount_cents: charge }] });
        const cost = size / 1e9 * months * P.r2StoragePerGBMonth + downloadAllowance(file) * DOWNLOAD_COST_DOLLARS + UPLOAD_COST_DOLLARS;
        // HashBin's margin floor (PRINCIPLES.md §4.2.1): kept revenue covers 1.5 × the worst case.
        expect(1.5 * cost).toBeLessThanOrEqual(charge / 100 * P.revenueKept + 1e-12);
      }
    }
    expect(downloadAllowance(content({ size_bytes: 64 }))).toBe(0);
    expect(downloadAllowance(content({ retention_payments: [] }))).toBe(0);
  });

  it('keeps today\'s price above the margin floor when every included download needs its worst-case reservation', async () => {
    const reservation = (P.doPerMillion + 3 * P.doRowsReadPerMillion + P.doRowsWrittenPerMillion) / 1e6;
    for (const [size, months] of [[65, 1], [1024, 120], [1024 ** 2, 12], [90e6, 12], [1e9, 1], [1e9, 12]]) {
      const charge = calculateRetentionCost(size, months), included = includedDownloads(size, months);
      const file = content({ size_bytes: size, retention_months: months,
        retention_payments: [{ amount_cents: charge, months_added: months, included_downloads: included }] });
      const object = new ContentMetadata(state({ content: file }), { ENVIRONMENT: 'local' });
      const granted = [];
      for (let reply = await reserve(object); reply.status === 200; reply = await reserve(object)) granted.push((await reply.json()).count);
      expect(granted.reduce((sum, count) => sum + count, 0)).toBe(included);
      const cost = size / 1e9 * months * P.r2StoragePerGBMonth + included * DOWNLOAD_COST_DOLLARS + UPLOAD_COST_DOLLARS +
        granted.filter(count => count === 1).length * reservation;
      expect(1.5 * cost).toBeLessThanOrEqual(charge / 100 * P.revenueKept + 1e-12);
      // The amortized counters in DOWNLOAD_COST_DOLLARS pay for the batches.
      expect(granted.filter(count => count > 1).length * reservation).toBeLessThanOrEqual(included * 0.02 / 1e6);
    }
  });

  it('serves all 100 downloads of a small file even when every visit is a minute apart, and again after an extension', async () => {
    const payment = { amount_cents: 0.0466, months_added: 1, included_downloads: 100 };
    const backing = state({ content: content({ retention_payments: [payment] }) });
    const object = new ContentMetadata(backing, { ENVIRONMENT: 'local' });
    const visits = async () => { let served = 0; while ((await reserve(object)).status === 200) served++; return served; };
    expect(await visits()).toBe(100);
    await backing.storage.put('content', content({ retention_months: 2, retention_payments: [payment, payment] }));
    expect(await visits()).toBe(100);
  });

  it('gives an upload without downloads only what its storage paid for, and keeps it above the margin floor', async () => {
    const reservation = (P.doPerMillion + 3 * P.doRowsReadPerMillion + P.doRowsWrittenPerMillion) / 1e6;
    for (const [size, months] of [[65, 120], [5000, 120], [1e6, 3], [90e6, 12]]) {
      const charge = calculateRetentionCost(size, months, { includeDownloads: false }), included = includedDownloads(size, months, false);
      const file = content({ size_bytes: size, retention_months: months,
        retention_payments: [{ amount_cents: charge, months_added: months, included_downloads: included, without_flat_downloads: true }] });
      const object = new ContentMetadata(state({ content: file }), { ENVIRONMENT: 'local' });
      let served = 0, batches = 0, last;
      for (last = await reserve(object); last.status === 200; last = await reserve(object)) { served += (await last.json()).count; batches++; }
      expect(last.status).toBe(429);
      expect(served).toBe(included);
      const cost = size / 1e9 * months * P.r2StoragePerGBMonth + included * (DOWNLOAD_COST_DOLLARS - 0.02 / 1e6) +
        batches * reservation + UPLOAD_COST_DOLLARS;
      expect(1.5 * cost).toBeLessThanOrEqual(charge / 100 * P.revenueKept + 1e-12);
    }
    expect(includedDownloads(1000, 120, false)).toBe(0);
  });

  it('leaves the allowance of files paid for at the old price alone, and adds today\'s to it', () => {
    const old = content(), allowance = downloadAllowance(old);
    expect(allowance).toBeGreaterThan(4900);
    const extended = content({ retention_months: 13, retention_payments: [...old.retention_payments, { amount_cents: 0.0469, months_added: 12, included_downloads: 100 }] });
    expect(downloadAllowance(extended)).toBe(allowance + 100);
  });

  it('quotes the tiny-file request floor consistently in the browser and checkout', () => {
    // 864,000 downloads cost $2.592 before rounding, whatever the size.
    expect(calculateRateLimitPrice(100, 100, 86400).priceCents).toBe(260);
    expect(previewPrice(100, 100, 86400).priceCents).toBe(260);
    expect(calculateRateLimitPrice(2 * 1024 ** 3, 1000, 3600).priceCents).toBe(previewPrice(2 * 1024 ** 3, 1000, 3600).priceCents);
  });

  it('serializes reservations across workers, including restarts, with no overrun', async () => {
    const file = content();
    const backing = state({ content: file });
    const doEnv = { ENVIRONMENT: 'local' };
    let object = new ContentMetadata(backing, doEnv);
    const granted = await Promise.all(Array.from({ length: 25 }, () => reserve(object).then(r => r.json())));
    const total = granted.reduce((sum, result) => sum + result.count, 0);
    expect(total).toBe(downloadAllowance(file));
    object = new ContentMetadata(backing, doEnv);
    expect((await reserve(object)).status).toBe(429);
  });

  it('honors expiry, takedowns, and a brake on already prepaid purchases', async () => {
    const file = content({ rate_limit_records: [{ record_id: 'paid', price_cents: 1, max_requests: 2500, expires_at: '2030-01-01' }] });
    const backing = state({ content: file, 'download-budget': { reserved: downloadAllowance(file), purchases: {} } });
    const env = { ENVIRONMENT: 'local', COST_SAFETY_ALLOWANCE_ONLY: 'true' };
    const object = new ContentMetadata(backing, env);
    expect((await reserve(object)).status).toBe(429);
    env.COST_SAFETY_ALLOWANCE_ONLY = 'false';
    expect((await reserve(object)).status).toBe(200);
    await backing.storage.put('content', { ...file, disputed: true });
    expect((await reserve(object)).status).toBe(451);
    await backing.storage.put('content', { ...file, expires_at: '2020-01-01' });
    expect((await reserve(object)).status).toBe(404);
  });

  it('caps total outstanding retention and keeps sidecar takedowns through an extension', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const stored = state({ content: content({ expires_at: '2036-01-01T00:00:00Z' }) });
    const put = vi.fn();
    const object = new ContentMetadata(stored, { CONTENT_BUCKET: { head: async () => null, put } });
    expect((await object.extendRetention({ months_to_add: 1, amount_cents: 1 })).status).toBe(400);
    await stored.storage.put('content', content({ disputed: true, availability_version: 2, r2_meta_version: 2, expires_at: '2026-02-01T00:00:00Z' }));
    expect((await object.extendRetention({ months_to_add: 1, amount_cents: 1 })).status).toBe(200);
    expect(JSON.parse(put.mock.calls.at(-1)[1]).disputed).toBe(true);
  });

  it('does not reapply a Stripe session when its webhook is retried', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const stored = state({ content: content({ expires_at: '2026-02-01T00:00:00Z' }) });
    const object = new ContentMetadata(stored, {});
    const payment = { months_to_add: 119, amount_cents: 100, payment_id: 'stripe-session' };
    expect((await object.extendRetention(payment)).status).toBe(200);
    const before = await stored.storage.get('content');
    const retry = await object.extendRetention(payment);
    expect(retry.status).toBe(200);
    expect((await retry.json()).duplicate).toBe(true);
    expect(await stored.storage.get('content')).toEqual(before);
  });

  it('repairs a failed takedown sidecar using current committed state', async () => {
    const stored = state({ content: content() });
    stored.storage.setAlarm = vi.fn();
    const put = vi.fn().mockRejectedValueOnce(new Error('R2 unavailable')).mockResolvedValue(undefined);
    const object = new ContentMetadata(stored, { CONTENT_BUCKET: { put } });
    const response = await object.fetch(new Request('https://internal/availability', { method: 'POST', body: JSON.stringify({ disputed: true }) }));
    expect(response.status).toBe(500);
    expect(stored.storage.setAlarm).toHaveBeenCalled();
    expect((await reserve(object)).status).toBe(451);
    await object.alarm();
    expect(JSON.parse(put.mock.calls.at(-1)[1]).disputed).toBe(true);
  });

  it('limits free uploads across concurrent sessions and resets the hourly window', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const stored = state();
    const object = new UserProfile(stored, {});
    const responses = await Promise.all(Array.from({ length: 65 }, () => object.handleRequest(new Request('https://internal/inline-upload', { method: 'POST' }))));
    expect(responses.filter(r => r.ok)).toHaveLength(60);
    expect(responses.filter(r => r.status === 429)).toHaveLength(5);
    vi.advanceTimersByTime(3600000);
    expect((await object.handleRequest(new Request('https://internal/inline-upload', { method: 'POST' }))).status).toBe(200);
  });
});

describe('hourly monitor', () => {
  it('replaces cumulative monthly snapshots, detects an hourly burst, and latches the brake', async () => {
    const backing = state();
    const object = new InfrastructureCost(backing, {});
    const snapshot = (hour, cents) => object.fetch(new Request('https://internal/snapshot', { method: 'POST',
      body: JSON.stringify({ recorded_at: `2026-10-01T${hour}:00:00Z`, costs: { workers: cents, r2_operations: 0, r2_storage: 0, durable_objects: 0 }, revenue_cents: 0, top_files: [] }) }));
    await snapshot('01', 1); await snapshot('02', 2);
    const report = await (await snapshot('03', 1000)).json();
    expect(report.brake).toBe(true);
    expect(report.alerts.map(a => a.type)).toContain('hourly_cost_spike');
    await snapshot('03', 1000);
    const summary = await (await object.fetch(new Request('https://internal/summary?period=2026-10'))).json();
    expect(summary.costs.total).toBe(1000);
    await snapshot('04', 1001);
    expect((await (await object.fetch(new Request('https://internal/safety'))).json()).brake).toBe(true);
  });

  it('alerts when month-to-date costs exceed kept revenue plus HashBin\'s $4.05 fixed bills', async () => {
    const object = new InfrastructureCost(state(), {});
    const snap = (hour, workers, revenue_cents = 0) => object.fetch(new Request('https://internal/snapshot', { method: 'POST',
      body: JSON.stringify({ recorded_at: `2026-10-01T${hour}:00:00Z`, costs: { workers, r2_operations: 0, r2_storage: 0, durable_objects: 0 }, revenue_cents, top_files: [] }) })).then(r => r.json());
    expect(P.fixedMonthlyCents).toBe(405);
    expect((await snap('01', 405)).alerts.some(a => a.type === 'cost_exceeds_revenue')).toBe(false);
    expect((await snap('02', 406)).alerts.some(a => a.type === 'cost_exceeds_revenue')).toBe(true);
  });

  it('rejects unpriced operations and missing analytics instead of reporting zero cost', () => {
    const empty = { workers: [], operations: [], r2: [], invocations: [], periodic: [], storage: [] };
    expect(() => priceUsage({ ...empty, workers: null }, 1)).toThrow('Incomplete');
    expect(() => priceUsage({ ...empty, operations: [{ dimensions: { actionType: 'NewOperation' }, sum: { requests: 1 } }] }, 1)).toThrow('Unpriced');
  });

  it('reports unavailable monitoring without replacing a good snapshot with zero', async () => {
    const snapshot = vi.fn();
    const alerts = [];
    const result = await runCostMonitor({
      INFRASTRUCTURE_COST: binding({ fetch: snapshot }),
      ALERT_STORE: binding({ fetch: async req => { alerts.push(await req.json()); return Response.json({}); } })
    });
    expect(result.error).toContain('CLOUDFLARE_ANALYTICS_TOKEN');
    expect(snapshot).not.toHaveBeenCalled();
    expect(alerts[0].type).toBe('cost_monitor_unavailable');
  });

  it("puts Cloudflare's reason for refusing the query in the alert, and never the token", async () => {
    const alerts = [];
    vi.stubGlobal('fetch', async () => Response.json({ data: null, errors: [{ message: 'unknown field\n"storedBytes"' }, {}] }));
    await runCostMonitor({ CLOUDFLARE_ANALYTICS_TOKEN: 'test-read-only', CLOUDFLARE_ACCOUNT_ID: 'test-account',
      ALERT_STORE: binding({ fetch: async req => { alerts.push(await req.json()); return Response.json({}); } }) },
    new Date('2026-10-15T01:00:00Z'));
    const alert = alerts.find(({ type }) => type === 'cost_monitor_unavailable');
    expect(alert.message).toMatch(/schema: unknown field "storedBytes"$/);
    expect(JSON.stringify(alerts)).not.toContain('test-read-only');
  });

  it('replays synthetic downloads and alerts within the hourly run naming the file', async () => {
    const alerts = [];
    let attributionUnavailable = false;
    const costObject = new InfrastructureCost(state(), {});
    const env = { CLOUDFLARE_ANALYTICS_TOKEN: 'test-read-only', CLOUDFLARE_ACCOUNT_ID: 'test-account',
      INFRASTRUCTURE_COST: binding(costObject),
      PLATFORM_STATS: binding({ fetch: async () => Response.json({ revenue_cents: 0 }) }),
      ALERT_STORE: binding({ fetch: async req => { alerts.push(await req.json()); return Response.json({}); } }) };
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      if (url.endsWith('/analytics_engine/sql')) return attributionUnavailable
        ? new Response('Unavailable', { status: 503 })
        : Response.json({ data: init.body.includes("AND blob4 = 'funded'")
          ? [{ downloads: 0, price_dollars: 0, lease_cost_dollars: 0 }]
          : [{ cid: 'burst-file', status: '200', downloads: 2e8 }] });
      const { query } = JSON.parse(init.body);
      if (query.includes('__type')) return Response.json({ data: {
        workers: { fields: ['requests', 'cpuTimeUs'].map(name => ({ name })) },
        periodic: { fields: ['duration', 'rowsRead', 'rowsWritten'].map(name => ({ name })) },
        storage: { fields: [{ name: 'storedBytes' }] }
      } });
      return Response.json({ data: { viewer: { accounts: [{
        workers: [{ sum: { requests: 2e8, cpuTimeUs: 2e11 } }],
        operations: [{ dimensions: { actionType: 'GetObject' }, sum: { requests: 4e8 } }],
        r2: [], invocations: [], periodic: [], storage: []
      }] } } });
    }));
    const result = await runCostMonitor(env, new Date('2026-10-01T01:00:00Z'));
    expect(result.brake).toBe(true);
    expect(alerts.some(alert => alert.message.includes('burst-file') && alert.type === 'cost_brake')).toBe(true);
    const total = result.costs_cents;
    await runCostMonitor(env, new Date('2026-10-01T01:00:00Z'));
    const summary = await (await costObject.fetch(new Request('https://internal/summary?period=2026-10'))).json();
    expect(summary.costs.total).toBe(total);
    attributionUnavailable = true;
    const withoutAttribution = await runCostMonitor(env, new Date('2026-10-01T02:00:00Z'));
    expect(withoutAttribution.brake).toBe(true);
    expect(withoutAttribution.top_files_error).toContain('503');
    expect(alerts.some(alert => alert.type === 'download_analytics_unavailable')).toBe(true);
  });
});

it.each([
  { name: 'top-file query fails', topFails: true },
  { name: 'funded-total query fails', fundedFails: true },
  { name: 'both queries fail', topFails: true, fundedFails: true },
  { name: 'funded columns are missing', malformed: true },
  { name: 'both queries succeed' }
])('preserves independent cost evidence when $name', async ({ topFails, fundedFails, malformed }) => {
  const alerts = [];
  const env = { CLOUDFLARE_ANALYTICS_TOKEN: 'read-only-test', CLOUDFLARE_ACCOUNT_ID: 'account',
    INFRASTRUCTURE_COST: binding(new InfrastructureCost(state(), {})),
    PLATFORM_STATS: binding({ fetch: async () => Response.json({ revenue_cents: 0 }) }),
    ALERT_STORE: binding({ fetch: async request => { alerts.push(await request.json()); return Response.json({}); } }) };
  vi.stubGlobal('fetch', async (url, init) => {
    if (url.endsWith('/analytics_engine/sql')) {
      const funded = init.body.includes("AND blob4 = 'funded'");
      if (funded ? fundedFails : topFails) return new Response('Unavailable', { status: 503 });
      return Response.json({ data: funded
        ? [malformed ? { downloads: 1000 } : { downloads: 1000, price_dollars: 0.004, lease_cost_dollars: 0.02 }]
        : [{ cid: 'costly-file', status: '429', payer: 'anon', downloads: 1e6 }] });
    }
    if (JSON.parse(init.body).query.includes('__type')) return Response.json({ data: {
      workers: { fields: ['requests', 'cpuTimeUs'].map(name => ({ name })) },
      periodic: { fields: ['duration', 'rowsRead', 'rowsWritten'].map(name => ({ name })) },
      storage: { fields: [{ name: 'storedBytes' }] }
    } });
    return Response.json({ data: { viewer: { accounts: [{
      workers: [{ sum: { requests: 2e8, cpuTimeUs: 2e11 } }],
      operations: [], r2: [], invocations: [], periodic: [], storage: []
    }] } } });
  });
  const report = await runCostMonitor(env, new Date('2026-10-01T01:00:00Z'));
  expect(report.brake).toBe(true);
  expect(report.top_files.map(row => row.cid)).toEqual(topFails ? [] : ['costly-file']);
  expect(alerts.some(alert => alert.type === 'funded_download_margin')).toBe(!fundedFails && !malformed);
  expect(alerts.some(alert => alert.type === 'download_analytics_unavailable')).toBe(Boolean(topFails || fundedFails || malformed));
  if (!topFails) expect(alerts.find(alert => alert.type === 'cost_brake').message).toContain('costly-file');
  if (topFails) expect(report.top_files_error).toContain('Top downloads');
  if (fundedFails) expect(report.top_files_error).toContain('Funded downloads');
});

// Names from Cloudflare's live schema: cronly's docs/ops/evidence/cloudflare-analytics-schema-2026-11-17.json.
// One wrong name makes Cloudflare refuse the whole query, and a stubbed answer never shows it.
it('reads storage from the SQLite dataset, the only one with a namespaceId', async () => {
  const queries = [];
  vi.stubGlobal('fetch', async (_url, init) => {
    const { query } = JSON.parse(init.body); queries.push(query);
    return Response.json({ data: query.includes('__type') ? {
      workers: { fields: [{ name: 'requests' }, { name: 'cpuTimeUs' }] },
      periodic: { fields: [{ name: 'duration' }, { name: 'rowsRead' }, { name: 'rowsWritten' }] },
      storage: { fields: [{ name: 'storedBytes' }] }
    } : { viewer: { accounts: [{ workers: [], operations: [], r2: [], invocations: [], periodic: [],
      storage: [{ dimensions: { namespaceId: 'one' }, max: { storedBytes: 1e9 } }, { dimensions: { namespaceId: 'two' }, max: { storedBytes: 2e9 } }] }] } } });
  });
  const costs = await collectMonthUsage({ CLOUDFLARE_ANALYTICS_TOKEN: 'read-only-test', CLOUDFLARE_ACCOUNT_ID: 'account' }, new Date('2026-11-01T00:00:00Z'), '2026-10');
  expect(costs.durable_objects).toBeCloseTo(3 * 20);
  expect(queries[0]).toContain('"AccountDurableObjectsSqlStorageGroupsMax"');
  expect(queries[1]).toContain('storage: durableObjectsSqlStorageGroups(');
  expect(queries.join()).not.toMatch(/[dD]urableObjectsStorageGroups/);
});

it.each([{}, null, { hard_stop: false }, { hard_stop: false, brake: 'false' }])('does not reserve or spend stored-file allowance from malformed safety state (%j)', async safety => {
  const stored = state({ content: content() });
  const object = new ContentMetadata(stored, { ENVIRONMENT: 'production', INFRASTRUCTURE_COST: binding({ fetch: async () => Response.json(safety) }) });
  expect((await reserve(object)).status).toBe(503);
  expect(await stored.storage.get('download-budget')).toBeUndefined();
});

it('blocks stored-file reservations when the production safety binding is missing, including funded bypass', async () => {
  const stored = state({ content: content() });
  const object = new ContentMetadata(stored, { ENVIRONMENT: 'production' });
  expect((await reserve(object)).status).toBe(503);
  expect((await object.fetch(new Request('https://internal/download/reserve?funded=true', { method: 'POST' }))).status).toBe(503);
  expect(await stored.storage.get('download-budget')).toBeUndefined();
});
