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
