import { describe, expect, it, vi } from 'vitest';
import { activeSupplierUrls, redirectable, SUPPLIER_CHECKS } from './supplier-redirects.js';
import { reserveDownloads } from './content-availability.js';

const past = '2026-01-01T00:00:00Z';
const supplier = (id, url = `https://${id}.example/cid`) => ({ supplier_id: id, supplier_url: url, verified_at: past });

function registry(active = {}) {
  const fetch = vi.fn();
  return {
    fetch,
    SUPPLIER_REGISTRY: {
      idFromName: id => id,
      get: id => ({ fetch: async request => { fetch(id, request.url);
        if (active[id] === 'down') throw new Error('unreachable');
        return Response.json({ is_active: active[id] ?? true }); } })
    }
  };
}

describe('supplier redirects (B10)', () => {
  it('redirects only expired files that were not deleted or disputed', () => {
    const content = { expires_at: past, alternate_suppliers: [supplier('a')] };
    expect(redirectable(content)).toBe(true);
    expect(redirectable({ ...content, expires_at: '2099-01-01T00:00:00Z' })).toBe(false);
    expect(redirectable({ ...content, deleted_at: past })).toBe(false);
    expect(redirectable({ ...content, disputed: true })).toBe(false);
    expect(redirectable({ ...content, contested: true })).toBe(false);
    expect(redirectable({ ...content, alternate_suppliers: [] })).toBe(false);
  });

  it('returns active https suppliers and skips inactive, unreachable and unverified ones', async () => {
    const env = registry({ off: false, down: 'down' });
    const content = { expires_at: past, alternate_suppliers: [supplier('on'), supplier('off'), supplier('down'),
      { ...supplier('new'), verified_at: undefined }, supplier('http', 'http://plain.example/cid')] };
    expect(await activeSupplierUrls(env, content)).toEqual(['https://on.example/cid']);
  });

  it('checks at most a few suppliers per lookup', async () => {
    const env = registry();
    const content = { expires_at: past, alternate_suppliers: Array.from({ length: 10 }, (_, i) => supplier(`s${i}`)) };
    expect(await activeSupplierUrls(env, content)).toHaveLength(SUPPLIER_CHECKS);
    expect(env.fetch).toHaveBeenCalledTimes(SUPPLIER_CHECKS);
  });

  it("names suppliers in an expired file's reservation refusal, never in a deleted one", async () => {
    const env = registry();
    const content = { expires_at: past, alternate_suppliers: [supplier('a')] };
    const budget = { reserved: 0, purchases: {} };
    expect(await reserveDownloads(env, content, budget)).toEqual({ status: 404, granted: false,
      body: { count: 0, suppliers: ['https://a.example/cid'] } });
    expect((await reserveDownloads(env, { ...content, deleted_at: past }, budget)).body).toEqual({ count: 0 });
    expect(env.fetch).toHaveBeenCalledTimes(1);
  });
});
