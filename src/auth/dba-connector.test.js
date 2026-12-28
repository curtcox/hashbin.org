/**
 * devicebasedauth.org connector tokens on /mcp (task B23; devicebasedauth.org B17 VX6/AN2):
 * an MCP client's one-hour bearer token from DBA, accepted on /mcp only, for a linked account,
 * never as a session. Also /mcp's RFC 9728 metadata and its 401 challenge.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticate } from './middleware.js';
import { spenderOf } from './scopes.js';
import { signConnectorToken } from '../vendor/devicebasedauth/issuer.js';
import { signJws } from '../vendor/devicebasedauth/jose.js';
import { DBA_ACCOUNT, ISSUER, ORIGIN, now, setupDba } from '../../test-utils/dba-fixture.js';

let t;
beforeEach(async () => { t = await setupDba(); });
afterEach(() => vi.unstubAllGlobals());

const CLIENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata';

/** A connector token as DBA signs it (DBA src/services/connectors.js). */
function connectorToken(grants = [{ actions: ['hashbin:balance:read'] }], overrides = {}, { raw = false } = {}) {
  const at = now();
  const payload = t.credentialPayload(grants, {
    sub: 'dev_CONNECTOR01', cid: 'crd_CONNECT001', jti: `crd_CONNECT001.${at}`, iat: at, nbf: at, exp: at + 3600,
    svc: 'connector', client_id: CLIENT, device: { name: 'Claude (connector)', kind: 'connector' }, ...overrides
  });
  delete payload.cnf;
  // raw: sign what DBA never would (the issuer helper refuses it), to see the site refuse it too.
  return raw ? signJws({ typ: 'at+jwt', kid: t.signer.kid }, payload, t.signer.key) : signConnectorToken(payload, t.signer);
}

const mcpCall = (token, path = '/mcp') => new Request(`${ORIGIN}${path}`, {
  method: 'POST',
  headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'balance' } })
});

describe('connector tokens on /mcp', () => {
  it('acts as the linked user with the grant\'s scopes, never as a session', async () => {
    expect((await t.link('alice')).status).toBe(200);
    const token = await connectorToken([{ actions: ['hashbin:balance:read', 'hashbin:content:write', 'hashbin:session'], limits: { spend_usd_per_month: 2.5 } }]);
    const auth = await authenticate(mcpCall(token), t.env);
    expect(auth).toMatchObject({ authenticated: true, user: {
      userId: 'alice', authMethod: 'dba', session: false, deviceSession: false, scopes: ['content:write', 'balance:read'],
      caveats: { monthly_spend_limit_cents: 250 },
      dba: { account: DBA_ACCOUNT, kind: 'connector', clientId: CLIENT, credentialId: 'crd_CONNECT001', onlineScopes: [] }
    } });
    // Spending goes through the connector record's id under its cap, like any DBA credential.
    expect(spenderOf(auth)).toMatchObject({ kind: 'dba', id: 'crd_CONNECT001', caveats: { monthly_spend_limit_cents: 250 } });

    const response = await t.call(mcpCall(token));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result.isError).toBe(false);
    expect(JSON.parse(body.result.content[0].text)).toMatchObject({ balance_cents: 1000, balance_microdollars: 10000000 });
    // No credential record is created just by reading.
    const profile = await t.env.USER_PROFILES.get('alice').state.storage.get('profile');
    expect(profile.dba_credentials || []).toEqual([]);
  });

  it('needs a tool scope for /mcp, and balance:read for the balance tool', async () => {
    await t.link('alice');
    const refused = await t.call(mcpCall(await connectorToken([{ actions: ['hashbin:aliases:sell'] }])));
    expect(refused.status).toBe(403);
    expect((await refused.json()).error).toBe('insufficient_scope');
    const writer = await t.call(mcpCall(await connectorToken([{ actions: ['hashbin:content:write'] }])));
    expect(writer.status).toBe(200);
    const { result } = await writer.json();
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text).error).toBe('insufficient_scope');
  });

  it('registers an app on an origin its grant names, through the register_app tool', async () => {
    await t.link('alice');
    const origin = 'https://todo.example';
    const token = await connectorToken([{ actions: ['hashbin:apps:read'] }, { actions: ['hashbin:apps:register'], resources: [origin] }]);
    const register = async uri => {
      const response = await t.call(new Request(`${ORIGIN}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'register_app', arguments: { app_name: 'Todo', redirect_uris: [uri] } } }) }));
      const { result } = await response.json();
      return { isError: result.isError, value: JSON.parse(result.content[0].text) };
    };
    expect(await register(`${origin}/`)).toMatchObject({ isError: false, value: { app_name: 'Todo', client_id: expect.stringMatching(/^app_/) } });
    expect(await register('https://evil.example/')).toMatchObject({ isError: true, value: { error: 'app_origin_not_allowed' } });
  });

  it('refuses a DBA account that is not linked here', async () => {
    const response = await t.call(mcpCall(await connectorToken()));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'AUTH_DBA_NOT_LINKED', code: 'account_not_linked', dba_account: DBA_ACCOUNT });
  });

  it('refuses a revoked connection', async () => {
    await t.link('alice');
    t.statusBytes[0] = 1 << 5; // idx 5
    const response = await t.call(mcpCall(await connectorToken()));
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: 'AUTH_KEY_REVOKED', dba_code: 'revoked' });
  });

  it('is refused anywhere but /mcp, before any verification', async () => {
    await t.link('alice');
    const token = await connectorToken([{ actions: ['hashbin:balance:read', 'hashbin:session'] }]);
    t.fetchCalls.length = 0;
    for (const path of ['/api/balance', '/api/auth/session', '/api/dba/summary']) {
      const response = await t.call(new Request(`${ORIGIN}${path}`, { headers: { Authorization: `Bearer ${token}` } }));
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ error: 'AUTH_INVALID_FORMAT', dba_code: 'connector_tokens_not_accepted' });
    }
    expect(t.fetchCalls).toEqual([]);
  });

  it('refuses a token for another audience, or one shaped unlike a connector token', async () => {
    await t.link('alice');
    const other = await t.call(mcpCall(await connectorToken(undefined, { aud: ['cronly.org'] })));
    expect(other.status).toBe(401);
    expect(await other.json()).toMatchObject({ dba_code: 'wrong_audience' });
    const twoSites = await t.call(mcpCall(await connectorToken(undefined, { aud: ['hashbin.org', 'cronly.org'] }, { raw: true })));
    expect(twoSites.status).toBe(401);
    const tooLong = await t.call(mcpCall(await connectorToken(undefined, { exp: now() + 7200 })));
    expect(tooLong.status).toBe(401);
    expect(await tooLong.json()).toMatchObject({ error: 'AUTH_INVALID_FORMAT' });
  });
});

describe('/mcp authorization discovery', () => {
  it('answers 401 with an RFC 9728 challenge', async () => {
    const response = await t.call(mcpCall(null));
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toBe(`Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp", scope="balance:read"`);
  });

  it('lists devicebasedauth.org first, then HashBin, with the hashbin actions DBA grants', async () => {
    for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']) {
      const response = await t.call(new Request(`${ORIGIN}${path}`));
      expect(response.status).toBe(200);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
      const metadata = await response.json();
      expect(metadata).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ISSUER, ORIGIN], bearer_methods_supported: ['header'] });
      expect(metadata.scopes_supported).toEqual(expect.arrayContaining(['hashbin:balance:read', 'hashbin:content:write', 'hashbin:apps:register', 'balance:read']));
      expect(metadata.scopes_supported).not.toContain('hashbin:session');
    }
  });

  it('names hashbin.org and devicebasedauth.org in production', async () => {
    const production = await setupDba({ env: { ENVIRONMENT: 'production', DBA_ISSUER: undefined } });
    const response = await production.call(new Request('https://hashbin.org/.well-known/oauth-protected-resource/mcp'));
    expect(await response.json()).toMatchObject({ resource: 'https://hashbin.org/mcp', authorization_servers: ['https://devicebasedauth.org', 'https://hashbin.org'] });
    const challenge = await production.call(new Request('https://hashbin.org/mcp', { method: 'POST', body: '{}' }));
    expect(challenge.headers.get('WWW-Authenticate')).toContain('resource_metadata="https://hashbin.org/.well-known/oauth-protected-resource/mcp"');
  });
});
