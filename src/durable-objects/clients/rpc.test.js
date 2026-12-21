import { describe, expect, it, vi } from 'vitest';
import {
  doDelete,
  doFetch,
  doGet,
  doPatch,
  doPost,
  doPut,
  probeBinding,
  readBackupEntries,
  restoreBackupEntries,
  stub,
  withQuery,
} from './rpc.js';

function fakeBinding() {
  const seen = [];
  const binding = {
    idFromName: vi.fn(name => `id:${name}`),
    get: vi.fn(id => ({
      fetch: vi.fn(async request => {
        const body = request.method === 'GET' || request.method === 'DELETE' ? null : await request.text();
        seen.push({ id, method: request.method, url: request.url, headers: Object.fromEntries(request.headers), body });
        return Response.json({ ok: true });
      }),
    })),
  };
  return { binding, seen };
}

describe('durable-objects/clients/rpc', () => {
  it('resolves named stubs and probes bindings', () => {
    const { binding } = fakeBinding();
    const target = stub(binding, 'global');
    expect(binding.idFromName).toHaveBeenCalledWith('global');
    expect(binding.get).toHaveBeenCalledWith('id:global');
    expect(typeof target.fetch).toBe('function');
    expect(probeBinding(binding, 'health')).toBe(true);
  });

  it('formats query strings from strings, URLSearchParams, and objects', () => {
    expect(withQuery('/list')).toBe('/list');
    expect(withQuery('/list', '')).toBe('/list');
    expect(withQuery('/list', '?limit=5')).toBe('/list?limit=5');
    expect(withQuery('/list', 'limit=5')).toBe('/list?limit=5');
    expect(withQuery('/list', new URLSearchParams({ a: '1' }))).toBe('/list?a=1');
    expect(withQuery('/list', { a: 1, b: undefined, c: null, d: 'hi' })).toBe('/list?a=1&d=hi');
    expect(withQuery('/list', { a: undefined, b: null })).toBe('/list');
  });

  it('builds internal JSON and raw requests across HTTP verbs', async () => {
    const { binding, seen } = fakeBinding();
    const target = stub(binding, 'u1');

    await doGet(target, '/profile');
    await doPost(target, '/debit', { amount_cents: 5 });
    await doPut(target, '/item', { ok: true });
    await doPatch(target, '/item', { status: 'closed' });
    await doDelete(target, '/item');
    await doFetch(target, '/raw', { method: 'POST', rawBody: 'abc', headers: { 'x-test': '1' } });

    expect(seen.map(r => [r.method, r.url])).toEqual([
      ['GET', 'https://internal/profile'],
      ['POST', 'https://internal/debit'],
      ['PUT', 'https://internal/item'],
      ['PATCH', 'https://internal/item'],
      ['DELETE', 'https://internal/item'],
      ['POST', 'https://internal/raw'],
    ]);
    expect(JSON.parse(seen[1].body)).toEqual({ amount_cents: 5 });
    expect(seen[1].headers['content-type']).toBe('application/json');
    expect(seen[5].body).toBe('abc');
    expect(seen[5].headers['x-test']).toBe('1');
  });

  it('reads and restores raw backup entries', async () => {
    const { binding, seen } = fakeBinding();
    await readBackupEntries(binding, 'obj-1');
    await restoreBackupEntries(binding, 'obj-1', { entries: { k: 'v' }, overwrite: true });

    expect(seen[0]).toMatchObject({ id: 'id:obj-1', method: 'GET', url: 'https://internal/__backup' });
    expect(seen[1]).toMatchObject({ id: 'id:obj-1', method: 'POST', url: 'https://internal/__restore' });
    expect(JSON.parse(seen[1].body)).toEqual({ entries: { k: 'v' }, overwrite: true });
  });
});
