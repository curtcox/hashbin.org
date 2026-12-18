/**
 * Developer apps (OAuth clients): register, list, change and delete. The registry is the
 * ApplicationRegistry Durable Object (src/durable-objects/application-registry.js).
 *
 * The account's own sign-in may do all four. A delegated credential (API key or OAuth grant)
 * may list with apps:read and register with apps:register, and only apps whose redirect URIs
 * are on the origins the owner named in its app_origins caveat (todo/agent_app_registration.md,
 * task B25). The owner accepted any shared origin when making the credential
 * (app_origins_acknowledged); the caller cannot accept it for them. A delegated registration
 * that matches an existing app returns that app, so an agent can retry safely.
 */

import { authenticate, requireAuth } from '../auth/middleware.js';
import { isAccountSessionAuth } from '../auth/scopes.js';
import { webOrigin } from '../auth/shared-origins.js';

const registry = env => env.APPLICATION_REGISTRY.get(env.APPLICATION_REGISTRY.idFromName('global'));

const json = (body, status) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** The credential a delegated request came through, recorded on the app it registers. */
export function registeringCredential(user) {
  if (user?.authMethod === 'apikey') return { kind: 'api_key', id: user.keyId };
  if (user?.authMethod === 'oauth') return { kind: 'oauth_grant', id: user.oauth?.grantId, app_id: user.oauth?.appId };
  if (user?.authMethod === 'dba') return { kind: 'dba', id: user.dba?.credentialId };
  return { kind: user?.authMethod || 'unknown', id: null };
}

/**
 * Redirect URIs whose web origin is not one of `origins` (native app schemes have none, so
 * they are never allowed through a delegated credential).
 */
export function originsNotAllowed(redirectUris, origins) {
  return redirectUris.filter(uri => !origins.includes(webOrigin(uri)));
}

/** POST /api/developers/apps */
export async function handleCreateDeveloperApp(request, env) {
  const authResult = await authenticate(request, env);
  const authError = requireAuth(authResult);
  if (authError) return authError;

  let data;
  try {
    data = await request.json();
  } catch {
    return json({ error: 'invalid_request', message: 'Request body must be valid JSON' }, 400);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return json({ error: 'invalid_request', message: 'Request body must be a JSON object' }, 400);

  const body = {
    app_name: data.app_name,
    redirect_uris: data.redirect_uris,
    logo_url: data.logo_url,
    website_url: data.website_url,
    owner_user_id: authResult.user.userId
  };
  if (isAccountSessionAuth(authResult)) {
    body.shared_origin_acknowledged = data.shared_origin_acknowledged;
  } else {
    const caveats = authResult.user.caveats || {};
    const origins = caveats.app_origins || [];
    if (Array.isArray(data.redirect_uris)) {
      const refused = originsNotAllowed(data.redirect_uris, origins);
      if (refused.length || !origins.length) {
        return json({
          error: 'app_origin_not_allowed',
          message: 'This credential may register apps only on the origins its owner named',
          allowed_origins: origins,
          refused_redirect_uris: refused
        }, 403);
      }
    }
    // The owner's acknowledgement travels with the credential; the caller's own is ignored.
    body.delegated = {
      origins_acknowledged: caveats.app_origins_acknowledged || [],
      by: registeringCredential(authResult.user)
    };
  }

  return registry(env).fetch(new Request('http://internal/apps', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  }));
}

/** GET /api/developers/apps */
export async function handleListDeveloperApps(request, env) {
  const authResult = await authenticate(request, env);
  const authError = requireAuth(authResult);
  if (authError) return authError;
  return registry(env).fetch(new Request(`http://internal/apps?owner_user_id=${encodeURIComponent(authResult.user.userId)}`));
}

/** PATCH /api/developers/apps/:id (the account's own sign-in) */
export async function handleUpdateDeveloperApp(request, env, appId) {
  const authResult = await authenticate(request, env);
  const authError = requireAuth(authResult);
  if (authError) return authError;

  const data = await request.json();
  return registry(env).fetch(new Request(`http://internal/apps/${encodeURIComponent(appId)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...data, owner_user_id: authResult.user.userId })
  }));
}

/** DELETE /api/developers/apps/:id */
export async function handleDeleteDeveloperApp(request, env, appId) {
  const authResult = await authenticate(request, env);
  const authError = requireAuth(authResult);
  if (authError) return authError;

  return registry(env).fetch(new Request(
    `http://internal/apps/${encodeURIComponent(appId)}?owner_user_id=${encodeURIComponent(authResult.user.userId)}`,
    { method: 'DELETE' }
  ));
}

/**
 * GET /api/developers/origins/warnings?origin=https://a&origin=https://b: which of these
 * origins are shared (a shared host such as github.io, or other active apps), for the forms
 * where the owner names app_origins and accepts that risk.
 */
export async function handleOriginWarnings(request, env) {
  const origins = new URL(request.url).searchParams.getAll('origin').slice(0, 20);
  const query = new URLSearchParams(origins.map(origin => ['origin', origin]));
  return registry(env).fetch(new Request(`http://internal/origins/warnings?${query}`));
}
