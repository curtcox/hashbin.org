import { afterEach, describe, expect, it, vi } from 'vitest';
import { availabilityDivergence } from './availability-monitor.js';

const cid = n => Buffer.from([0, 0, 0, n, 0, 0]).toString('base64url') + 'A'.repeat(43);
const bucket = (served, limited = 0) => ({ at: '2026-12-14T09', served, limited, unavailable: 0 });

function env(series) {
  return { CLOUDFLARE_ANALYTICS_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a',
    CONTENT_METADATA: { idFromName: name => name, get: name => ({ fetch: async () => Response.json({ series: series[name] || [] }) }) } };
}

describe('availability divergence check (S23)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('flags busy files whose reported counts differ from the sample by more than 20%, for the last full hour', async () => {
    const sql = vi.fn(async () => Response.json({ data: [
      { cid: cid(1), requests: 20000 }, { cid: cid(2), requests: 20000 }, { cid: cid(3), requests: 900 }] }));
    vi.stubGlobal('fetch', sql);
    const result = await availabilityDivergence(env({ [cid(1)]: [bucket(18000, 1500)], [cid(2)]: [bucket(10000)] }), new Date('2026-12-14T10:05:00Z'));
    expect(result).toEqual([{ cid: cid(2), hour: '2026-12-14T09', sampled: 20000, reported: 10000, divergence: 0.5 }]);
    expect((await sql.mock.calls[0][1]).body).toContain("timestamp >= toDateTime('2026-12-14 09:00:00') AND timestamp < toDateTime('2026-12-14 10:00:00')");
  });

  it('does nothing without its bindings', async () => {
    expect(await availabilityDivergence({}, new Date())).toEqual([]);
  });
});
