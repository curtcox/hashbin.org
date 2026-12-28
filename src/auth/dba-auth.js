/**
 * Authenticating a request that carries a devicebasedauth.org ("DBA") credential, and the
 * online decisions some of its grants need. Configuration and the shared verifier are in
 * ./dba.js; see todo/dba_integration.md.
 *
 * What a credential may do comes from its grants' `hashbin:<scope>` actions, evaluated now:
 * - allowed offline: the credential holds the scope;
 * - allowed only online (step-up, gates, use counts, require.online, gated catalog actions):
 *   the scope is listed in `dba.onlineScopes`, and the dispatcher asks DBA when a route needs
 *   it (authorizeDbaOnline);
 * - `hashbin:session` makes the credential a device session: it holds every user scope and
 *   reaches SESSION routes, but never ACCOUNT_SESSION ones (minting credentials, ending the
 *   account), so revoking the device at DBA ends everything it could do.
 * - `hashbin:apps:register` counts only in a grant that names it, for the origins that grant's
 *   resources name (./dba-app-origins.js), and only offline;
 * - `hashbin:account` reaches ACCOUNT_SESSION routes, one request at a time, and only online:
 *   DBA must answer with a gate the owner approved (step-up). Holding it offline counts for
 *   nothing, and the account can turn it off (sign_in_methods.dba_step_up).
 *
 * Connector tokens (DBA spec/credential.md §6d, task B23 / devicebasedauth.org B17 VX6) are
 * the bearer tokens DBA gives an MCP client the owner connected (Claude, ChatGPT, …). They have
 * no device key, so they are taken only on /mcp, only for offline-allowed scopes, and never as a
 * session; the linked account and the grant's spend cap apply as for any DBA credential.
 */

import { ACCOUNT_SESSION, ADMIN_SESSION, ALL_USER_SCOPES, EXPLICIT_GRANT_SCOPES, PUBLIC, SESSION, splitAccess } from './scopes.js';
import { DBA_ACTIONS, DBA_NAMESPACE, dbaSpendLimitCents, dbaVerifier, linkedUserId } from './dba.js';
import { dbaAppCaveats } from './dba-app-origins.js';
import { credentialFromRequest } from '../vendor/devicebasedauth/verifier.js';
import { authorizeAccountCircle } from './circle-binding.js';
import { circleRequestResource } from '../utils/circle-binding.js';
import { uploadResource } from './upload-resource.js';
import { operationFromRequest, uploadOperationResource } from '../utils/upload-operation.js';
import { signInMethodsOf } from '../durable-objects/user-profile-sign-in.js';
import { jsonNoStore as json } from '../api/conventions.js';
import { userProfile } from '../durable-objects/clients/user-profile.js';
import { dbaRevocations } from '../durable-objects/clients/dba-revocations.js';
import { HOUR_SECONDS, SECOND_MS } from '../utils/units.js';

/** The one path that takes DBA connector tokens. */
const CONNECTOR_PATH = '/mcp';
// A connector token lives an hour (spec/credential.md §6d); anything longer is not DBA's.
const CONNECTOR_MAX_SECONDS = HOUR_SECONDS;

// DBA verifier codes (spec/credential.md in devicebasedauth.org) mapped to HashBin's
// AUTH_ERROR_CODES (src/auth/middleware.js). Anything else is AUTH_INVALID_FORMAT.
const DBA_ERROR_CODES = {
  expired: 'AUTH_EXPIRED',
  revoked: 'AUTH_KEY_REVOKED',
  proof_required: 'AUTH_DBA_PROOF_INVALID',
  invalid_proof: 'AUTH_DBA_PROOF_INVALID',
  key_mismatch: 'AUTH_DBA_PROOF_INVALID',
  stale_proof: 'AUTH_DBA_PROOF_INVALID',
  replayed_proof: 'AUTH_DBA_PROOF_INVALID',
  use_dpop_nonce: 'AUTH_DBA_PROOF_INVALID',
  jwks_unavailable: 'AUTH_DBA_UNAVAILABLE',
  status_unavailable: 'AUTH_DBA_UNAVAILABLE',
  catalog_unavailable: 'AUTH_DBA_UNAVAILABLE'
};

const unavailable = message => ({ valid: false, error: 'AUTH_DBA_UNAVAILABLE', message });

/** The key a revoked status entry is known by (spec/events.md §3: the status entry is the revoked thing). */
function dbaStatusKey(status) {
  return status && typeof status.uri === 'string' && Number.isSafeInteger(status.idx) ? `${status.uri}#${status.idx}` : null;
}

// Revocations DBA pushed to the webhook (DbaRevocations), cached briefly per isolate: one
// object read per isolate per window instead of one per request.
const PUSHED_TTL_MS = 30 * SECOND_MS;
let pushed = null;

/**
 * Status entries DBA has told us are revoked. The status lists stay authoritative, so when
 * the object cannot be read this answers an empty set (and does not cache it).
 */
async function pushedDbaRevocations(env) {
  if (!env?.DBA_REVOCATIONS) return new Set();
  if (pushed && pushed.binding === env.DBA_REVOCATIONS && pushed.until > Date.now()) return pushed.keys;
  try {
    const response = await dbaRevocations(env).getRevoked();
    if (!response.ok) return new Set();
    const keys = new Set((await response.json()).revoked || []);
    pushed = { binding: env.DBA_REVOCATIONS, keys, until: Date.now() + PUSHED_TTL_MS };
    return keys;
  } catch {
    return new Set();
  }
}

/** Forget the cached pushed revocations (after a webhook, and in tests). */
export function forgetPushedDbaRevocations() {
  pushed = null;
}

/**
 * Is this status entry revoked? Checks pushed revocations, then DBA's status list.
 * Throws when the status list cannot be fetched (callers fail closed).
 */
export async function dbaStatusRevoked(env, status) {
  const key = dbaStatusKey(status);
  if (!key) return true;
  if ((await pushedDbaRevocations(env)).has(key)) return true;
  const verifier = dbaVerifier(env);
  if (!verifier) throw new Error('DBA_ISSUER is not a valid issuer');
  return verifier.isRevoked({ status: { status_list: status } });
}

/** The tightest monthly spend cap on this site's grants (other sites' caps are theirs). */
function spendCaveats(payload) {
  const ours = (payload.grants || []).filter(g => Array.isArray(g.actions) && g.actions.some(a => a.startsWith(`${DBA_NAMESPACE}:`)));
  const caps = ours.map(g => g.limits?.spend_usd_per_month).filter(v => v !== undefined);
  const cents = dbaSpendLimitCents(caps.length ? { spend_usd_per_month: Math.min(...caps) } : {});
  return cents === undefined ? {} : { monthly_spend_limit_cents: cents };
}

/**
 * Validate a DBA credential (or access token) and find the HashBin user its DBA account is
 * linked to. The index (DbaLink) and the user's profile must agree.
 */
export async function validateDbaCredential(request, env) {
  const verifier = dbaVerifier(env);
  if (!verifier) return unavailable('DBA_ISSUER is not a valid issuer');
  if (credentialFromRequest(request)?.kind === 'connector' && new URL(request.url).pathname !== CONNECTOR_PATH) {
    return { valid: false, error: 'AUTH_INVALID_FORMAT', message: `devicebasedauth.org connector tokens are accepted only on ${CONNECTOR_PATH}`, details: { dba_code: 'connector_tokens_not_accepted' } };
  }

  let auth;
  try {
    auth = await verifier.authenticateRequest(request);
  } catch (_error) {
    return unavailable('Could not verify the devicebasedauth.org credential');
  }
  if (!auth.ok) {
    return {
      valid: false,
      error: DBA_ERROR_CODES[auth.code] || 'AUTH_INVALID_FORMAT',
      message: auth.message || 'Invalid devicebasedauth.org credential',
      details: { dba_code: auth.code }
    };
  }
  const { payload, proof, confirmation } = auth;
  const status = payload.status.status_list;
  if ((await pushedDbaRevocations(env)).has(dbaStatusKey(status))) {
    return { valid: false, error: 'AUTH_KEY_REVOKED', message: 'This devicebasedauth.org credential was revoked', details: { dba_code: 'revoked' } };
  }

  const account = payload.acct;
  const notLinked = {
    valid: false,
    error: 'AUTH_DBA_NOT_LINKED',
    message: 'Link this devicebasedauth.org account to your HashBin account first (Account Settings)',
    details: { code: "account_not_linked", dba_account: account }
  };
  let profile, userId;
  try {
    userId = await linkedUserId(env, account);
    if (!userId) return notLinked;
    const response = await userProfile(env, userId).getProfile();
    if (!response.ok) return notLinked;
    profile = await response.json();
  } catch (_error) {
    return unavailable('Could not look up the devicebasedauth.org link');
  }
  if (profile.deleted_at) return { valid: false, error: 'AUTH_USER_DELETED', message: 'User account has been deleted' };
  if (profile.dba_link?.account !== account || profile.migrated_to) return notLinked;

  const offline = [];
  const online = [];
  for (const action of DBA_ACTIONS) {
    const scope = action.slice(DBA_NAMESPACE.length + 1);
    const resource = scope.startsWith('circle:') ? circleRequestResource(request, profile, scope) : ['content:write', 'uploads:read'].includes(scope) ? uploadOperationResource(operationFromRequest(request)) : undefined;
    const decision = verifier.decide(payload, { action, resource: resource ?? (scope === 'content:write' ? uploadResource(request) : undefined) }, { request, proof, confirmation });
    // hashbin:account is never enough offline: only an online step-up approval counts.
    if (decision.allow && scope !== 'account') offline.push(scope);
    else if (decision.allow || decision.online_required) online.push(scope);
  }
  const appCaveats = dbaAppCaveats(payload, (grants, wanted) => verifier.decide(grants, wanted, { request, proof, confirmation }));
  const explicit = appScopes(appCaveats);
  offline.push(...explicit);
  const caveats = { ...spendCaveats(payload), ...appCaveats };
  const connector = auth.kind === 'connector';
  if (connector !== (payload.svc === 'connector') || (connector && !connectorShapeOk(payload))) {
    return { valid: false, error: 'AUTH_INVALID_FORMAT', message: 'Not a valid devicebasedauth.org connector token' };
  }
  if (connector) {
    // Never a session or an online decision: a connector holds what its grant allows offline.
    return {
      valid: true,
      userId: profile.user_id || userId,
      session: false,
      scopes: offline.filter(s => s !== 'session'),
      // (connectors never step up: onlineScopes stays empty)
      caveats,
      profile,
      dba: {
        account, deviceId: payload.sub, credentialId: payload.cid, kind: 'connector', clientId: payload.client_id,
        status: { uri: status.uri, idx: status.idx }, exp: payload.exp, onlineScopes: []
      }
    };
  }
  const service = payload.svc !== undefined;
  if (service && (payload.svc !== 'joined-view' || auth.kind !== 'access' || payload.exp - payload.iat > 300 || offline.some(s => !['balance:read', 'account:read', 'transactions:read'].includes(s)) || online.length)) {
    return { valid: false, error: 'AUTH_INVALID_FORMAT', message: 'Service tokens may only read balances and history' };
  }
  const session = offline.includes('session');
  return {
    valid: true,
    userId: profile.user_id || userId,
    session,
    scopes: session ? [...deviceSessionScopes(), ...explicit] : offline,
    caveats,
    profile,
    dba: {
      account, ...(service ? { service: payload.svc } : {}), deviceId: payload.sub, credentialId: payload.cid, kind: auth.kind,
      status: { uri: status.uri, idx: status.idx }, exp: payload.exp,
      onlineScopes: session ? online.filter(s => s === 'account') : online
    }
  };
}

/** The scopes only an explicit grant gives that these caveats come with. */
const appScopes = caveats => caveats.app_origins ? ['apps:register'] : [];

/** One audience (ours), at most an hour, no device key (spec/credential.md §6d). */
function connectorShapeOk(payload) {
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  return audiences.length === 1 && payload.cnf === undefined && payload.exp - payload.iat <= CONNECTOR_MAX_SECONDS;
}

/**
 * A device session holds every user scope, like the account's own sign-in, except those only
 * an explicit grant gives (apps:register), which it keeps when the credential has such a grant.
 */
function deviceSessionScopes() {
  return ALL_USER_SCOPES.filter(scope => !EXPLICIT_GRANT_SCOPES.has(scope));
}

/** Make an authenticated DBA user a device session (after an online allow of hashbin:session). */
function becomeDeviceSession(user) {
  user.session = true;
  user.deviceSession = true;
  user.scopes = [...deviceSessionScopes(), ...user.scopes.filter(scope => EXPLICIT_GRANT_SCOPES.has(scope))];
  user.dba.onlineScopes = user.dba.onlineScopes.filter(s => s === 'account');
}

/** After a step-up approval: the account's own sign-in, for this one request. */
function becomeAccountSession(user) {
  user.session = true;
  user.deviceSession = false;
  user.accountSession = true;
  user.scopes = [...ALL_USER_SCOPES];
  user.dba.onlineScopes = [];
}

/** An allow that a person answered (step-up), not one by timeout or without gates. */
const steppedUp = result => Array.isArray(result.gates) && result.gates.some(gate => gate?.by === 'answer') && !result.gates.some(gate => gate?.by === 'timeout');

/** The scope a route needs that this DBA credential could get only online, or null. */
function onlineScopeFor(user, access) {
  const online = user.dba?.onlineScopes || [];
  if (!online.length || access === PUBLIC) return null;
  // A route may take any one of several scopes and session levels (src/auth/scopes.js checkAccess)
  const { levels, scopes } = splitAccess(access);
  if (scopes.some(scope => user.scopes.includes(scope))) return null;
  if (levels.some(level => level === ACCOUNT_SESSION || level === ADMIN_SESSION) && online.includes('account')) return 'account';
  if (levels.includes(SESSION) && user.session) return null;
  const scope = scopes.find(candidate => online.includes(candidate));
  if (scope) return scope;
  return !user.session && online.includes('session') ? 'session' : null;
}

/**
 * Ask DBA (POST /api/v1/authorize, metered to the hashbin.org operator) for a scope this
 * route needs that the credential's grants allow only online. On an allow the scope (or the
 * device session) is added to the caller and null is returned; otherwise the response to
 * send. Gated grants answer 403 `gate_pending` with DBA's gate_request until their gates
 * settle; DBA's SDK and CLI retry with a fresh proof.
 */
export async function authorizeDbaOnline(request, env, authResult, access) {
  const user = authResult?.authenticated ? authResult.user : null;
  const circle = await authorizeAccountCircle(request, env, authResult, access);
  if (circle.handled) return circle.response;
  if (user?.authMethod !== 'dba') return null;
  const scope = onlineScopeFor(user, access);
  if (!scope) return null;
  if (scope === 'circle:manage' && new URL(request.url).pathname === '/api/account/circle/activate') { user.scopes = [...user.scopes, scope]; return null; }
  if (scope === 'account' && !signInMethodsOf(user.profile).dba_step_up) {
    return json({ error: 'sign_in_method_disabled', code: 'sign_in_method_disabled', message: 'This account has turned step-up device sign-in off' }, 403);
  }
  const verifier = dbaVerifier(env);
  if (!env?.DBA_API_KEY || !verifier) {
    return json({ error: 'online_required', code: 'online_required', message: `This devicebasedauth.org grant for ${DBA_NAMESPACE}:${scope} needs an online check, which hashbin.org has not enabled` }, 403);
  }
  let result;
  try {
    const resource = scope.startsWith('circle:') ? circleRequestResource(request, user.profile, scope) : ['content:write', 'uploads:read'].includes(scope) ? uploadOperationResource(operationFromRequest(request)) : undefined;
    result = await verifier.verifyOnline(request, { action: `${DBA_NAMESPACE}:${scope}`, resource: resource ?? (scope === 'content:write' ? uploadResource(request) : undefined) });
  } catch (_error) {
    return json({ error: 'AUTH_DBA_UNAVAILABLE', message: 'Could not reach devicebasedauth.org for an online check' }, 503);
  }
  if (result.allow && scope === 'account') {
    if (!steppedUp(result)) return json({ error: 'step_up_not_granted', code: 'step_up_not_granted', message: `${DBA_NAMESPACE}:account needs the owner to approve on another device (require.step_up); this grant was allowed without it` }, 403);
    becomeAccountSession(user);
    return null;
  }
  if (result.allow) {
    if (scope === 'session') becomeDeviceSession(user);
    else user.scopes = [...user.scopes, scope];
    const cap = dbaSpendLimitCents(result.caveats);
    const current = user.caveats?.monthly_spend_limit_cents;
    if (cap !== undefined && (current === undefined || cap < current)) user.caveats = { ...user.caveats, monthly_spend_limit_cents: cap };
    return null;
  }
  if (result.code === 'gate_pending' || result.code === 'step_up_required') {
    return json({ error: result.code, code: result.code, message: 'Waiting for this grant\'s gates to approve; retry with a fresh proof', gate_request: result.gate_request }, 403);
  }
  if (result.status >= 500) return json({ error: 'AUTH_DBA_UNAVAILABLE', dba_code: result.code, message: 'devicebasedauth.org could not decide' }, 503);
  if (result.status === 401) return json({ error: 'AUTH_INVALID_FORMAT', dba_code: result.code, message: result.message || 'devicebasedauth.org refused the credential' }, 401);
  return json({ error: 'dba_denied', code: result.code || 'forbidden', reasons: result.reasons || [], message: `devicebasedauth.org did not allow ${DBA_NAMESPACE}:${scope}` }, 403);
}
