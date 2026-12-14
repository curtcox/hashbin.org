/**
 * Step-up device grants (todo/dba_only_accounts.md D2): hashbin:account reaches account routes only
 * after DBA answers online with a gate the owner approved.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupDba } from '../../test-utils/dba-fixture.js';

let t;
beforeEach(async () => {
  t = await setupDba({ env: { DBA_API_KEY: 'dba_operator_key', DOWNLOAD_TOKEN_SECRET: 'test-download-secret' } });
  expect((await t.link('alice')).status).toBe(200);
});
afterEach(() => vi.unstubAllGlobals());

const approved = { allow: true, gates: [{ kind: 'dba-device', by: 'answer' }] };
const mintKey = async credential => t.call(await t.dbaRequest(credential, { method: 'POST', path: '/api/auth/apikeys', body: { name: 'from device', scopes: ['content:write'] } }));
const body = async response => ({ status: response.status, ...(await response.json()) });

describe('hashbin:account with step-up', () => {
  it('mints an API key after the owner approves on another device', async () => {
    t.online.answer = approved;
    const credential = await t.issue([{ actions: ['hashbin:account'], require: { step_up: true } }]);
    expect((await mintKey(credential)).status).toBe(201);
    expect(t.online.calls.map(c => c.action)).toEqual(['hashbin:account']);
  });

  it('waits while the step-up is pending', async () => {
    t.online.answer = { allow: false, code: 'step_up_required', gate_request: { id: 'gr_1', retry_after: 3 } };
    const credential = await t.issue([{ actions: ['hashbin:account'], require: { step_up: true } }]);
    expect(await body(await mintKey(credential))).toMatchObject({ status: 403, error: 'step_up_required', gate_request: { id: 'gr_1' } });
  });

  it('refuses an online allow that no person answered', async () => {
    const credential = await t.issue([{ actions: ['hashbin:account'], require: { online: true } }]);
    t.online.answer = { allow: true };
    expect(await body(await mintKey(credential))).toMatchObject({ status: 403, error: 'step_up_not_granted' });
    t.online.answer = { allow: true, gates: [{ kind: 'dba-device', by: 'timeout' }] };
    expect(await body(await mintKey(credential))).toMatchObject({ status: 403, error: 'step_up_not_granted' });
  });

  it('never counts offline: a plain grant still goes online and needs the approval', async () => {
    t.online.answer = { allow: true };
    const credential = await t.issue([{ actions: ['hashbin:account'] }]);
    expect(await body(await mintKey(credential))).toMatchObject({ status: 403, error: 'step_up_not_granted' });
  });

  it('steps a device session up for one account request', async () => {
    t.online.answer = approved;
    const credential = await t.issue([{ actions: ['hashbin:session', 'hashbin:account'] }, { actions: ['hashbin:account'], require: { step_up: true } }]);
    expect((await t.call(await t.dbaRequest(credential, { path: '/api/balance' }))).status).toBe(200);
    expect(t.online.calls).toHaveLength(0);
    expect((await mintKey(credential)).status).toBe(201);
    expect(t.online.calls).toHaveLength(1);
  });

  it('is refused when the account turned step-up off', async () => {
    await t.env.USER_PROFILES.get('alice').fetch(new Request('https://internal/sign-in/methods', { method: 'PUT', body: JSON.stringify({ methods: { dba_step_up: false } }) }));
    t.online.answer = approved;
    const credential = await t.issue([{ actions: ['hashbin:account'], require: { step_up: true } }]);
    expect(await body(await mintKey(credential))).toMatchObject({ status: 403, error: 'sign_in_method_disabled' });
    expect(t.online.calls).toHaveLength(0);
  });

  it('leaves a device session without hashbin:account out of account routes', async () => {
    const credential = await t.issue([{ actions: ['hashbin:session'] }]);
    expect(await body(await mintKey(credential))).toMatchObject({ status: 403, error: 'session_required' });
  });
});
