/** Runs in UserProfile's queue; ordinary profile updates cannot erase this binding. */
import { CIRCLE_SCOPES, circleGate, circleJson, circleRefusal, circleRequired, circleResource, providerBindingMatches, uuid } from '../utils/circle-binding.js';

export async function handleCircleBinding(owner, request) {
  const storage = owner.state.storage, profile = await storage.get('profile');
  if (!profile || profile.deleted_at || profile.migrated_to || profile.alias_move_to || profile.aliases_closing) return circleRefusal('account_unavailable', 409);
  const action = new URL(request.url).pathname.split('/').pop();
  if (action === 'circle') return circleJson({ account_id: profile.user_id, binding: profile.circle_binding || null, draft: profile.circle_draft || null });
  const body = await request.json(), current = profile.circle_binding;
  if (action === 'prepare') {
    if (circleRequired(current)) return circleRefusal('circle_already_bound', 409);
    if (!circleGate(body.gate) || body.account !== profile.dba_link?.account || typeof body.issuer !== 'string' ||
      !Number.isSafeInteger(body.price_microdollars) || body.price_microdollars < 0 || !/^[A-Za-z0-9:_-]{1,128}$/.test(profile.user_id)) return circleRefusal('invalid_circle_binding', 400);
    const saved = profile.circle_draft;
    profile.circle_draft = { version: 1, id: saved?.id !== current?.id && saved?.gate === body.gate && saved?.account === body.account && saved?.issuer === body.issuer ? saved.id : crypto.randomUUID(),
      account: body.account, issuer: body.issuer, gate: body.gate, service_account: profile.user_id,
      scopes: [...CIRCLE_SCOPES], price_microdollars: body.price_microdollars };
  } else if (action === 'claim') {
    const draft = profile.circle_draft;
    if (!draft || !uuid(body.id) || draft.id !== body.id || body.account !== draft.account || profile.dba_link?.account !== draft.account ||
      body.service_account !== profile.user_id || !Number.isSafeInteger(body.max_cost_microdollars) || body.max_cost_microdollars < draft.price_microdollars) return circleRefusal('circle_intent_changed', 409);
    if (current && current.state !== 'released' && (current.id !== draft.id || current.state === 'active')) return circleRefusal('circle_already_bound', 409);
    profile.circle_binding = current?.id === draft.id ? current : { ...draft, state: 'pending', created_at: Date.now(), provider_created_at: null, checked_at: null, released_at: null };
  } else if (action === 'record') {
    if (!current || current.id !== body.id || !providerBindingMatches(current, body.result) ||
      current.state === 'released' && body.result.binding.state !== 'released') return circleRefusal('circle_status_mismatch', 409);
    profile.circle_binding = { ...current, state: body.result.binding.state, provider_created_at: body.result.binding.created_at,
      checked_at: body.result.checked_at, released_at: body.result.binding.released_at };
  } else if (action === 'admit') {
    // This is the admission boundary, immediately before a publishing side effect. An old
    // auth snapshot cannot waive a binding enabled while a request was reading its body.
    if (body.binding !== (circleRequired(current) ? current.id : null) ||
      circleRequired(current) && (current.state !== 'active' || body.account !== current.account || !CIRCLE_SCOPES.includes(body.scope))) return circleRefusal('circle_admission_changed', 409);
    return circleJson({ admitted: true, binding: circleRequired(current) ? current.id : null });
  } else return circleRefusal('not_found', 404);
  await storage.put('profile', profile);
  return circleJson({ account_id: profile.user_id, binding: profile.circle_binding || null, draft: profile.circle_draft,
    resource: circleResource(profile.circle_draft) });
}
