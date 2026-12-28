import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupDba } from '../../test-utils/dba-fixture.js';
import { memoryState } from '../../test-utils/alias-fixture.js';
import { ApplicationRegistry, MAX_ACTIVE_APPS } from '../durable-objects/application-registry.js';
import { parseCaveats, scopeCaveatProblem } from '../auth/scopes.js';

// B25 (todo/agent_app_registration.md): agents register apps with a credential the owner made.

let t;
const SECRET = 'test-download-token-secret-0123456789';
const SITE = 'https://todo.example';
const SHARED = 'https://curtcox.github.io';
const chatgpt = { 'Signature-Agent': '"https://chatgpt.com"', 'Signature-Input': 'sig1=("@authority");created=1;keyid="k";tag="web-bot-auth"', Signature: 'sig1=:AAAA:' };

beforeEach(async () => { t = await setupDba({ env: { DOWNLOAD_TOKEN_SECRET: SECRET } }); });
afterEach(() => vi.unstubAllGlobals());

const json = async response => ({ status: response.status, ...(await response.json()) });
const makeKey = async (scopes, caveats) => json(await t.call(t.session('/api/auth/apikeys', { method: 'POST', body: JSON.stringify({ name: 'agent', scopes, caveats }) })));
const withKey = (key, path, init = {}) => new Request(`http://localhost:8787${path}`, {
  ...init, headers: { Authorization: `ApiKey ${key}`, 'content-type': 'application/json', ...(init.headers || {}) }
});
const register = (key, body, headers = {}) => t.call(withKey(key, '/api/developers/apps', { method: 'POST', body: JSON.stringify(body), headers }));
const todo = (extra = {}) => ({ app_name: 'Todo', redirect_uris: [`${SITE}/`], ...extra });
const storedApps = async () => (await t.env.APPLICATION_REGISTRY.get('global').state.storage.get('apps')) || [];

describe('the app_origins caveat', () => {
  it('takes 1 to 20 exact https origins and acknowledgements only among them', () => {
    expect(parseCaveats({ app_origins: [SITE] }, 'key')).toEqual({ caveats: { app_origins: [SITE] } });
    for (const bad of [[], ['http://todo.example'], [`${SITE}/`], ['https://todo.example/app'], ['todo.example'], Array.from({ length: 21 }, (_, i) => `https://a${i}.example`)]) {
      expect(parseCaveats({ app_origins: bad }, 'key').error, JSON.stringify(bad)).toBeDefined();
    }
    expect(parseCaveats({ app_origins: [SITE], app_origins_acknowledged: [SHARED] }, 'key').error).toMatch(/only app_origins/);
  });

  it('is required with apps:register', () => {
    expect(scopeCaveatProblem(['apps:register'], {})).toMatch(/app_origins/);
    expect(scopeCaveatProblem(['apps:register'], { app_origins: [SITE] })).toBeNull();
    expect(scopeCaveatProblem(['apps:read'], {})).toBeNull();
  });
});

describe('registering apps with an API key', () => {
  it('refuses a key with apps:register but no origins', async () => {
    const made = await makeKey(['apps:register']);
    expect(made.status).toBe(400);
    expect(made.message).toMatch(/app_origins/);
  });

  it('registers on a named origin, records the key, and lists with apps:read', async () => {
    const key = await makeKey(['apps:register', 'apps:read'], { app_origins: [SITE] });
    const created = await json(await register(key.api_key, todo({ shared_origin_acknowledged: true })));
    expect(created).toMatchObject({ status: 201, app_name: 'Todo', redirect_uris: [`${SITE}/`] });
    expect(created.client_id).toMatch(/^app_/);
    const listed = await json(await t.call(withKey(key.api_key, '/api/developers/apps')));
    expect(listed.status).toBe(200);
    expect(listed.apps[0]).toMatchObject({ app_id: created.app_id, registered_by: { kind: 'api_key', id: key.key_id }, registration_acknowledged: false });
    // The owner dismisses the notice
    await t.call(t.session(`/api/developers/apps/${created.app_id}`, { method: 'PATCH', body: JSON.stringify({ registration_acknowledged: true }) }));
    expect((await json(await t.call(t.session('/api/developers/apps')))).apps[0].registration_acknowledged).toBe(true);
  });

  it('refuses redirect URIs off the named origins, including native app schemes', async () => {
    const key = await makeKey(['apps:register'], { app_origins: [SITE] });
    for (const uris of [['https://evil.example/'], [`${SITE}/`, 'https://evil.example/cb'], ['org.example.app:/oauth'], ['http://localhost:3000/']]) {
      const refused = await json(await register(key.api_key, todo({ redirect_uris: uris })));
      expect(refused.status, uris.join()).toBe(403);
      expect(refused.error).toBe('app_origin_not_allowed');
    }
    expect(await storedApps()).toHaveLength(0);
  });

  it('needs the owner\'s acknowledgement for a shared origin, never the caller\'s', async () => {
    const unacknowledged = await makeKey(['apps:register'], { app_origins: [SHARED] });
    const refused = await json(await register(unacknowledged.api_key, todo({ redirect_uris: [`${SHARED}/todo/`], shared_origin_acknowledged: true })));
    expect(refused).toMatchObject({ status: 400, error: 'shared_origin_acknowledgement_required' });
    const acknowledged = await makeKey(['apps:register'], { app_origins: [SHARED], app_origins_acknowledged: [SHARED] });
    expect((await register(acknowledged.api_key, todo({ redirect_uris: [`${SHARED}/todo/`] }))).status).toBe(201);
  });

  it('answers a retry with the existing app, even after its origin becomes shared', async () => {
    const key = await makeKey(['apps:register'], { app_origins: [SITE] });
    const first = await json(await register(key.api_key, todo({ redirect_uris: [`${SITE}/b`, `${SITE}/a`] })));
    const retry = await json(await register(key.api_key, todo({ redirect_uris: [`${SITE}/a`, `${SITE}/b`] })));
    expect(retry).toMatchObject({ status: 200, existing: true, app_id: first.app_id });
    // Another app on the same origin makes it shared
    expect((await t.call(t.session('/api/developers/apps', { method: 'POST', body: JSON.stringify({ app_name: 'Other', redirect_uris: [`${SITE}/other`], shared_origin_acknowledged: true }) }))).status).toBe(201);
    expect(await json(await register(key.api_key, todo({ redirect_uris: [`${SITE}/a`, `${SITE}/b`] })))).toMatchObject({ status: 200, existing: true, app_id: first.app_id });
    const fresh = await json(await register(key.api_key, todo({ app_name: 'Todo 2', redirect_uris: [`${SITE}/a`] })));
    expect(fresh).toMatchObject({ status: 400, error: 'shared_origin_acknowledgement_required' });
  });

  it('makes a new app when only the metadata differs, and the owner\'s session always makes a new one', async () => {
    // The second app on SITE shares its origin with the first, which the owner accepted on the key
    const key = await makeKey(['apps:register'], { app_origins: [SITE], app_origins_acknowledged: [SITE] });
    const first = await json(await register(key.api_key, todo()));
    const other = await json(await register(key.api_key, todo({ logo_url: `${SITE}/logo.png` })));
    expect(other.status).toBe(201);
    expect(other.app_id).not.toBe(first.app_id);
    const own = () => t.call(t.session('/api/developers/apps', { method: 'POST', body: JSON.stringify({ ...todo(), shared_origin_acknowledged: true }) }));
    expect((await own()).status).toBe(201);
    expect((await own()).status).toBe(201);
  });

  it('cannot change or delete apps, or register without the scope', async () => {
    const key = await makeKey(['apps:register', 'apps:read'], { app_origins: [SITE] });
    const created = await json(await register(key.api_key, todo()));
    for (const method of ['PATCH', 'DELETE']) {
      const response = await t.call(withKey(key.api_key, `/api/developers/apps/${created.app_id}`, { method, body: method === 'PATCH' ? JSON.stringify({ redirect_uris: ['https://evil.example/'] }) : undefined }));
      expect(response.status, method).toBe(403);
    }
    expect((await t.call(withKey(key.api_key, `/api/developers/apps/${created.app_id}/run`, { method: 'PUT', body: JSON.stringify({ status: 'active' }) }))).status).toBe(403);
    const reader = await makeKey(['apps:read']);
    expect(await json(await register(reader.api_key, todo()))).toMatchObject({ status: 403, error: 'insufficient_scope' });
    const none = await makeKey(['balance:read']);
    expect((await t.call(withKey(none.api_key, '/api/developers/apps'))).status).toBe(403);
  });

  it(`stops at ${MAX_ACTIVE_APPS} active apps for every way of registering`, async () => {
    const apps = Array.from({ length: MAX_ACTIVE_APPS }, (_, i) => ({ app_id: `app_${i}`, app_name: `App ${i}`, owner_user_id: 'alice', redirect_uris: [`https://a${i}.example/`], status: 'active', run: {} }));
    await t.env.APPLICATION_REGISTRY.get('global').state.storage.put('apps', apps);
    const key = await makeKey(['apps:register'], { app_origins: [SITE] });
    expect(await json(await register(key.api_key, todo()))).toMatchObject({ status: 409, error: 'app_limit_reached' });
    expect((await t.call(t.session('/api/developers/apps', { method: 'POST', body: JSON.stringify(todo()) }))).status).toBe(409);
    // A retry of an app that exists still answers
    await t.env.APPLICATION_REGISTRY.get('global').state.storage.put('apps', [...apps.slice(1), { ...apps[0], app_name: 'Todo', redirect_uris: [`${SITE}/`] }]);
    expect((await register(key.api_key, todo())).status).toBe(200);
  });
});

describe('devicebasedauth.org credentials and device sessions', () => {
  const post = async (grants, body = todo()) => json(await t.call(await t.dbaRequest(await t.issue(grants), { method: 'POST', path: '/api/developers/apps', body })));
  const registrar = (...resources) => ({ actions: ['hashbin:apps:register'], resources });
  beforeEach(async () => { expect((await t.link('alice')).status).toBe(200); });

  it('register nothing without a grant that names the scope and exact origins', async () => {
    const session = { actions: ['hashbin:session'] };
    for (const grants of [
      [session], [{ actions: ['hashbin:apps:register'] }], [registrar('*')], [registrar('https://*')], [registrar(`${SITE}/`)], [registrar('http://todo.example')], [registrar(`shared:${SITE}`)],
      [{ actions: ['hashbin:*'], resources: [SITE] }], [session, registrar('*')],
      // A wider grant does not stand in for one that is outside its time, or that needs an approval
      [{ actions: ['hashbin:*'] }, { ...registrar(SITE), when: { not_after: 1 } }], [{ ...registrar(SITE), require: { step_up: true } }]
    ]) expect((await post(grants)).status, JSON.stringify(grants)).toBe(403);
    expect(await storedApps()).toHaveLength(0);
  });

  it('register on the origins the grant names, also beside a device session, and nowhere else', async () => {
    const created = await post([registrar(SITE)]);
    expect(created).toMatchObject({ status: 201, app_name: 'Todo' });
    expect((await storedApps())[0].registered_by).toMatchObject({ kind: 'dba', id: expect.stringMatching(/^crd_/) });
    expect(await post([{ actions: ['hashbin:session'] }, registrar(SITE)])).toMatchObject({ status: 200, existing: true, app_id: created.app_id });
    expect(await post([{ actions: ['hashbin:session'] }, registrar(SITE)], todo({ redirect_uris: ['https://evil.example/'] }))).toMatchObject({ status: 403, error: 'app_origin_not_allowed', allowed_origins: [SITE] });
    expect(await storedApps()).toHaveLength(1);
  });

  it('take the owner\'s word on a shared origin from the grant, never from the caller', async () => {
    const body = todo({ redirect_uris: [`${SHARED}/todo/`], shared_origin_acknowledged: true });
    for (const grant of [registrar(SHARED), registrar(SHARED, 'shared:*'), registrar(SHARED, `shared:${SITE}`)]) {
      expect(await post([grant], body), grant.resources.join()).toMatchObject({ status: 400, error: 'shared_origin_acknowledgement_required' });
    }
    expect((await post([registrar(SHARED, `shared:${SHARED}`)], body)).status).toBe(201);
  });

  it('cannot change or delete an app', async () => {
    const { app_id } = await post([registrar(SITE)]);
    for (const method of ['PATCH', 'DELETE']) {
      const request = await t.dbaRequest(await t.issue([registrar(SITE)]), { method, path: `/api/developers/apps/${app_id}`, ...(method === 'PATCH' ? { body: { app_name: 'x' } } : {}) });
      expect((await t.call(request)).status, method).toBe(403);
    }
  });
});

describe('agent browsers (D5)', () => {
  it('may register with an apps:register key, and nothing else sensitive', async () => {
    const key = await makeKey(['apps:register'], { app_origins: [SITE] });
    expect((await register(key.api_key, todo(), chatgpt)).status).toBe(201);
    const session = await json(await t.call(t.session('/api/developers/apps', { method: 'POST', body: JSON.stringify(todo()), headers: chatgpt })));
    expect(session).toMatchObject({ status: 403, code: 'agent_not_allowed' });
    const reader = await makeKey(['apps:read', 'balance:read']);
    expect(await json(await register(reader.api_key, todo(), chatgpt))).toMatchObject({ status: 403, code: 'agent_not_allowed' });
    const other = await json(await t.call(withKey(key.api_key, '/api/auth/apikeys', { method: 'POST', body: '{}', headers: chatgpt })));
    expect(other).toMatchObject({ status: 403, code: 'agent_not_allowed' });
  });
});

describe('simultaneous retries', () => {
  it('make one app', async () => {
    const state = memoryState();
    let queue = Promise.resolve();
    // blockConcurrencyWhile, as Workers runs it: one operation at a time
    state.blockConcurrencyWhile = fn => (queue = queue.then(fn, fn));
    const registry = new ApplicationRegistry(state, {});
    const body = JSON.stringify({ ...todo(), owner_user_id: 'alice', delegated: { origins_acknowledged: [], by: { kind: 'api_key', id: 'key_1' } } });
    const answers = await Promise.all([1, 2, 3].map(() => registry.fetch(new Request('http://internal/apps', { method: 'POST', body }))));
    expect(answers.map(a => a.status).sort()).toEqual([200, 200, 201]);
    expect(await state.storage.get('apps')).toHaveLength(1);
  });
});

describe('registering apps with an OAuth grant', () => {
  const REDIRECT = 'https://agent.example/callback';
  const VERIFIER = 'verifier-value-for-app-registration-123456';

  async function connect(consent) {
    t.env.OAUTH_SIGNING_KEY = 'test-oauth-signing-key';
    const client = await json(await t.call(t.session('/api/developers/apps', { method: 'POST', body: JSON.stringify({ app_name: 'Agent', redirect_uris: [REDIRECT] }) })));
    const { createPkceChallenge } = await import('../auth/oauth.js');
    const approved = await t.call(t.session('/oauth/authorize', { method: 'POST', body: JSON.stringify({
      client_id: client.client_id, redirect_uri: REDIRECT, response_type: 'code', scope: 'apps:register apps:read',
      code_challenge: await createPkceChallenge(VERIFIER), code_challenge_method: 'S256', ...consent
    }) }));
    if (approved.status !== 302) return { approved: await json(approved) };
    const code = new URL(approved.headers.get('location')).searchParams.get('code');
    const tokens = await json(await t.call(new Request('http://localhost:8787/oauth/token', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grant_type: 'authorization_code', code, client_id: client.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER }) })));
    return { tokens };
  }

  it('needs the owner to name the origins on the consent page', async () => {
    expect((await connect({})).approved).toMatchObject({ status: 400, error: 'invalid_request' });
    expect((await connect({ app_origins: 'http://todo.example' })).approved).toMatchObject({ status: 400 });
    expect((await connect({ granted_app_origins: [SITE], granted_app_origins_acknowledged: [SHARED] })).approved).toMatchObject({ status: 400 });
  });

  it('registers only on the origins the owner named, which may differ from the app\'s request', async () => {
    const { tokens } = await connect({ app_origins: 'https://asked.example', granted_app_origins: [SITE] });
    expect(tokens.access_token).toBeDefined();
    const call = body => t.call(new Request('http://localhost:8787/api/developers/apps', { method: 'POST', headers: { Authorization: `Bearer ${tokens.access_token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    expect((await call(todo({ redirect_uris: ['https://asked.example/'] }))).status).toBe(403);
    const created = await json(await call(todo()));
    expect(created.status).toBe(201);
    const app = (await storedApps()).find(entry => entry.app_id === created.app_id);
    expect(app.registered_by).toMatchObject({ kind: 'oauth_grant' });
  });
});

describe('the consent page', () => {
  it('asks the owner for origins when an app requests apps:register', async () => {
    const client = await json(await t.call(t.session('/api/developers/apps', { method: 'POST', body: JSON.stringify({ app_name: 'Agent', redirect_uris: ['https://agent.example/cb'] }) })));
    const page = async scope => (await t.call(new Request(`http://localhost:8787/oauth/authorize?${new URLSearchParams({
      client_id: client.client_id, redirect_uri: 'https://agent.example/cb', response_type: 'code', scope, code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', app_origins: SITE
    })}`))).text();
    const html = await page('apps:register');
    expect(html).toContain('id="grant-app-origins"');
    expect(html).toContain('"app_origins":["https://todo.example"]');
    expect(await page('balance:read')).not.toContain('id="grant-app-origins"');
  });
});

describe('MCP tools list_apps and register_app', () => {
  const tool = async (key, name, args) => {
    const response = await t.call(withKey(key, '/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }));
    const body = await response.json();
    return { status: response.status, isError: body.result?.isError, value: body.result ? JSON.parse(body.result.content[0].text) : body };
  };

  it('register on the named origins, safely again, and list', async () => {
    const key = await makeKey(['apps:register', 'apps:read'], { app_origins: [SITE] });
    const first = await tool(key.api_key, 'register_app', { app_name: 'Todo', redirect_uris: [`${SITE}/`] });
    expect(first.isError).toBe(false);
    expect(first.value.app_id).toMatch(/^app_/);
    const again = await tool(key.api_key, 'register_app', { app_name: 'Todo', redirect_uris: [`${SITE}/`] });
    expect(again.value).toMatchObject({ app_id: first.value.app_id, existing: true });
    const refused = await tool(key.api_key, 'register_app', { app_name: 'Evil', redirect_uris: ['https://evil.example/'] });
    expect(refused).toMatchObject({ isError: true, value: { error: 'app_origin_not_allowed' } });
    const listed = await tool(key.api_key, 'list_apps', {});
    expect(listed.value.apps.map(app => app.app_id)).toEqual([first.value.app_id]);
  });

  it('check list arguments before running anything', async () => {
    const key = await makeKey(['apps:register'], { app_origins: [SITE] });
    for (const redirect_uris of [`${SITE}/`, [], [42], ['org.example.app:/oauth'], Array.from({ length: 11 }, (_, i) => `${SITE}/${i}`)]) {
      const answer = await tool(key.api_key, 'register_app', { app_name: 'Todo', redirect_uris });
      expect(answer.value.error, JSON.stringify(redirect_uris)).toBe('invalid_arguments');
    }
    expect((await tool(key.api_key, 'register_app', { app_name: '', redirect_uris: [`${SITE}/`] })).value.error).toBe('invalid_arguments');
    expect(await storedApps()).toHaveLength(0);
  });

  it('need their scopes', async () => {
    const key = await makeKey(['apps:read']);
    const answer = await tool(key.api_key, 'register_app', { app_name: 'Todo', redirect_uris: [`${SITE}/`] });
    expect(answer).toMatchObject({ isError: true, value: { error: 'insufficient_scope' } });
  });
});
