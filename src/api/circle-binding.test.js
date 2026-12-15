import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupDba, DBA_ACCOUNT, ISSUER } from '../../test-utils/dba-fixture.js';
import { admitCircle } from '../auth/circle-binding.js';
import { circleActivationEnabled, circleResource } from '../utils/circle-binding.js';
import { generate256tHash } from '../utils/hash256t.js';
import { uploadOperationResource } from '../utils/upload-operation.js';

let t, draft, provider, requestPath;
const gate = 'gate_CIRCLE0001';
const post = (path, body) => t.call(t.session(`/api/account/circle/${path}`, { method: 'POST', body: JSON.stringify(body) }));
async function activate(extra = {}) {
  const cred = await t.issue([{ actions: ['hashbin:circle:manage'], resources: [circleResource(draft)], limits: { uses: { count: 1, per: 'total' } } }]);
  return t.call(await t.dbaRequest(cred, { method: 'POST', path: '/api/account/circle/activate', body: {
    binding: draft.id, expected_account: 'alice', consent: true, max_cost_microdollars: 100, ...extra
  } }));
}
function receipt(state = 'active') {
  const checked_at = Date.now();
  return { account: DBA_ACCOUNT, checked_at, binding: { id: draft.id, gate, audience: 'hashbin.org', service_account: 'alice',
    state, created_at: draft.created_at || checked_at - 1, released_at: state === 'released' ? checked_at : null } };
}
async function reserve() {
  return t.env.USER_PROFILES.get('alice').fetch(new Request('https://internal/circle/claim', { method: 'POST', body: JSON.stringify({
    id: draft.id, account: DBA_ACCOUNT, service_account: 'alice', max_cost_microdollars: 100
  }) }));
}
async function bind() {
  await reserve();
  const result = receipt(); draft.created_at = result.binding.created_at;
  await t.env.USER_PROFILES.get('alice').fetch(new Request('https://internal/circle/record', { method: 'POST', body: JSON.stringify({ id: draft.id, result }) }));
  return result;
}

beforeEach(async () => {
  t = await setupDba({ env: { DBA_API_KEY: 'invented-local-key' } }); await t.link();
  const originalFetch = t.fetch;
  provider = { bind: null, status: null, calls: [] };
  vi.stubGlobal('fetch', async (url, init) => {
    const path = String(url);
    if (!path.includes('/service-circles/')) return originalFetch(url, init);
    if (!path.endsWith('/bind')) expect(init.redirect).toBe('manual');
    provider.calls.push({ url: path, body: JSON.parse(init.body) });
    if (path.endsWith('bind?dry_run=1')) return Response.json({ dry_run: true, op: 'trust_change', price_microdollars: 100 });
    const value = path.endsWith('/status') ? provider.status : provider.bind;
    if (value instanceof Error) throw value;
    return Response.json(value || { error: 'unknown' }, { status: value ? 200 : 404 });
  });
  const prepared = await post('prepare', { gate }); expect(prepared.status).toBe(200);
  draft = (await prepared.json()).draft;
  const descriptor = { id: crypto.randomUUID(), cid: await generate256tHash(new TextEncoder().encode('invented file '.repeat(10))),
    retention_months: 1, max_cost_cents: 1, content_type: 'text/plain' };
  requestPath = uploadOperationResource(descriptor) + '&expected_account=alice';
});
afterEach(() => vi.unstubAllGlobals());

describe('local-only circle setup', () => {
  it('requires explicit exact-account consent and a device management grant before reserving', async () => {
    expect((await activate({ consent: false })).status).toBe(409);
    expect((await activate({ expected_account: 'other' })).status).toBe(409);
    const session = await t.issue([{ actions: ['hashbin:session'] }]);
    const response = await t.call(await t.dbaRequest(session, { method: 'POST', path: '/api/account/circle/activate', body: {
      binding: draft.id, expected_account: 'alice', consent: true, max_cost_microdollars: 100
    } }));
    expect(response.status).toBe(403);
    const saved = await t.env.USER_PROFILES.get('alice').state.storage.get('profile');
    // The attempted bind remains fail-closed when DBA refuses this broad session.
    expect(saved.circle_binding.state).toBe('pending');
    expect(provider.calls.filter(c => c.url.endsWith('/bind'))).toHaveLength(1);
  });

  it('saves only a matched uncached original-account policy and binding', async () => {
    const status = receipt(); draft.created_at = status.binding.created_at;
    provider.bind = { allow: true, account: DBA_ACCOUNT, expires_in: 0, circle_binding: status.binding,
      circle_policy: { account: DBA_ACCOUNT, checked_at: status.checked_at, gate: { id: gate, state: 'active', n: 2, min_wait_s: 15,
        receiving_approver_count: 2, approval_authority_count: 2 }, pending_change: null, pending_notice: null } };
    const response = await activate(); expect(response.status).toBe(200);
    expect((await response.json()).binding).toMatchObject({ state: 'active', account: DBA_ACCOUNT, service_account: 'alice' });
    const sent = provider.calls.find(c => c.url.endsWith('/bind'));
    expect(sent.body.service_circle).toEqual({ binding: draft.id, gate, service_account: 'alice', mode: 'bind' });
    expect(sent.body.resource).toBe(circleResource(draft));
  });

  it.each(['released', 'n', 'min_wait_s', 'receiving_approver_count', 'approval_authority_count'])('keeps malformed initial %s receipts pending', async field => {
    const status = receipt();
    const policy = { account: DBA_ACCOUNT, checked_at: status.checked_at, gate: { id: gate, state: 'active', n: 2, min_wait_s: 15,
      receiving_approver_count: 2, approval_authority_count: 2 }, pending_change: null, pending_notice: null };
    if (field === 'released') { status.binding.state = 'released'; status.binding.released_at = status.checked_at; }
    else policy.gate[field] = String(policy.gate[field]);
    provider.bind = { allow: true, account: DBA_ACCOUNT, expires_in: 0, circle_binding: status.binding, circle_policy: policy };
    expect((await activate()).status).toBe(503);
    expect((await t.env.USER_PROFILES.get('alice').state.storage.get('profile')).circle_binding.state).toBe('pending');
  });

  it('keeps lost activation pending across restart and recovers through status without binding again', async () => {
    provider.bind = new Error('invented lost reply');
    expect((await activate()).status).toBe(503);
    const profile = t.env.USER_PROFILES.get('alice');
    expect((await profile.state.storage.get('profile')).circle_binding.state).toBe('pending');
    provider.status = receipt();
    const checked = await post('check', {}); expect(checked.status).toBe(200);
    expect((await checked.json()).binding.state).toBe('active');
    expect(provider.calls.filter(c => c.url.endsWith('/bind'))).toHaveLength(1);
    expect(provider.calls.find(c => c.url.endsWith('/status')).body).toEqual({ audience: 'hashbin.org', account: DBA_ACCOUNT, binding: draft.id });
  });

  it('fails closed on unknown, unavailable and substituted status; only original release removes protection', async () => {
    const original = await bind();
    for (const value of [null, new Error('offline'), { ...original, account: 'other' }, { ...original, checked_at: Date.now() - 31000 }]) {
      provider.status = value; expect((await post('check', {})).status).toBe(503);
      expect((await t.env.USER_PROFILES.get('alice').state.storage.get('profile')).circle_binding.state).toBe('active');
    }
    provider.status = { ...original, checked_at: Date.now(), binding: { ...original.binding, state: 'released', released_at: Date.now() } };
    expect((await post('check', {})).status).toBe(200);
    expect((await t.call(t.session('/api/auth/dba/link', { method: 'DELETE' }))).status).toBe(200);
  });

  it('leaves activation unavailable in production', async () => {
    t.env.ENVIRONMENT = 'production';
    const credential = await t.issue([{ actions: ['hashbin:circle:manage'], resources: [circleResource(draft)] }]);
    const response = await t.call(await t.dbaRequest(credential, { method: 'POST', path: '/api/account/circle/activate', body: {} }));
    expect(response.status).toBe(404);
  });

  it('turns activation on only in local mode or with CIRCLE_ACTIVATION = "on"', () => {
    expect(circleActivationEnabled({ ENVIRONMENT: 'local' })).toBe(true);
    expect(circleActivationEnabled({ ENVIRONMENT: 'production' })).toBe(false);
    expect(circleActivationEnabled({ ENVIRONMENT: 'production', CIRCLE_ACTIVATION: 'yes' })).toBe(false);
    expect(circleActivationEnabled({ ENVIRONMENT: 'production', CIRCLE_ACTIVATION: 'on' })).toBe(true);
  });

  it('opens activation in production only when CIRCLE_ACTIVATION is on', async () => {
    t.env.ENVIRONMENT = 'production';
    t.env.CIRCLE_ACTIVATION = 'on';
    const credential = await t.issue([{ actions: ['hashbin:circle:manage'], resources: [circleResource(draft)] }]);
    const response = await t.call(await t.dbaRequest(credential, { method: 'POST', path: '/api/account/circle/activate', body: {} }));
    expect(response.status).not.toBe(404);
  });
});

describe('account-wide publishing barrier', () => {
  it('rejects sessions, API keys, OAuth and DBA session credentials before a publishing effect', async () => {
    await bind();
    const session = await t.issue([{ actions: ['hashbin:session'] }]);
    for (const path of ['/api/content', '/api/content/' + requestPath.split('/')[3] + '/upload', requestPath, '/api/publish']) {
      for (const request of [t.session(path, { method: 'POST', body: 'invented' }),
        await t.dbaRequest(session, { method: 'POST', path })]) {
        const response = await t.call(request);
        expect(response.status, await response.clone().text()).toBeGreaterThanOrEqual(403);
      }
    }
    for (const authMethod of ['clerk', 'apikey', 'oauth']) {
      const denied = await admitCircle(new Request('https://hashbin.org/api/content', { method: 'POST' }), t.env,
        { authenticated: true, user: { userId: 'alice', authMethod } }, 'content:write', 'invented');
      expect(denied.status).toBe(403);
    }
    expect(t.online.calls.every(call => call.service_circle?.binding === draft.id)).toBe(true);
    expect(await t.balance('alice')).toBe(1000);
  });

  it('requires fresh exact binding authorization even for an older ungated writing grant', async () => {
    const status = await bind(), resource = requestPath.split('&expected_account=')[0];
    const credential = await t.issue([{ actions: ['hashbin:content:write'], resources: [resource] }]);
    t.online.answer = { allow: false, code: 'gate_pending', gate_request: { id: 'req_circle', retry_after: 15 } };
    const response = await t.call(await t.dbaRequest(credential, { method: 'POST', path: requestPath }));
    expect(response.status).toBe(403); expect((await response.json()).code).toBe('gate_pending');
    expect(t.online.calls.at(-1)).toMatchObject({ action: 'hashbin:content:write', resource,
      service_circle: { binding: draft.id, gate, service_account: 'alice', mode: 'enforce' } });
    const auth = { authenticated: true, user: { userId: 'alice', authMethod: 'dba', scopes: [], dba: { account: DBA_ACCOUNT, kind: 'device' } } };
    t.online.answer = { allow: true, account: DBA_ACCOUNT, expires_in: 0, circle_binding: status.binding,
      circle_policy: { checked_at: Date.now() } };
    const request = await t.dbaRequest(credential, { method: 'POST', path: requestPath });
    expect(await admitCircle(request, t.env, auth, 'content:write', resource)).toBeNull();
    expect(await admitCircle(await t.dbaRequest(credential, { method: 'POST', path: requestPath }), t.env, auth, 'content:write', resource)).toBeNull();
    expect(t.online.calls).toHaveLength(3); // no cache or old permit authorizes the second request
  });

  it('does not accept cached decisions, another binding/account or provider failure', async () => {
    const status = await bind();
    const credential = await t.issue([{ actions: ['hashbin:content:write'] }]);
    for (const result of [{ allow: true, expires_in: 30, account: DBA_ACCOUNT, circle_binding: status.binding, circle_policy: { checked_at: Date.now() } },
      { allow: true, expires_in: 0, account: 'other', circle_binding: status.binding, circle_policy: { checked_at: Date.now() } },
      { allow: true, expires_in: 0, account: DBA_ACCOUNT, circle_binding: { ...status.binding, id: crypto.randomUUID() }, circle_policy: { checked_at: Date.now() } },
      { allow: false, code: 'unavailable' }]) {
      t.online.answer = result;
      expect((await t.call(await t.dbaRequest(credential, { method: 'POST', path: requestPath }))).status).toBeGreaterThanOrEqual(403);
    }
    expect(await t.balance('alice')).toBe(1000);
  });
});
