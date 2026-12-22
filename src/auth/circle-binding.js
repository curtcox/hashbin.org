/** Every authentication method meets the same account-owned publishing barrier. */
import { userProfile } from '../durable-objects/clients/user-profile.js';
import { dbaIssuer, dbaSpendLimitCents, dbaVerifier } from './dba.js';
import { CIRCLE_SCOPES, circleDescriptor, circleJson, circleRefusal, circleRequired, providerBindingMatches } from '../utils/circle-binding.js';
import { operationFromRequest, uploadOperationResource } from '../utils/upload-operation.js';

/** Internal UserProfile call, never a client-selected account or URL. */
export function circleProfile(env, userId, action = '', body) {
  return userProfile(env, userId).circle(action, { method: body === undefined ? 'GET' : 'POST', body });
}

/** Read and validate an account's circle binding state from UserProfile. */
export async function readCircle(env, userId) {
  const response = await circleProfile(env, userId);
  if (!response.ok) throw new Error('circle_state_unavailable');
  const value = await response.json();
  if (value.account_id !== userId || !Object.hasOwn(value, 'binding')) throw new Error('circle_state_unavailable');
  return value;
}

const permits = new WeakMap();

/** Retention parameters are part of the approval subject, including the caller's price cap. */
export function extensionResource(cid, body) {
  const months = Number(body?.months_to_add ?? body?.additional_months), cap = body?.max_cost_cents;
  if (!Number.isSafeInteger(months) || months < 1 || months > 120 || cap !== undefined && (!Number.isSafeInteger(cap) || cap < 0)) return null;
  return `retention:${cid}:${months}:${cap === undefined ? 'uncapped' : cap}`;
}

function protectedScope(request, access) {
  if (request.method !== 'POST') return null;
  if (new URL(request.url).pathname === '/api/publish') return 'content:write';
  return (Array.isArray(access) ? access : [access]).find(scope => CIRCLE_SCOPES.includes(scope)) || null;
}

async function resourceFor(request, scope) {
  if (scope === 'content:write') return uploadOperationResource(operationFromRequest(request));
  const match = /^\/api\/content\/([A-Za-z0-9_-]{8,94})\/extend$/.exec(new URL(request.url).pathname);
  return match ? extensionResource(match[1], await request.clone().json()) : null;
}

async function approve(request, env, auth, row, scope, resource) {
  const user = auth?.user;
  if (row.state !== 'active') return circleRefusal('circle_binding_pending');
  if (user?.authMethod !== 'dba' || user.dba?.kind !== 'device' || user.dba.account !== row.account || row.issuer !== dbaIssuer(env)) return circleRefusal('circle_device_required');
  if (!resource) return circleRefusal('circle_operation_required');
  const verifier = dbaVerifier(env);
  if (!env.DBA_API_KEY || !verifier) return circleRefusal('circle_provider_unavailable', 503);
  let result;
  try { result = await verifier.verifyOnline(request, { action: `hashbin:${scope}`, resource, service_circle: circleDescriptor(row) }); }
  catch { return circleRefusal('circle_provider_unavailable', 503); }
  if (result.allow !== true) {
    if (result.code === 'gate_pending') return circleJson({ error: 'gate_pending', code: 'gate_pending', message: 'Slow down and wait for your circle.', gate_request: result.gate_request }, 403);
    return circleRefusal(result.status >= 500 ? 'circle_provider_unavailable' : 'circle_denied', result.status >= 500 ? 503 : 403);
  }
  const status = { account: result.account, binding: result.circle_binding, checked_at: result.circle_policy?.checked_at };
  if (result.expires_in !== 0 || !providerBindingMatches(row, status) || result.circle_binding?.state !== 'active') return circleRefusal('circle_status_mismatch', 503);
  user.scopes = [...new Set([...user.scopes, scope])];
  const cap = dbaSpendLimitCents(result.caveats), previous = user.caveats?.monthly_spend_limit_cents;
  if (cap !== undefined && (previous === undefined || cap < previous)) user.caveats = { ...user.caveats, monthly_spend_limit_cents: cap };
  permits.set(request, { binding: row.id, account: row.account, scope, resource });
  return null;
}

/** Called before the ordinary credential gate path, so a circle decision is never doubled. */
export async function authorizeAccountCircle(request, env, auth, access) {
  const scope = protectedScope(request, access);
  if (!scope || !auth?.authenticated) return { handled: false };
  try {
    const { binding } = await readCircle(env, auth.user.userId);
    if (!circleRequired(binding)) return { handled: false };
    return { handled: true, response: await approve(request, env, auth, binding, scope, await resourceFor(request, scope)) };
  } catch { return { handled: true, response: circleRefusal('circle_state_unavailable', 503) }; }
}

/** Fresh account read and serialized admission immediately before a side effect. */
export async function admitCircle(request, env, auth, scope, resource) {
  try {
    const { binding } = await readCircle(env, auth.user.userId);
    let permit = null;
    if (circleRequired(binding)) {
      permit = permits.get(request);
      if (!permit || permit.binding !== binding.id || permit.scope !== scope || permit.resource !== resource) {
        const denied = await approve(request, env, auth, binding, scope, resource);
        if (denied) return denied;
        permit = permits.get(request);
      }
      permits.delete(request); // one permit cannot dispatch two inner publishing calls
    }
    const response = await circleProfile(env, auth.user.userId, 'admit', { binding: permit?.binding ?? null, account: permit?.account, scope });
    if (!response.ok) return response;
    if ((await response.json()).admitted !== true) return circleRefusal('circle_state_unavailable', 503);
    return null;
  } catch { return circleRefusal('circle_state_unavailable', 503); }
}
