/** Local-only opt-in. Once reserved, a binding survives every login and credential change. */
import { authenticate } from '../auth/middleware.js';
import { dbaIssuer, dbaVerifier } from '../auth/dba.js';
import { circleActivationEnabled, circleDescriptor, circleGate, circleJson, circleRefusal, circleRequired, circleResource, providerBindingMatches } from '../utils/circle-binding.js';
import { circleProvider, circleQuote } from '../services/circle-provider.js';

/** Internal UserProfile call, never a client-selected account or URL. */
export function circleProfile(env, userId, action = '', body) {
  return env.USER_PROFILES.get(env.USER_PROFILES.idFromName(userId)).fetch(new Request(`https://internal/circle${action ? `/${action}` : ''}`, {
    method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) })
  }));
}

export async function readCircle(env, userId) {
  const response = await circleProfile(env, userId);
  if (!response.ok) throw new Error('circle_state_unavailable');
  const value = await response.json();
  if (value.account_id !== userId || !Object.hasOwn(value, 'binding')) throw new Error('circle_state_unavailable');
  return value;
}

export async function handleCircle(request, env) {
  const auth = await authenticate(request, env), user = auth.user;
  if (!auth.authenticated) return circleRefusal('unauthorized', 401);
  try {
    const saved = await readCircle(env, user.userId), path = new URL(request.url).pathname;
    if (request.method === 'GET') return circleJson({ ...saved, local: env.ENVIRONMENT === 'local', available: circleActivationEnabled(env), resource: saved.draft ? circleResource(saved.draft) : null });
    if (path.endsWith('/check')) {
      const row = saved.binding;
      if (!circleRequired(row)) return circleJson(saved);
      const result = await circleProvider(env, 'status', { audience: 'hashbin.org', account: row.account, binding: row.id }, row.issuer);
      if (!providerBindingMatches(row, result)) return circleRefusal('circle_status_mismatch', 503);
      return circleProfile(env, user.userId, 'record', { id: row.id, result });
    }
    if (!circleActivationEnabled(env)) return circleRefusal('not_found', 404);
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return circleRefusal('invalid_circle_binding', 400);
    if (path.endsWith('/prepare')) {
      if (!circleGate(body.gate) || !user.profile?.dba_link?.account) return circleRefusal('link_original_dba_account', 409);
      const price = await circleQuote(env);
      return circleProfile(env, user.userId, 'prepare', { gate: body.gate, issuer: dbaIssuer(env), account: user.profile.dba_link.account, price_microdollars: price });
    }
    const row = saved.draft;
    if (!path.endsWith('/activate') || !row || body.binding !== row.id || body.expected_account !== user.userId || body.consent !== true ||
      !Number.isSafeInteger(body.max_cost_microdollars) || body.max_cost_microdollars < row.price_microdollars) return circleRefusal('circle_intent_changed', 409);
    if (user.authMethod !== 'dba' || user.dba?.kind !== 'device' || user.dba.account !== row.account || row.issuer !== dbaIssuer(env)) return circleRefusal('circle_device_required');
    if (await circleQuote(env) > body.max_cost_microdollars) return circleRefusal('circle_price_changed', 409);
    if (!env.DBA_API_KEY || !dbaVerifier(env)) return circleRefusal('circle_provider_unavailable', 503);
    const claimed = await circleProfile(env, user.userId, 'claim', { id: row.id, account: user.dba.account, service_account: user.userId, max_cost_microdollars: body.max_cost_microdollars });
    if (!claimed.ok) return claimed;
    const result = await dbaVerifier(env).verifyOnline(request, { action: 'hashbin:circle:manage', resource: circleResource(row), service_circle: circleDescriptor(row, 'bind') });
    if (result.allow !== true) return circleRefusal(result.code === 'gate_pending' ? 'circle_consent_pending' : 'circle_binding_unconfirmed', result.status >= 500 ? 503 : 403);
    const policy = result.circle_policy;
    const status = { account: result.account, binding: result.circle_binding, checked_at: policy?.checked_at };
    const pending = (await claimed.json()).binding;
    if (result.expires_in !== 0 || status.binding?.state !== 'active' || !providerBindingMatches(pending, status) || policy?.account !== row.account || policy?.gate?.id !== row.gate ||
      !['n', 'min_wait_s', 'receiving_approver_count', 'approval_authority_count'].every(key => Number.isSafeInteger(policy.gate[key])) ||
      policy.gate.state !== 'active' || policy.gate.n < 2 || policy.gate.min_wait_s < 15 || policy.gate.receiving_approver_count < policy.gate.n ||
      policy.gate.approval_authority_count < policy.gate.n || policy.pending_change !== null || policy.pending_notice !== null) return circleRefusal('circle_binding_unconfirmed', 503);
    return circleProfile(env, user.userId, 'record', { id: row.id, result: status });
  } catch (error) { return circleRefusal(error.code || 'circle_state_unavailable', error.status || 503); }
}
