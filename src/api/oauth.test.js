import { beforeEach, describe, expect, it } from 'vitest';
import {
  handleCreateDeveloperApp,
  handleListDeveloperApps,
  handleOAuthAuthorize,
  handleOAuthToken
} from './oauth.js';
import { ApplicationRegistry } from '../durable-objects/application-registry.js';
import { UserProfile } from '../durable-objects/user-profile.js';
import { createPkceChallenge } from '../auth/oauth.js';

function createMockState(initialData = {}) {
  const storage = new Map();
  if (initialData.profile) {
    storage.set('profile', initialData.profile);
  }
  if (initialData.apps) {
    storage.set('apps', initialData.apps);
  }

  return {
    storage: {
      get: async (key) => storage.get(key),
      put: async (key, value) => storage.set(key, value),
      delete: async (key) => storage.delete(key),
      list: async ({ prefix = '' } = {}) => new Map([...storage].filter(([key]) => key.startsWith(prefix))),
      async transaction(fn) { return fn(this); }
    }
  };
}

function createDurableObjectBinding(instanceFactory) {
  const instances = new Map();

  return {
    idFromName: (name) => ({ toString: () => name }),
    get: (id) => {
      const key = id.toString();
      if (!instances.has(key)) {
        instances.set(key, instanceFactory(key));
      }
      return instances.get(key);
    }
  };
}

function createEnv() {
  const userProfiles = createDurableObjectBinding((userId) => new UserProfile(
    createMockState({
      profile: {
        user_id: userId,
        providers: ['local'],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        deleted_at: null,
        api_keys: [],
        uploads: [],
        balance_cents: 5000,
        total_deposited_cents: 5000,
        total_spent_cents: 0,
        supplier_ids: [],
        supplier_count: 0,
        default_retention_months: 6,
        oauth_grants: [],
        oauth_refresh_tokens: []
      }
    }),
    {}
  ));

  const applicationRegistry = createDurableObjectBinding(() => new ApplicationRegistry(createMockState(), {}));

  return {
    ENVIRONMENT: 'local',
    USER_PROFILES: userProfiles,
    APPLICATION_REGISTRY: applicationRegistry,
    OAUTH_SIGNING_KEY: 'test-oauth-signing-key'
  };
}

describe('OAuth API', () => {
  let env;

  beforeEach(() => {
    env = createEnv();
  });

  it('registers and lists developer applications for the authenticated user', async () => {
    const createRequest = new Request('https://hashbin.test/api/developers/apps', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'LocalDev dev_user'
      },
      body: JSON.stringify({
        app_name: 'Publish Widget',
        redirect_uris: ['https://widget.example/callback']
      })
    });

    const createResponse = await handleCreateDeveloperApp(createRequest, env);
    expect(createResponse.status).toBe(201);

    const listRequest = new Request('https://hashbin.test/api/developers/apps', {
      headers: {
        authorization: 'LocalDev dev_user'
      }
    });
    const listResponse = await handleListDeveloperApps(listRequest, env);

    expect(listResponse.status).toBe(200);
    const listed = await listResponse.json();
    expect(listed.apps).toHaveLength(1);
    expect(listed.apps[0].app_name).toBe('Publish Widget');
  });

  it('authorizes an app with PKCE and exchanges the code for access and refresh tokens', async () => {
    const registerResponse = await handleCreateDeveloperApp(new Request('https://hashbin.test/api/developers/apps', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'LocalDev developer_user'
      },
      body: JSON.stringify({
        app_name: 'PKCE App',
        redirect_uris: ['https://pkce.example/callback']
      })
    }), env);
    const app = await registerResponse.json();

    const codeVerifier = 'verifier-value-for-tests-1234567890';
    const codeChallenge = await createPkceChallenge(codeVerifier);

    const authorizeResponse = await handleOAuthAuthorize(new Request('https://hashbin.test/oauth/authorize', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'LocalDev user_authorizing'
      },
      body: JSON.stringify({
        client_id: app.client_id,
        redirect_uri: 'https://pkce.example/callback',
        response_type: 'code',
        scope: 'content:write balance:read',
        state: 'opaque-state',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        spending_limit: 12.5
      })
    }), env);

    expect(authorizeResponse.status).toBe(302);
    const redirectUrl = new URL(authorizeResponse.headers.get('location'));
    expect(redirectUrl.origin + redirectUrl.pathname).toBe('https://pkce.example/callback');
    expect(redirectUrl.searchParams.get('state')).toBe('opaque-state');
    expect(redirectUrl.searchParams.get('code')).toBeTruthy();

    const tokenResponse = await handleOAuthToken(new Request('https://hashbin.test/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: app.client_id,
        code: redirectUrl.searchParams.get('code'),
        redirect_uri: 'https://pkce.example/callback',
        code_verifier: codeVerifier
      })
    }), env);

    expect(tokenResponse.status).toBe(200);
    const tokenData = await tokenResponse.json();
    expect(tokenData.token_type).toBe('Bearer');
    expect(tokenData.scope).toBe('content:write balance:read');
    expect(tokenData.access_token).toBeTruthy();
    expect(tokenData.refresh_token).toBeTruthy();
    expect(tokenData.expires_in).toBe(900);
  });

  it('returns the redirect as JSON when the caller asks for JSON', async () => {
    const app = await (await handleCreateDeveloperApp(new Request('https://hashbin.test/api/developers/apps', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'LocalDev developer_user' },
      body: JSON.stringify({ app_name: 'Json App', redirect_uris: ['https://json.example/callback'] })
    }), env)).json();

    const authorizeResponse = await handleOAuthAuthorize(new Request('https://hashbin.test/oauth/authorize', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: 'LocalDev user_authorizing'
      },
      body: JSON.stringify({
        client_id: app.client_id,
        redirect_uri: 'https://json.example/callback',
        response_type: 'code',
        scope: 'content:write',
        state: 'json-state',
        code_challenge: await createPkceChallenge('verifier-value-for-tests-1234567890'),
        code_challenge_method: 'S256',
        spending_limit: '5'
      })
    }), env);

    expect(authorizeResponse.status).toBe(200);
    const body = await authorizeResponse.json();
    const redirectUrl = new URL(body.redirect_to);
    expect(redirectUrl.origin + redirectUrl.pathname).toBe('https://json.example/callback');
    expect(redirectUrl.searchParams.get('state')).toBe('json-state');
    expect(redirectUrl.searchParams.get('code')).toBeTruthy();
  });

  it('signs a native app in through its private-use URI scheme', async () => {
    const redirectUri = 'org.example.textpad://oauth';
    const app = await (await handleCreateDeveloperApp(new Request('https://hashbin.test/api/developers/apps', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'LocalDev developer_user' },
      body: JSON.stringify({ app_name: 'Native App', redirect_uris: [redirectUri] })
    }), env)).json();
    expect(app.redirect_uris).toEqual([redirectUri]);

    const codeVerifier = 'verifier-value-for-tests-1234567890';
    const authorizeResponse = await handleOAuthAuthorize(new Request('https://hashbin.test/oauth/authorize', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', authorization: 'LocalDev user_authorizing' },
      body: JSON.stringify({
        client_id: app.client_id,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'content:write',
        state: 'native-state',
        code_challenge: await createPkceChallenge(codeVerifier),
        code_challenge_method: 'S256',
        spending_limit: '5'
      })
    }), env);

    const { redirect_to } = await authorizeResponse.json();
    expect(redirect_to.startsWith(`${redirectUri}?`)).toBe(true);
    const params = new URL(redirect_to).searchParams;
    expect(params.get('state')).toBe('native-state');

    const tokenResponse = await handleOAuthToken(new Request('https://hashbin.test/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: app.client_id,
        code: params.get('code'),
        redirect_uri: redirectUri,
        code_verifier: codeVerifier
      })
    }), env);
    expect(tokenResponse.status).toBe(200);
    expect((await tokenResponse.json()).refresh_token).toBeTruthy();
  });

  it('stores a requested spending limit on the grant and rejects invalid ones', async () => {
    const app = await (await handleCreateDeveloperApp(new Request('https://hashbin.test/api/developers/apps', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'LocalDev developer_user' },
      body: JSON.stringify({ app_name: 'Limit App', redirect_uris: ['https://limit.example/callback'] })
    }), env)).json();
    const challenge = await createPkceChallenge('verifier-value-for-tests-1234567890');
    const authorize = (spendingLimit) => handleOAuthAuthorize(new Request('https://hashbin.test/oauth/authorize', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'LocalDev limit_user' },
      body: JSON.stringify({
        client_id: app.client_id,
        redirect_uri: 'https://limit.example/callback',
        response_type: 'code',
        scope: 'content:write',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        spending_limit: spendingLimit
      })
    }), env);

    const invalid = await authorize('lots');
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error).toBe('invalid_request');

    const approved = await authorize('7.25');
    expect(approved.status).toBe(302);
    const grants = await (await env.USER_PROFILES.get(env.USER_PROFILES.idFromName('limit_user'))
      .fetch(new Request('http://internal/oauth/grants'))).json();
    expect(grants.authorizations[0].caveats.monthly_spend_limit_cents).toBe(725);
  });

  it('rejects token exchange when the PKCE verifier does not match', async () => {
    const registerResponse = await handleCreateDeveloperApp(new Request('https://hashbin.test/api/developers/apps', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'LocalDev developer_user'
      },
      body: JSON.stringify({
        app_name: 'Mismatch App',
        redirect_uris: ['https://mismatch.example/callback']
      })
    }), env);
    const app = await registerResponse.json();

    const authorizeResponse = await handleOAuthAuthorize(new Request('https://hashbin.test/oauth/authorize', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'LocalDev mismatch_user'
      },
      body: JSON.stringify({
        client_id: app.client_id,
        redirect_uri: 'https://mismatch.example/callback',
        response_type: 'code',
        scope: 'content:write',
        state: 'mismatch-state',
        code_challenge: await createPkceChallenge('correct-verifier'),
        code_challenge_method: 'S256',
        spending_limit: '5'
      })
    }), env);

    const redirectUrl = new URL(authorizeResponse.headers.get('location'));
    const tokenResponse = await handleOAuthToken(new Request('https://hashbin.test/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: app.client_id,
        code: redirectUrl.searchParams.get('code'),
        redirect_uri: 'https://mismatch.example/callback',
        code_verifier: 'wrong-verifier'
      })
    }), env);

    expect(tokenResponse.status).toBe(400);
    const error = await tokenResponse.json();
    expect(error.error).toBe('invalid_grant');
  });

  it('rotates refresh tokens and rejects reuse of the old token', async () => {
    const registerResponse = await handleCreateDeveloperApp(new Request('https://hashbin.test/api/developers/apps', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'LocalDev developer_user'
      },
      body: JSON.stringify({
        app_name: 'Refresh App',
        redirect_uris: ['https://refresh.example/callback']
      })
    }), env);
    const app = await registerResponse.json();

    const codeVerifier = 'refresh-verifier-1234567890';
    const authorizeResponse = await handleOAuthAuthorize(new Request('https://hashbin.test/oauth/authorize', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'LocalDev refresh_user'
      },
      body: JSON.stringify({
        client_id: app.client_id,
        redirect_uri: 'https://refresh.example/callback',
        response_type: 'code',
        scope: 'content:write balance:read',
        state: 'refresh-state',
        code_challenge: await createPkceChallenge(codeVerifier),
        code_challenge_method: 'S256',
        spending_limit: '5'
      })
    }), env);

    const redirectUrl = new URL(authorizeResponse.headers.get('location'));
    const initialTokenResponse = await handleOAuthToken(new Request('https://hashbin.test/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: app.client_id,
        code: redirectUrl.searchParams.get('code'),
        redirect_uri: 'https://refresh.example/callback',
        code_verifier: codeVerifier
      })
    }), env);
    const initialTokens = await initialTokenResponse.json();

    const refreshResponse = await handleOAuthToken(new Request('https://hashbin.test/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        client_id: app.client_id,
        refresh_token: initialTokens.refresh_token
      })
    }), env);

    expect(refreshResponse.status).toBe(200);
    const rotatedTokens = await refreshResponse.json();
    expect(rotatedTokens.refresh_token).toBeTruthy();
    expect(rotatedTokens.refresh_token).not.toBe(initialTokens.refresh_token);
    expect(rotatedTokens.access_token).toBeTruthy();

    const reuseResponse = await handleOAuthToken(new Request('https://hashbin.test/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        client_id: app.client_id,
        refresh_token: initialTokens.refresh_token
      })
    }), env);

    expect(reuseResponse.status).toBe(400);
    const reuseError = await reuseResponse.json();
    expect(reuseError.error).toBe('invalid_grant');
  });

  it('returns a structured 500 when oauth signing key is missing', async () => {
    const registerResponse = await handleCreateDeveloperApp(new Request('https://hashbin.test/api/developers/apps', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'LocalDev developer_user'
      },
      body: JSON.stringify({
        app_name: 'Missing Key App',
        redirect_uris: ['https://missing-key.example/callback']
      })
    }), env);
    const app = await registerResponse.json();

    const envWithoutSigningKey = {
      ...env,
      OAUTH_SIGNING_KEY: ''
    };

    const authorizeResponse = await handleOAuthAuthorize(new Request('https://hashbin.test/oauth/authorize', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'LocalDev keyless_user'
      },
      body: JSON.stringify({
        client_id: app.client_id,
        redirect_uri: 'https://missing-key.example/callback',
        response_type: 'code',
        scope: 'content:write',
        code_challenge: await createPkceChallenge('missing-key-verifier'),
        code_challenge_method: 'S256',
        spending_limit: '5'
      })
    }), envWithoutSigningKey);

    expect(authorizeResponse.status).toBe(500);
    const error = await authorizeResponse.json();
    expect(error.error).toBe('server_misconfigured');
    expect(error.message).toContain('OAuth signing key');
    expect(typeof error.request_id).toBe('string');
  });
});
