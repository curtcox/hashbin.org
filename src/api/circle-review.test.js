import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setupDba, DBA_ACCOUNT, ISSUER } from '../../test-utils/dba-fixture.js';
import { circleResource } from '../utils/circle-binding.js';

let t, draft, status, remote;
const gate = 'gate_CIRCLE0001';
const local = (path, method = 'GET', body) => t.call(t.session(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) }));
const path = suffix => `/api/account/circle/${draft.id}${suffix}?expected_account=alice`;
const device = async (scope, resources = [circleResource(draft)]) => t.issue([{ actions: [`hashbin:circle:${scope}`], resources }]);
const call = async (credential, suffix = '', method = 'GET', body) => t.call(await t.dbaRequest(credential, { path: path(suffix), method, body }));
const profile = () => t.env.USER_PROFILES.get('alice');
const rpc = (action, body) => profile().fetch(new Request(`https://internal/circle/${action}`, { method: 'POST', body: JSON.stringify(body) }));
beforeEach(async () => {
  t = await setupDba({ env: { DBA_API_KEY: 'invented-key' } }); await t.link();
  const original = t.fetch; remote = { calls: [], status: null };
  vi.stubGlobal('fetch', async (url, options) => {
    if (!String(url).includes('/service-circles/')) return original(url, options);
    remote.calls.push(JSON.parse(options.body));
    if (String(url).endsWith('bind?dry_run=1')) return Response.json({ dry_run: true, op: 'trust_change', price_microdollars: 100 });
    return remote.status ? Response.json(remote.status) : Response.json({ error: 'unknown' }, { status: 404 });
  });
  draft = (await (await local('/api/account/circle/prepare', 'POST', { gate })).json()).draft;
  const checked_at = Date.now();
  status = { account: DBA_ACCOUNT, checked_at, release: null, binding: { id: draft.id, gate, audience: 'hashbin.org', service_account: 'alice',
    state: 'active', created_at: checked_at - 1000, released_at: null } };
});
afterEach(() => vi.unstubAllGlobals());
async function activate() {
  await rpc('claim', { id: draft.id, account: DBA_ACCOUNT, service_account: 'alice', max_cost_microdollars: 100 });
  await rpc('record', { id: draft.id, result: status });
  remote.status = structuredClone(status);
}

it('reads only one exact draft without session, publishing, preparation or check powers', async () => {
  const credential = await device('read');
  const read = await call(credential); expect(read.status).toBe(200);
  expect(await read.json()).toMatchObject({ version: 1, account_id: 'alice', resource: circleResource(draft), draft, binding: null });
  for (const [method, target, body] of [['GET', '/api/account/circle'], ['GET', '/api/balance'], ['POST', '/api/account/circle/prepare', { gate }],
    ['POST', '/api/account/circle/activate', { binding: draft.id, expected_account: 'alice', consent: true, max_cost_microdollars: 100 }]]) {
    expect((await t.call(await t.dbaRequest(credential, { method, path: target, body }))).status).toBe(403);
  }
  expect((await call(credential, '/check', 'POST', { binding: draft.id, expected_account: 'alice' })).status).toBe(403);
  expect((await call(await device('read', ['different-resource']))).status).toBe(403);
  expect(remote.calls.filter(c => c.binding)).toHaveLength(0);
});

it('pins expected account before any operator review and never treats unknown status as release', async () => {
  await activate(); const credential = await device('read');
  const wrong = await t.call(await t.dbaRequest(credential, { path: path('/review').replace('expected_account=alice', 'expected_account=other') }));
  expect(wrong.status).toBe(409); expect(remote.calls.filter(c => c.binding)).toHaveLength(0);
  remote.status = null;
  expect((await call(credential, '/review')).status).toBe(503);
  expect((await profile().state.storage.get('profile')).circle_binding.state).toBe('active');
});

it('reviews original full-day release without writing; a separately scoped explicit check alone records released state', async () => {
  await activate(); const read = await device('read'), check = await device('check');
  remote.status.release = { id: 'change_exact', kind: 'detach-service', status: 'waiting', requested_at: status.checked_at - 2,
    announced_at: status.checked_at - 1, effective_at: status.checked_at - 1 + 86400000, delivery_failed: false };
  const before = (await profile().state.storage.get('profile')).circle_binding;
  const reviewed = await call(read, '/review'); expect(reviewed.status).toBe(200);
  expect((await reviewed.json()).provider.release).toEqual(remote.status.release);
  expect((await profile().state.storage.get('profile')).circle_binding).toEqual(before);
  remote.status = { ...status, binding: { ...status.binding, state: 'released', released_at: status.checked_at } };
  expect((await (await call(read, '/review')).json()).provider.binding.state).toBe('released');
  expect((await profile().state.storage.get('profile')).circle_binding.state).toBe('active');
  expect((await call(check)).status).toBe(403);
  expect((await call(check, '/check', 'POST', { binding: draft.id, expected_account: 'other' })).status).toBe(409);
  expect((await call(check, '/check', 'POST', { binding: draft.id, expected_account: 'alice' })).status).toBe(200);
  expect((await profile().state.storage.get('profile')).circle_binding.state).toBe('released');
  expect(remote.calls.at(-1)).toEqual({ audience: 'hashbin.org', account: DBA_ACCOUNT, binding: draft.id });
});

it.each(['kind', 'effective_at', 'announced_at', 'requested_at'])('refuses malformed %s release summaries without weakening saved state', async field => {
  await activate();
  remote.status.release = { id: 'change_exact', kind: 'detach-service', status: 'waiting', requested_at: status.checked_at - 2,
    announced_at: status.checked_at - 1, effective_at: status.checked_at - 1 + 86400000, delivery_failed: false };
  remote.status.release[field] = field === 'kind' ? 'remove-member' : status.checked_at;
  if (field === 'requested_at') remote.status.release[field] = status.checked_at + 1;
  expect((await call(await device('read'), '/review')).status).toBe(503);
  expect((await profile().state.storage.get('profile')).circle_binding.state).toBe('active');
});
