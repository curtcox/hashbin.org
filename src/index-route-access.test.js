import { describe, expect, it, vi } from 'vitest';

const { authenticateMock } = vi.hoisted(() => ({ authenticateMock: vi.fn() }));

vi.mock('./auth/middleware.js', async () => {
  const actual = await vi.importActual('./auth/middleware.js');
  return { ...actual, authenticate: authenticateMock, applyRateLimit: () => null };
});

import worker from './index.js';
import { apiRoutes } from './api-routes.js';
import { ACCESS_LEVELS, ACCOUNT_SESSION, ADMIN_SESSION, ALL_ADMIN_SCOPES, ALL_USER_SCOPES, EXPLICIT_GRANT_SCOPES, PUBLIC, SESSION, USER_SCOPES, ADMIN_SCOPES, checkAccess } from './auth/scopes.js';

const unauthenticated = () => new Response(null, { status: 401 });

function principal(scopes, session = false) {
  return { authenticated: true, user: { userId: 'user_1', session, scopes, caveats: {} } };
}

const anonymous = { authenticated: false, user: null };
const userSession = principal([...ALL_USER_SCOPES], true);
const adminSession = principal([...ALL_USER_SCOPES, ...ALL_ADMIN_SCOPES], true);
const keyWithEveryUserScope = principal([...ALL_USER_SCOPES]);
const keyWithNoScopes = principal([]);
const adminKey = principal([...ALL_ADMIN_SCOPES]);
// A devicebasedauth.org credential granted hashbin:session (src/auth/dba-auth.js): every user
// scope but those only an explicit grant gives
const deviceSession = { authenticated: true, user: { ...userSession.user, deviceSession: true, scopes: ALL_USER_SCOPES.filter(scope => !EXPLICIT_GRANT_SCOPES.has(scope)) } };

function status(authResult, access) {
  return checkAccess(authResult, access, unauthenticated)?.status ?? 200;
}

function scopesOf(access) {
  return Array.isArray(access) ? access : [access];
}

// A list mixing session levels with scopes: [SESSION or ACCOUNT_SESSION, ...scopes] (B25)
function mixedParts(access) {
  if (!Array.isArray(access) || !access.some(entry => ACCESS_LEVELS.has(entry))) return null;
  return { levels: access.filter(entry => ACCESS_LEVELS.has(entry)), scopes: access.filter(entry => !ACCESS_LEVELS.has(entry)) };
}

// The route's path as text: a literal path, or its pattern without escapes or anchors
function samplePath(route) {
  return typeof route.path === 'string' ? route.path : route.path.source.replace(/\\\//g, '/').replace(/^\^|\$$/g, '');
}

describe('route access declarations', () => {
  const routes = apiRoutes();

  it('declares a valid access level on every route', () => {
    for (const route of routes) {
      const { access } = route;
      const mixed = mixedParts(access);
      const valid = access === PUBLIC || access === SESSION || access === ACCOUNT_SESSION || access === ADMIN_SESSION ||
        (mixed ? mixed.levels.length === 1 && [SESSION, ACCOUNT_SESSION].includes(mixed.levels[0]) && mixed.scopes.length > 0 &&
          mixed.scopes.every(scope => Object.hasOwn(USER_SCOPES, scope)) :
          scopesOf(access).length > 0 && scopesOf(access).every(scope => Object.hasOwn(USER_SCOPES, scope) || Object.hasOwn(ADMIN_SCOPES, scope)));
      expect(valid, `${route.method} ${route.path}`).toBe(true);
      expect(typeof route.handler).toBe('function');
    }
  });

  it('requires an admin scope, or the admin\'s own session, on every admin route', () => {
    for (const route of routes.filter(r => samplePath(r).startsWith('/api/admin/'))) {
      const adminOnly = route.access === ADMIN_SESSION || scopesOf(route.access).every(scope => scope.startsWith('admin:'));
      expect(adminOnly, String(route.path)).toBe(true);
    }
  });

  it('keeps account management to the account session', () => {
    const sessionOnly = ['/api/auth/apikeys', '/api/developers/apps', '/api/account/settings', '/api/account/authorizations',
      '/api/balance/deposit', '/api/downloads/budget', '/api/downloads/sessions', '/api/auth/account', '/oauth/authorize'];
    for (const path of sessionOnly) {
      const matching = routes.filter(r => samplePath(r).startsWith(path) && !(path === '/oauth/authorize' && r.method === 'GET'));
      expect(matching.length, path).toBeGreaterThan(0);
      for (const route of matching) {
        // Only app registration and listing are delegable (B25 D1), never changing or deleting
        const mixed = mixedParts(route.access);
        if (mixed && path === '/api/developers/apps') {
          expect([SESSION, ACCOUNT_SESSION]).toContain(mixed.levels[0]);
          expect(mixed.scopes.every(scope => ['apps:read', 'apps:register'].includes(scope)), `${route.method} ${path}`).toBe(true);
          continue;
        }
        expect([SESSION, ACCOUNT_SESSION], `${route.method} ${path}`).toContain(route.access);
      }
    }
  });

  it('delegates registering and listing apps only, and registering only to explicit grants', () => {
    const find = (method, path) => routes.find(r => samplePath(r) === path && [r.method].flat().includes(method));
    expect(find('POST', '/api/developers/apps').access).toEqual([ACCOUNT_SESSION, 'apps:register']);
    expect(find('GET', '/api/developers/apps').access).toEqual([SESSION, 'apps:read']);
    expect(EXPLICIT_GRANT_SCOPES.has('apps:register')).toBe(true);
    for (const method of ['PATCH', 'DELETE']) expect(typeof find(method, '/api/developers/apps/([^/]+)').access).toBe('string');
  });

  it('keeps minting credentials and ending the account from device sessions', () => {
    const accountOnly = [['POST', '/api/auth/apikeys'], ['PATCH', '/api/auth/apikeys/([^/]+)'], ['POST', '/api/developers/apps'],
      ['PATCH', '/api/developers/apps/([^/]+)'], ['POST', '/oauth/authorize'], ['DELETE', '/api/auth/account'],
      ['POST', '/api/auth/link'], ['POST', '/api/auth/dba/link/start'], ['DELETE', '/api/auth/dba/link'],
      ['POST', '/api/downloads/session'], ['PATCH', '/api/account/authorizations/([^/]+)']];
    for (const [method, path] of accountOnly) {
      const route = routes.find(r => samplePath(r) === path && [r.method].flat().includes(method));
      const mixed = mixedParts(route?.access);
      // Registering an app is also open to an explicit apps:register grant, which a device session never holds
      if (mixed) {
        expect(mixed.levels, `${method} ${path}`).toEqual([ACCOUNT_SESSION]);
        expect(mixed.scopes.every(scope => EXPLICIT_GRANT_SCOPES.has(scope)), `${method} ${path}`).toBe(true);
        expect(status(deviceSession, route.access), `${method} ${path}`).toBe(403);
        continue;
      }
      expect(route?.access, `${method} ${path}`).toBe(ACCOUNT_SESSION);
    }
  });

  it.each(apiRoutes().map(route => [`${route.method} ${samplePath(route)}`, route]))('enforces %s for every credential kind', (_name, route) => {
    const { access } = route;
    if (access === PUBLIC) {
      for (const who of [anonymous, keyWithNoScopes, userSession]) expect(status(who, access)).toBe(200);
      return;
    }
    expect(status(anonymous, access)).toBe(401);
    expect(status(keyWithNoScopes, access)).toBe(403);
    if (access === ADMIN_SESSION) {
      expect(status(adminSession, access)).toBe(200);
      expect(status({ authenticated: true, user: { ...adminSession.user, deviceSession: true } }, access)).toBe(403);
      expect(status(userSession, access)).toBe(403);
      expect(status(adminKey, access)).toBe(403);
      expect(status(keyWithEveryUserScope, access)).toBe(403);
      return;
    }
    if (access === ACCOUNT_SESSION) {
      expect(status(userSession, access)).toBe(200);
      expect(status(adminSession, access)).toBe(200);
      expect(status(deviceSession, access)).toBe(403);
      expect(status(keyWithEveryUserScope, access)).toBe(403);
      expect(status(adminKey, access)).toBe(403);
      return;
    }
    if (access === SESSION) {
      expect(status(deviceSession, access)).toBe(200);
      expect(status(userSession, access)).toBe(200);
      expect(status(adminSession, access)).toBe(200);
      expect(status(keyWithEveryUserScope, access)).toBe(403);
      expect(status(adminKey, access)).toBe(403);
      return;
    }
    const mixed = mixedParts(access);
    if (mixed) {
      expect(status(userSession, access)).toBe(200);
      expect(status(adminSession, access)).toBe(200);
      expect(status(deviceSession, access)).toBe(mixed.levels[0] === SESSION || mixed.scopes.some(scope => deviceSession.user.scopes.includes(scope)) ? 200 : 403);
      expect(status(adminKey, access)).toBe(403);
      for (const scope of mixed.scopes) expect(status(principal([scope]), access)).toBe(200);
      expect(status(principal(ALL_USER_SCOPES.filter(scope => !mixed.scopes.includes(scope))), access)).toBe(403);
      return;
    }
    const scopes = scopesOf(access);
    const userRoute = scopes.some(scope => !scope.startsWith('admin:'));
    const adminRoute = scopes.some(scope => scope.startsWith('admin:'));
    expect(status(adminSession, access)).toBe(200);
    expect(status(userSession, access)).toBe(userRoute ? 200 : 403);
    expect(status(keyWithEveryUserScope, access)).toBe(userRoute ? 200 : 403);
    expect(status(adminKey, access)).toBe(adminRoute ? 200 : 403);
    for (const scope of scopes) expect(status(principal([scope]), access)).toBe(200);
    const others = [...ALL_USER_SCOPES, ...ALL_ADMIN_SCOPES].filter(scope => !scopes.includes(scope));
    expect(status(principal(others), access)).toBe(403);
  });
});

describe('route dispatch', () => {
  const env = {};

  it('answers 404 for undeclared API paths', async () => {
    authenticateMock.mockResolvedValue(userSession);
    const response = await worker.fetch(new Request('https://hashbin.test/api/not-a-route'), env, {});
    expect(response.status).toBe(404);
  });

  it('refuses account settings to a key, whatever its scopes', async () => {
    authenticateMock.mockResolvedValue(keyWithEveryUserScope);
    const response = await worker.fetch(new Request('https://hashbin.test/api/account/settings', { method: 'PATCH', body: '{}' }), env, {});
    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe('session_required');
  });

  it('refuses a scope the credential lacks before running the handler', async () => {
    authenticateMock.mockResolvedValue(principal(['balance:read']));
    const response = await worker.fetch(new Request('https://hashbin.test/api/content/rate-limit/purchase', { method: 'POST', body: '{}' }), env, {});
    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe('insufficient_scope');
  });

  it('gives admin routes to admin scopes only', async () => {
    authenticateMock.mockResolvedValue(userSession);
    expect((await worker.fetch(new Request('https://hashbin.test/api/admin/stats'), env, {})).status).toBe(403);
    authenticateMock.mockResolvedValue(anonymous);
    expect((await worker.fetch(new Request('https://hashbin.test/api/admin/stats'), env, {})).status).toBe(401);
  });

  it('does not treat a key as the user on public routes', async () => {
    const metadata = { fetch: async () => new Response('{}', { status: 404 }) };
    authenticateMock.mockResolvedValue(keyWithEveryUserScope);
    const request = new Request('https://hashbin.test/api/content/AAAAAAAAabc');
    await worker.fetch(request, { CONTENT_METADATA: { idFromName: name => name, get: () => metadata } }, {});
    expect(request.user).toBeUndefined();
  });
});
