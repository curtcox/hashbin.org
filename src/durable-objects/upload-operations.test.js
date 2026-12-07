import { expect, it, vi } from 'vitest';
import { UserProfile } from './user-profile.js';
import { generate256tHash } from '../utils/hash256t.js';
import { COST_POLICY } from '../utils/cost-policy.js';

async function fixture() {
  const map = new Map([['profile', { user_id: 'test', balance_cents: 100 }]]);
  const state = { storage: { get: async key => structuredClone(map.get(key)), put: vi.fn(async (key, value) => map.set(key, structuredClone(value))) } };
  const descriptor = { version: 1, id: crypto.randomUUID(), cid: await generate256tHash(new TextEncoder().encode('invented '.repeat(10))),
    retention_months: 1, max_cost_cents: 1, content_type: 'text/plain' };
  let profile = new UserProfile(state, {});
  return { map, state, descriptor, restart: () => { profile = new UserProfile(state, {}); },
    call: (action, extra = {}) => profile.fetch(new Request(`http://internal/upload-operations/${action}`, {
      method: 'POST', body: JSON.stringify({ descriptor, ...extra })
    })) };
}

it('commits exactly one durable dispatch claim across concurrent requests and cold restart', async () => {
  const f = await fixture();
  const reads = await f.call('read'); expect((await reads.json()).operation).toBeNull();
  expect(f.state.storage.put).not.toHaveBeenCalled();
  const results = await Promise.all(Array.from({ length: 10 }, () => f.call('claim')));
  expect(results.filter(row => row.status === 200)).toHaveLength(1);
  expect(results.filter(row => row.status === 409)).toHaveLength(9);
  const claim = (await results.find(row => row.ok).json()).claim;
  f.restart(); expect((await f.call('claim')).status).toBe(409);
  const read = (await (await f.call('read')).json()).operation;
  expect(read).toMatchObject({ ...f.descriptor, state: 'unconfirmed', receipt: null }); expect(read).not.toHaveProperty('claim');
  const receipt = { cid: f.descriptor.cid, size_bytes: 90, cost_cents: 1, expires_at: new Date(Date.now() + 86400000).toISOString() };
  expect((await f.call('finish', { claim: 'wrong', receipt })).status).toBe(409);
  expect((await f.call('finish', { claim, receipt: { ...receipt, size_bytes: 91 } })).status).toBe(400);
  expect((await f.call('finish', { claim, receipt })).status).toBe(200);
  f.restart(); expect((await f.call('read')).status).toBe(200); expect((await f.call('claim')).status).toBe(409);
  expect((await (await f.call('read')).json()).operation).toMatchObject({ state: 'stored', receipt });
});

it('rejects changed semantics under one ID and never evicts old or uncertain operations for capacity', async () => {
  const f = await fixture(); await f.call('claim');
  for (const change of [{ retention_months: 2 }, { max_cost_cents: 2 }, { content_type: 'application/json' },
    { cid: await generate256tHash(new TextEncoder().encode('another file')) }]) {
    expect((await f.call('read', { descriptor: { ...f.descriptor, ...change } })).status).toBe(409);
    expect((await f.call('claim', { descriptor: { ...f.descriptor, ...change } })).status).toBe(409);
  }
  const original = f.map.get('upload-operations')[0];
  f.map.set('upload-operations', Array.from({ length: COST_POLICY.uploadOperationsPerAccount }, (_, i) =>
    ({ ...original, descriptor: { ...original.descriptor, id: i === 0 ? original.descriptor.id : crypto.randomUUID() } })));
  expect((await f.call('claim', { descriptor: { ...f.descriptor, id: crypto.randomUUID() } })).status).toBe(409);
  expect(f.map.get('upload-operations')).toHaveLength(COST_POLICY.uploadOperationsPerAccount);
});

it('failed claim and receipt writes leave no new dispatch authority', async () => {
  const f = await fixture(), put = f.state.storage.put.getMockImplementation();
  f.state.storage.put.mockRejectedValueOnce(new Error('invented claim write failure'));
  expect((await f.call('claim')).status).toBe(500); expect((await (await f.call('read')).json()).operation).toBeNull();
  const { claim } = await (await f.call('claim')).json();
  f.state.storage.put.mockRejectedValueOnce(new Error('invented receipt write failure'));
  expect((await f.call('finish', { claim, receipt: { cid: f.descriptor.cid, size_bytes: 90, cost_cents: 1,
    expires_at: new Date(Date.now() + 86400000).toISOString() } })).status).toBe(500);
  f.state.storage.put.mockImplementation(put); f.restart();
  expect((await f.call('claim')).status).toBe(409);
  expect((await (await f.call('read')).json()).operation.state).toBe('unconfirmed');
});
