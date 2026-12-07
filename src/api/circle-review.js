/** Narrow attachment reads. Reviewing never changes HashBin's saved enforcement state. */
import { authenticate } from '../auth/middleware.js';
import { circleProfile, readCircle } from './circle-binding.js';
import { circleProvider } from '../services/circle-provider.js';
import { circleJson, circleRefusal, circleResource, providerBindingMatches } from '../utils/circle-binding.js';

export function circleAttachmentView(saved, id, env) {
  const binding = saved.binding?.id === id ? saved.binding : null, draft = saved.draft?.id === id ? saved.draft : null;
  return { version: 1, account_id: saved.account_id, local: env.ENVIRONMENT === 'local', resource: circleResource(binding || draft), binding, draft };
}

/** The pending change must release this attachment, not an unrelated member or service. */
export function verifiedRelease(result) {
  const r = result.release;
  if (r === null) return null;
  const integer = n => Number.isSafeInteger(n) && n > 0;
  if (!r || Object.keys(r).sort().join(',') !== 'announced_at,delivery_failed,effective_at,id,kind,requested_at,status' ||
      typeof r.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(r.id) || !['detach-service', 'delete-circle'].includes(r.kind) ||
      !['announcing', 'waiting'].includes(r.status) || typeof r.delivery_failed !== 'boolean' || !integer(r.requested_at) || r.requested_at > result.checked_at ||
      result.binding.state !== 'active' || (r.status === 'announcing' ? r.announced_at !== null || r.effective_at !== null :
        !integer(r.announced_at) || r.announced_at < r.requested_at || r.announced_at > result.checked_at || !integer(r.effective_at) || r.effective_at < r.announced_at + 86400000)) throw new Error('circle_release_unconfirmed');
  return { ...r };
}

export async function handleCircleAttachment(request, env, id, action) {
  const auth = await authenticate(request, env);
  if (!auth.authenticated) return circleRefusal('unauthorized', 401);
  try {
    const url = new URL(request.url), account = auth.user.userId;
    if (url.searchParams.getAll('expected_account').length !== 1 || url.searchParams.get('expected_account') !== account ||
      [...url.searchParams.keys()].some(k => k !== 'expected_account')) return circleRefusal('circle_account_changed', 409);
    const saved = await readCircle(env, account);
    if (![saved.binding?.id, saved.draft?.id].includes(id)) return circleRefusal('circle_not_found', 404);
    if (!action) return circleJson(circleAttachmentView(saved, id, env));
    const row = saved.binding?.id === id && saved.binding;
    if (!row) return circleRefusal('circle_not_activated', 409);
    if (action === 'review') {
      const result = await circleProvider(env, 'status', { audience: 'hashbin.org', account: row.account, binding: id }, row.issuer);
      if (!providerBindingMatches(row, result)) return circleRefusal('circle_status_mismatch', 503);
      const release = verifiedRelease(result);
      return circleJson({ ...circleAttachmentView(saved, id, env), provider: { account: result.account, binding: result.binding, checked_at: result.checked_at, release } });
    }
    const body = await request.json();
    if (action !== 'check' || !body || Object.keys(body).sort().join(',') !== 'binding,expected_account' || body.binding !== id || body.expected_account !== account) return circleRefusal('circle_intent_changed', 409);
    if (row.state === 'released') return circleJson(circleAttachmentView(saved, id, env));
    const result = await circleProvider(env, 'status', { audience: 'hashbin.org', account: row.account, binding: id }, row.issuer);
    if (!providerBindingMatches(row, result)) return circleRefusal('circle_status_mismatch', 503);
    verifiedRelease(result);
    const recorded = await circleProfile(env, account, 'record', { id, result });
    if (!recorded.ok) return recorded;
    return circleJson(circleAttachmentView(await recorded.json(), id, env));
  } catch { return circleRefusal('circle_review_unconfirmed', 503); }
}
