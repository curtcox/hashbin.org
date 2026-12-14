/**
 * ExpirationIndex: one row per file, paged reads, and migration of legacy date arrays.
 */
import { describe, it, expect } from 'vitest';
import { memoryState } from '../../test-utils/alias-fixture.js';
import { ExpirationIndex } from './expiration-index.js';

function index(initial = {}) {
  const state = memoryState(initial);
  return { state, object: new ExpirationIndex(state, { ENVIRONMENT: 'test' }) };
}
const post = (object, path, body) => object.fetch(new Request(`http://test/${path}`, { method: 'POST', body: JSON.stringify(body) }));
const expired = async (object, query) => (await object.fetch(new Request(`http://test/expired?${query}`))).json();

describe('ExpirationIndex', () => {
  it('registers idempotently, one row per file', async () => {
    const { state, object } = index();
    for (let i = 0; i < 2; i++) {
      const response = await post(object, 'register', { hash_256t: 'a', expires_at: '2026-02-01T10:00:00Z' });
      expect(await response.json()).toEqual({ success: true, date: '2026-02-01' });
    }
    await post(object, 'register', { hash_256t: 'b', expires_at: '2026-02-01T23:00:00Z' });
    expect([...state.values.keys()].sort()).toEqual(['exp:2026-02-01:a', 'exp:2026-02-01:b']);
  });

  it('unregisters and moves files between dates', async () => {
    const { state, object } = index();
    await post(object, 'register', { hash_256t: 'a', expires_at: '2026-02-01T00:00:00Z' });
    expect(await (await post(object, 'update', { hash_256t: 'a', old_expires_at: '2026-02-01T00:00:00Z', new_expires_at: '2026-02-01T12:00:00Z' })).json())
      .toEqual({ success: true, unchanged: true });
    await post(object, 'update', { hash_256t: 'a', old_expires_at: '2026-02-01T00:00:00Z', new_expires_at: '2026-03-01T00:00:00Z' });
    expect([...state.values.keys()]).toEqual(['exp:2026-03-01:a']);
    await post(object, 'unregister', { hash_256t: 'a', expires_at: '2026-03-01' });
    expect(state.values.size).toBe(0);
  });

  it('lists files due on or before a date, oldest first, a page at a time', async () => {
    const { object } = index();
    for (const [cid, date] of [['old', '2026-01-01'], ['a', '2026-02-01'], ['b', '2026-02-01'], ['later', '2026-02-02']]) {
      await post(object, 'register', { hash_256t: cid, expires_at: `${date}T00:00:00Z` });
    }
    const first = await expired(object, 'date=2026-02-01&limit=2');
    expect(first.entries).toEqual([{ date: '2026-01-01', hash: 'old' }, { date: '2026-02-01', hash: 'a' }]);
    const second = await expired(object, `date=2026-02-01&limit=2&cursor=${encodeURIComponent(first.cursor)}`);
    expect(second.hashes).toEqual(['b']);
    expect(second.cursor).toBeNull();
  });

  it('moves legacy date arrays into rows when read or written', async () => {
    const { state, object } = index({ '2026-01-01': ['x', 'y'], '2026-05-01': ['z'] });
    expect((await expired(object, 'date=2026-02-01')).hashes).toEqual(['x', 'y']);
    expect(state.values.has('2026-01-01')).toBe(false);
    expect(state.values.get('2026-05-01')).toEqual(['z']);
    await post(object, 'unregister', { hash_256t: 'z', expires_at: '2026-05-01' });
    expect(state.values.size).toBe(2);
  });

  it('rejects bad input and reports stats', async () => {
    const { object } = index({ '2026-01-01': ['x'] });
    expect((await post(object, 'register', { hash_256t: 'a', expires_at: 'soon' })).status).toBe(400);
    expect((await object.fetch(new Request('http://test/expired'))).status).toBe(400);
    await post(object, 'register', { hash_256t: 'a', expires_at: '2026-02-01T00:00:00Z' });
    const stats = await (await object.fetch(new Request('http://test/stats'))).json();
    expect(stats).toEqual({ total_dates: 2, dates: [{ date: '2026-01-01', count: 1 }, { date: '2026-02-01', count: 1 }], truncated: false });
  });
});
