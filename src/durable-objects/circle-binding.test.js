import { describe, expect, it, vi } from 'vitest';
import { UserProfile } from './user-profile.js';
import { memoryState } from '../../test-utils/alias-fixture.js';
import { CIRCLE_SCOPES } from '../utils/circle-binding.js';

const gate = 'gate_CIRCLE0001', account = 'original_dba', user = 'original_service';
async function fixture() {
  const state = memoryState();
  await state.storage.put('profile', { user_id: user, dba_link: { account }, balance_cents: 100, api_keys: [], uploads: [] });
  let object = new UserProfile(state, {});
  const call = (action = '', body, method = body === undefined ? 'GET' : 'POST') => object.fetch(new Request(`https://internal/${action}`, {
    method, ...(body === undefined ? {} : { body: JSON.stringify(body) })
  }));
  const read = async () => (await (await call('circle')).json());
  const draft = (await (await call('circle/prepare', { gate, issuer: 'https://dba.test', account, price_microdollars: 100 })).json()).draft;
  const claim = () => call('circle/claim', { id: draft.id, account, service_account: user, max_cost_microdollars: 100 });
  const status = (state = 'active', checked_at = Date.now()) => ({ account, checked_at, binding: { id: draft.id, gate, audience: 'hashbin.org',
    service_account: user, state, created_at: checked_at - 1000, released_at: state === 'released' ? checked_at : null } });
  return { state, call, read, draft, claim, status, restart: () => { object = new UserProfile(state, {}); } };
}

describe('account-owned circle binding', () => {
  it('pins one pending identity before any provider request and preserves it after restart', async () => {
    const f = await fixture();
    const results = await Promise.all([f.claim(), f.claim()]);
    expect(results.every(r => r.ok)).toBe(true); // retries recover this same bind; they do not replace it
    f.restart();
    expect((await f.read()).binding).toMatchObject({ ...f.draft, scopes: CIRCLE_SCOPES, state: 'pending' });
    expect((await f.call('circle/prepare', { gate: 'gate_OTHER00001', issuer: 'https://dba.test', account, price_microdollars: 100 })).status).toBe(409);
    expect((await f.call('circle/admit', { binding: null, scope: 'content:write' })).status).toBe(409);
  });

  it('does not permit a failed reservation write to authorize dispatch', async () => {
    const f = await fixture(), put = f.state.storage.put.bind(f.state.storage);
    f.state.storage.put = vi.fn().mockRejectedValueOnce(new Error('invented failed write')).mockImplementation(put);
    expect((await f.claim()).status).toBe(500);
    expect((await f.read()).binding).toBeNull();
    expect((await f.claim()).status).toBe(200);
  });

  it.each(['account', 'id', 'gate', 'audience', 'service_account', 'created_at'])('refuses substituted provider %s', async field => {
    const f = await fixture(); await f.claim();
    const result = f.status();
    if (field === 'account') result.account = 'replacement';
    else result.binding[field] = field === 'created_at' ? Date.now() + 60000 : 'replacement';
    expect((await f.call('circle/record', { id: f.draft.id, result })).status).toBe(409);
    expect((await f.read()).binding.state).toBe('pending');
  });

  it('matches original creation, fresh time and monotonic release across restart', async () => {
    const f = await fixture(); await f.claim(); const active = f.status();
    expect((await f.call('circle/record', { id: f.draft.id, result: active })).status).toBe(200);
    const changed = structuredClone(active); changed.binding.created_at--;
    expect((await f.call('circle/record', { id: f.draft.id, result: changed })).status).toBe(409);
    const stale = structuredClone(active); stale.checked_at -= 31000;
    expect((await f.call('circle/record', { id: f.draft.id, result: stale })).status).toBe(409);
    const released = { ...active, binding: { ...active.binding, state: 'released', released_at: active.checked_at } };
    expect((await f.call('circle/record', { id: f.draft.id, result: released })).status).toBe(200);
    f.restart();
    expect((await f.call('circle/record', { id: f.draft.id, result: active })).status).toBe(409);
    expect((await f.call('circle/admit', { binding: null, scope: 'content:write' })).status).toBe(200);
    const prepared = await (await f.call('circle/prepare', { gate, issuer: 'https://dba.test', account, price_microdollars: 100 })).json();
    expect(prepared.draft.id).not.toBe(f.draft.id);
    const repeated = await (await f.call('circle/prepare', { gate, issuer: 'https://dba.test', account, price_microdollars: 100 })).json();
    expect(repeated.draft.id).toBe(prepared.draft.id);
  });

  it('retains protection across ordinary profile writes, unlink, relink, move and restore', async () => {
    const f = await fixture(); await f.claim();
    expect((await f.call('profile', { circle_binding: null, dba_link: null }, 'PUT')).status).toBe(200);
    expect((await f.call('dba/link', {}, 'DELETE')).status).toBe(409);
    expect((await f.call('dba/link', { account: 'other' }, 'PUT')).status).toBe(409);
    expect((await f.call('dba/link', { account }, 'PUT')).status).toBe(200);
    expect((await f.call('aliases/close', {})).status).toBe(409);
    expect((await f.call('__restore', { overwrite: true, entries: { profile: { user_id: user } } })).status).toBe(409);
    expect((await f.read()).binding.id).toBe(f.draft.id);
  });

  it('serializes move/restore against a concurrent reservation', async () => {
    const f = await fixture();
    const [claimed, restored] = await Promise.all([f.claim(), f.call('__restore', { overwrite: true, entries: { profile: { user_id: user } } })]);
    expect(claimed.status).toBe(200); expect(restored.status).toBe(409);
    const g = await fixture();
    expect((await g.call('aliases/close', {})).status).toBe(200);
    expect((await g.claim()).status).toBe(409);
  });

  it('fails a stale unbound admission after a concurrent activation, and only accepts this account and scope', async () => {
    const f = await fixture();
    expect((await f.call('circle/admit', { binding: null })).status).toBe(200);
    await f.claim(); const result = f.status(); await f.call('circle/record', { id: f.draft.id, result });
    for (const body of [{ binding: null }, { binding: f.draft.id, account: 'other', scope: 'content:write' },
      { binding: f.draft.id, account, scope: 'account:write' }]) expect((await f.call('circle/admit', body)).status).toBe(409);
    expect((await f.call('circle/admit', { binding: f.draft.id, account, scope: 'content:write' })).status).toBe(200);
  });
});
