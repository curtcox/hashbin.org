import { afterEach, expect, it, vi } from 'vitest';
import { circleProvider, circleQuote } from './circle-provider.js';
const env = { ENVIRONMENT: 'local', DBA_ISSUER: 'http://localhost:18870', DBA_API_KEY: 'invented-local-key' };
afterEach(() => vi.unstubAllGlobals());

it('uses a fixed original issuer, no redirect following and bounded operator-only JSON', async () => {
  const fetch = vi.fn(async () => Response.json({ account: 'original' })); vi.stubGlobal('fetch', fetch);
  expect(await circleProvider(env, 'status', { account: 'original', binding: 'saved' })).toEqual({ account: 'original' });
  expect(fetch.mock.calls[0]).toEqual(['http://localhost:18870/api/v1/service-circles/status', expect.objectContaining({
    method: 'POST', redirect: 'manual', headers: { Authorization: 'ApiKey invented-local-key', 'Content-Type': 'application/json' },
    body: '{"account":"original","binding":"saved"}'
  })]);
  await expect(circleProvider(env, 'status', {}, 'http://localhost:18871')).rejects.toThrow('circle_provider_unavailable');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([
  () => Response.json({ dry_run: true, op: 'trust_change', price_microdollars: 100 }, { status: 201 }),
  () => new Response(null, { status: 302, headers: { Location: 'https://other.invalid' } }),
  () => new Response('{', { status: 200 }),
  () => Response.json([]),
  () => Response.json(null),
  () => new Response(' '.repeat(16385)),
  () => { throw new Error('invented provider outage'); }
])('refuses redirects, invalid/oversized receipts and outages', async reply => {
  vi.stubGlobal('fetch', vi.fn(reply));
  await expect(circleProvider(env, 'status', {})).rejects.toThrow('circle_provider_unavailable');
});

it('requires an exact nonnegative integer bind quote and never treats unknown status as release', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ dry_run: true, op: 'trust_change', price_microdollars: 100 }));
  expect(await circleQuote(env)).toBe(100);
  for (const price of [-1, 0.5, '100', null]) {
    vi.stubGlobal('fetch', async () => Response.json({ dry_run: true, op: 'trust_change', price_microdollars: price }));
    await expect(circleQuote(env)).rejects.toThrow('circle_price_unavailable');
  }
  vi.stubGlobal('fetch', async () => Response.json({ error: 'not_found' }, { status: 404 }));
  await expect(circleProvider(env, 'status', {})).rejects.toThrow('circle_status_unknown');
});
