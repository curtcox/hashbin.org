import { describe, expect, it } from 'vitest';
import { handleGetAvailability } from './content-availability.js';

function envWith(reply) {
  return { CONTENT_METADATA: { idFromName: name => name, get: () => ({ fetch: async () => reply }) } };
}
const big = Buffer.from([0, 0, 0, 1, 0, 0]).toString('base64url') + 'A'.repeat(43);

describe('GET /api/content/:cid/availability', () => {
  it('returns public windows, says WAF refusals are not counted and caches for a minute', async () => {
    const stats = { counted_since: '2026-12-14T00:00:00.000Z', windows: { '24h': { served: 1 } }, allowance: { included_remaining: 3 }, series: [], fixable_limited_7d: 4 };
    const response = await handleGetAvailability(new Request('https://hashbin.org/x'), envWith(Response.json(stats)), big);
    expect(response.headers.get('cache-control')).toBe('public, max-age=60');
    const body = await response.json();
    expect(body).toMatchObject({ cid: big, windows: stats.windows, allowance: stats.allowance, waf_counted: false, lower_bound: true });
    expect(body).not.toHaveProperty('series');
    expect(body).not.toHaveProperty('cost_to_cover');
  });

  it('explains that inline content is not tracked, and 404s unknown content', async () => {
    const inline = Buffer.alloc(6).toString('base64url') + 'AA';
    expect((await (await handleGetAvailability(null, envWith(null), inline)).json()).error).toBe('not_tracked');
    expect((await handleGetAvailability(null, envWith(Response.json({}, { status: 404 })), big)).status).toBe(404);
    expect((await handleGetAvailability(null, envWith(null), 'bad cid!')).status).toBe(400);
  });
});

describe('payer-only availability (S23 phase 3)', () => {
  const statsFor = served => ({ counted_since: null, windows: { '7d': { served, limited: 10, limited_fraction: 10 / (served + 10),
    limited_by: { allowance: 10, brake: 0, requester: 0, budget: 0 } } }, allowance: { projected_exhaustion_at: null }, fixable_limited_7d: 10, series: [{ at: 'x' }] });
  const cids = [1, 2, 3].map(n => Buffer.from([0, 0, 0, n, 0, 0]).toString('base64url') + 'A'.repeat(43));
  function env(paid = [], funded = []) {
    const binding = fetch => ({ idFromName: name => name, get: name => ({ fetch: request => fetch(request, name) }) });
    return {
      PAYMENT_RECORDS: binding(async request => Response.json({ items: paid.filter(i => !new URL(request.url).searchParams.get('cid') || i.cid === new URL(request.url).searchParams.get('cid')) })),
      USER_PROFILES: binding(async () => Response.json({ items: funded })),
      CONTENT_METADATA: binding(async (request, name) => Response.json(statsFor(cids.indexOf(name) * 100)))
    };
  }
  const row = (cid, roles, at) => ({ cid, roles, first_paid_at: at, last_paid_at: at });

  it('gives a payer cost_to_cover and the series, and keeps it out of shared caches', async () => {
    const request = new Request(`https://hashbin.org/api/content/${cids[1]}/availability?series=hourly`);
    request.user = { userId: 'u' };
    const response = await handleGetAvailability(request, env([row(cids[1], ['upload'], '2026-12-01')]), cids[1]);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toMatchObject({ cost_to_cover: { '7d_limited_requests': 10, price_cents: 1 }, series: [{ at: 'x' }] });
    const stranger = await (await handleGetAvailability(request, env([]), cids[1])).json();
    expect(stranger).not.toHaveProperty('cost_to_cover');
    expect(stranger).not.toHaveProperty('series');
  });

  it('lists paid and funded files with numbers, sorted and filtered', async () => {
    const e = env([row(cids[0], ['upload'], '2026-12-03'), row(cids[1], ['bandwidth'], '2026-12-01')], [row(cids[2], ['funded'], '2026-12-02'), row(cids[0], ['funded'], '2026-12-04')]);
    const get = async query => {
      const request = new Request(`https://hashbin.org/api/user/availability${query}`);
      request.user = { userId: 'u' };
      return (await import('./content-availability.js')).handleGetUserAvailability(request, e);
    };
    const newest = await (await get('')).json();
    expect(newest.items.map(i => [i.cid, i.roles])).toEqual([[cids[0], ['funded', 'upload']], [cids[2], ['funded']], [cids[1], ['bandwidth']]]);
    expect((await (await get('?sort=served')).json()).items.map(i => i.window.served)).toEqual([200, 100, 0]);
    expect((await (await get('?role=funded&sort=served&order=asc')).json()).items.map(i => i.cid)).toEqual([cids[0], cids[2]]);
    // 10 refused of 110 is 9%: only the file with no served requests passes the 10% banner rule.
    expect((await (await get('?limited_only=true')).json()).items.map(i => i.cid)).toEqual([cids[0]]);
    expect((await get('?sort=nope')).status).toBe(400);
  });
});
