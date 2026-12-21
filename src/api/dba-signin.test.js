/**
 * Sign in with devicebasedauth.org (done/dba_only_accounts.md D1, D3), through the Worker with
 * the fake DBA issuer of test-utils/dba-fixture.js.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ORIGIN, setupDba } from '../../test-utils/dba-fixture.js';
import { DEFAULT_SIGN_IN_METHODS } from '../durable-objects/user-profile-sign-in.js';

let t;
beforeEach(async () => {
  t = await setupDba({ env: { OAUTH_SIGNING_KEY: 'test-sign-in-signing-key', DOWNLOAD_TOKEN_SECRET: 'test-download-secret' } });
});
afterEach(() => vi.unstubAllGlobals());

const post = (path, body, headers = {}) => new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const bearer = (token, path, init = {}) => new Request(`${ORIGIN}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers || {}) } });

/** The whole browser round trip; returns the finish response's body and status. */
async function signIn(account = 'bob_dba', { tamper } = {}) {
  const started = await t.call(post('/api/auth/dba/signin/start', {}));
  expect(started.status).toBe(200);
  const { url, ticket } = await started.json();
  const authorize = new URL(url);
  t.oidc.nonce = authorize.searchParams.get('nonce');
  t.oidc.account = account;
  const finish = await t.call(post('/api/auth/dba/signin/finish', { code: 'good-code', state: authorize.searchParams.get('state'), ticket: tamper ? tamper(ticket) : ticket }));
  return { status: finish.status, body: await finish.json() };
}

describe('signing in with devicebasedauth.org', () => {
  it('creates a linked account for a new DBA account and signs it in as the account itself', async () => {
    const { status, body } = await signIn('bob_dba');
    expect(status).toBe(200);
    expect(body).toMatchObject({ user_id: 'dba_bob_dba', created: true, dba_account: 'bob_dba', expires_in: 43200 });
    expect(body.session).toMatch(/^hbs_/);
    const me = await (await t.call(bearer(body.session, '/api/auth/session'))).json();
    expect(me).toMatchObject({ user_id: 'dba_bob_dba', auth_method: 'dba_signin' });
    expect(await (await t.call(bearer(body.session, '/api/auth/dba/link'))).json()).toMatchObject({ linked: true, account: 'bob_dba' });
    // An account route that device sessions never reach
    const key = await t.call(bearer(body.session, '/api/auth/apikeys', { method: 'POST', body: JSON.stringify({ name: 'ci', scopes: ['content:write'] }) }));
    expect(key.status).toBe(201);
  });

  it('finishes an owner-authorized terminal sign-in through the registered callback', async () => {
    const started = await t.call(post('/api/auth/dba/signin/start', { terminal_port: 53002 }));
    expect(started.status).toBe(200);
    const { url, ticket, terminal_state: state } = await started.json();
    const authorize = new URL(url);
    t.oidc.nonce = authorize.searchParams.get('nonce');
    t.oidc.account = 'terminal_dba';
    const params = new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'good-code' });
    const callback = await t.call(new Request(`${ORIGIN}/auth/dba/callback?${params}`));
    expect(callback.status).toBe(303);
    expect(callback.headers.get('Referrer-Policy')).toBe('no-referrer');
    const local = new URL(callback.headers.get('Location'));
    expect(local.origin).toBe('http://127.0.0.1:53002');
    expect(local.searchParams.get('state')).toBe(state);
    expect(local.searchParams.get('code')).toBe('good-code');
    params.set('state', `${params.get('state')}invalid`);
    const forged = await t.call(new Request(`${ORIGIN}/auth/dba/callback?${params}`));
    expect(forged.status).toBe(400);
    expect(forged.headers.has('Location')).toBe(false);
    const finished = await t.call(post('/api/auth/dba/signin/finish', {
      ...Object.fromEntries(local.searchParams), ticket
    }));
    expect(finished.status).toBe(200);
    expect(await finished.json()).toMatchObject({ user_id: 'dba_terminal_dba', created: true });
  });

  it('opens the account a DBA account is already linked to', async () => {
    expect((await t.link('alice', 'alice_dba')).status).toBe(200);
    const { status, body } = await signIn('alice_dba');
    expect(status).toBe(200);
    expect(body).toMatchObject({ user_id: 'alice', created: false });
    expect((await (await t.call(bearer(body.session, '/api/auth/session'))).json()).user_id).toBe('alice');
  });

  it('signs the same DBA account in to the same account again', async () => {
    const first = await signIn('carol_dba');
    const second = await signIn('carol_dba');
    expect([first.body.user_id, second.body.created]).toEqual(['dba_carol_dba', false]);
  });

  it('refuses a forged or damaged ticket', async () => {
    const { status, body } = await signIn('bob_dba', { tamper: ticket => `${ticket.slice(0, -4)}AAAA` });
    expect([status, body.error]).toEqual([400, 'sign_in_expired']);
    const missing = await t.call(post('/api/auth/dba/signin/finish', { code: 'good-code', state: 'x' }));
    expect(missing.status).toBe(400);
  });

  it('refuses a state the ticket was not made for', async () => {
    const started = await (await t.call(post('/api/auth/dba/signin/start', {}))).json();
    const answer = await t.call(post('/api/auth/dba/signin/finish', { code: 'good-code', state: 'attacker-state', ticket: started.ticket }));
    expect([answer.status, (await answer.json()).error]).toEqual([400, 'sign_in_failed']);
  });

  it('is unavailable without a signing key', async () => {
    delete t.env.OAUTH_SIGNING_KEY;
    const answer = await t.call(post('/api/auth/dba/signin/start', {}));
    expect(answer.status).toBe(503);
  });

  it('ends the session at logout, whatever the token says', async () => {
    const { body } = await signIn();
    expect((await t.call(bearer(body.session, '/api/auth/logout', { method: 'POST' }))).status).toBe(200);
    const after = await t.call(bearer(body.session, '/api/auth/session'));
    expect([after.status, (await after.json()).error]).toEqual([401, 'AUTH_EXPIRED']);
  });

  it('refuses a token signed with another key', async () => {
    const { body } = await signIn();
    t.env.OAUTH_SIGNING_KEY = 'another-key';
    expect((await t.call(bearer(body.session, '/api/auth/session'))).status).toBe(401);
  });

  it('cannot unlink the only way into an account it created', async () => {
    const { body } = await signIn();
    const answer = await t.call(bearer(body.session, '/api/auth/dba/link', { method: 'DELETE' }));
    expect([answer.status, (await answer.json()).error]).toEqual([409, 'last_sign_in_method']);
  });

  it('deletes the account from a fresh sign-in, which ends the session', async () => {
    const { body } = await signIn();
    const deleted = await t.call(bearer(body.session, '/api/auth/account', { method: 'DELETE', body: JSON.stringify({ confirmed: true }) }));
    expect(deleted.status).toBe(200);
    expect((await t.call(bearer(body.session, '/api/auth/session'))).status).toBe(401);
  });

  it('asks for a fresh sign-in before deleting the account', async () => {
    const { body } = await signIn();
    const sid = JSON.parse(atob(body.session.slice(4).split('.')[1].replaceAll('-', '+').replaceAll('_', '/'))).sid;
    const storage = t.env.USER_PROFILES.get('dba_bob_dba').state.storage;
    await storage.put(`signin:${sid}`, { ...await storage.get(`signin:${sid}`), auth_time: Math.floor(Date.now() / 1000) - 3600 });
    const deleted = await t.call(bearer(body.session, '/api/auth/account', { method: 'DELETE', body: JSON.stringify({ confirmed: true }) }));
    expect([deleted.status, (await deleted.json()).error]).toEqual([403, 'FRESH_AUTH_REQUIRED']);
  });
});

describe('sign-in methods', () => {
  it('start with every method on', async () => {
    const { body } = await signIn();
    const methods = await (await t.call(bearer(body.session, '/api/account/sign-in-methods'))).json();
    expect(methods).toMatchObject({ methods: DEFAULT_SIGN_IN_METHODS, current: 'dba_signin', available: { dba_signin: true } });
  });

  it('turning DBA sign-in off ends its sessions and refuses new ones', async () => {
    const { body } = await signIn();
    const put = await t.call(bearer(body.session, '/api/account/sign-in-methods', { method: 'PUT', body: JSON.stringify({ methods: { dba_signin: false } }) }));
    expect((await put.json()).methods).toEqual({ clerk: true, dba_signin: false, dba_step_up: true });
    expect((await t.call(bearer(body.session, '/api/auth/session'))).status).toBe(401);
    const again = await signIn();
    expect([again.status, again.body.error]).toEqual([403, 'sign_in_method_disabled']);
  });

  it('keeps at least one way in and refuses unknown methods', async () => {
    const { body } = await signIn();
    const none = await t.call(bearer(body.session, '/api/account/sign-in-methods', { method: 'PUT', body: JSON.stringify({ methods: { clerk: false, dba_signin: false, dba_step_up: false } }) }));
    expect([none.status, (await none.json()).error]).toEqual([400, 'last_sign_in_method']);
    const unknown = await t.call(bearer(body.session, '/api/account/sign-in-methods', { method: 'PUT', body: JSON.stringify({ methods: { password: true } }) }));
    expect(unknown.status).toBe(400);
  });

  it('may be read by a device session but changed only by the account itself', async () => {
    await t.link('alice', 'alice_dba');
    const credential = await t.issue([{ actions: ['hashbin:session'] }]);
    expect((await t.call(await t.dbaRequest(credential, { path: '/api/account/sign-in-methods' }))).status).toBe(200);
    const put = await t.call(await t.dbaRequest(credential, { method: 'PUT', path: '/api/account/sign-in-methods', body: { methods: { clerk: false } } }));
    expect([put.status, (await put.json()).error]).toEqual([403, 'session_required']);
  });
});
