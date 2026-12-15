/** Account-owned publishing protection. No credential, proof or private roster is stored. */
export const CIRCLE_SCOPES = Object.freeze(['content:write', 'content:extend']);
/**
 * Whether accounts may prepare and activate a circle binding here: always in local mode, and in
 * production only once the operator sets CIRCLE_ACTIVATION = "on" (with DBA_API_KEY in place).
 * Enforcement of bindings that exist does not depend on this; only creating new ones does.
 */
export const circleActivationEnabled = env => env?.ENVIRONMENT === 'local' || env?.CIRCLE_ACTIVATION === 'on';
export const circleRequired = binding => Boolean(binding && binding.state !== 'released');
export const circleResource = row => `service-circle:${row.id}:${row.gate}:${row.service_account}`;
export const circleDescriptor = (row, mode = 'enforce') => ({ binding: row.id, gate: row.gate, service_account: row.service_account, mode });
export const circleJson = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
export const circleRefusal = (error = 'circle_required', status = 403) => circleJson({ error, code: error,
  message: 'Circle protection is still in place. Use a circle-approved publishing connection, or review release in your original DBA circle.' }, status);
export const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
export const circleGate = value => typeof value === 'string' && /^gate_[A-Za-z0-9]{8,64}$/.test(value);

/** Match the original identity before trusting active or released status. */
export function providerBindingMatches(saved, result, now = Date.now()) {
  const row = result?.binding;
  return result && result.account === saved.account && Number.isSafeInteger(result.checked_at) &&
    result.checked_at <= now + 60000 && result.checked_at >= now - 30000 && (saved.checked_at == null || result.checked_at >= saved.checked_at) && row &&
    row.id === saved.id && row.gate === saved.gate && row.audience === 'hashbin.org' && row.service_account === saved.service_account &&
    Number.isSafeInteger(row.created_at) && row.created_at > 0 && row.created_at <= result.checked_at &&
    (saved.released_at == null || saved.released_at === row.released_at) &&
    (saved.provider_created_at === null || saved.provider_created_at === row.created_at) &&
    (row.state === 'active' && row.released_at === null || row.state === 'released' &&
      Number.isSafeInteger(row.released_at) && row.released_at >= row.created_at && row.released_at <= result.checked_at);
}


/** Evaluate read/check grants against the original exact attachment resource. */
export function circleRequestResource(request, profile, scope) {
  if (!['circle:read', 'circle:check', 'circle:manage'].includes(scope)) return undefined;
  if (scope === 'circle:manage') return profile.circle_draft || profile.circle_binding ? circleResource(profile.circle_draft || profile.circle_binding) : undefined;
  const match = /^\/api\/account\/circle\/([0-9a-f-]{36})(?:\/(review|check))?$/.exec(new URL(request.url).pathname);
  const row = match && [profile.circle_binding, profile.circle_draft].find(value => value?.id === match[1]);
  return row ? circleResource(row) : undefined;
}
