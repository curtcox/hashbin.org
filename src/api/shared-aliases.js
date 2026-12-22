/**
 * Personal aliases shared between accounts (docs/shared-aliases.md; the records are in
 * src/durable-objects/shared-aliases.js). Account IDs come only from authentication, the caller's
 * own pointer or a locator this server sealed, never from a request body.
 *
 * One profile never calls another from inside its own queue, where two accounts sharing with each
 * other could wait forever: this layer calls each in turn.
 */
import { applyRateLimit } from '../auth/middleware.js';
import { checkCaveats } from '../auth/scopes.js';
import { normalizeAliasName } from '../utils/alias-names.js';
import { openInvite, sealInvite } from '../utils/alias-invites.js';
import { cleanLabel } from '../durable-objects/shared-aliases.js';
import { ensureUserProfile } from '../services/billing.js';
import { jsonPrivate as json } from './conventions.js';
import { userProfile } from '../durable-objects/clients/user-profile.js';
/** The owner took this account off the name, let it lapse, deleted it or closed their account. */
const ended = () => json({ error: 'share_ended', message: 'This alias is no longer shared with you' }, 410);
const ENDED = new Set(['not_a_member', 'alias_not_found', 'profile_not_found', 'account_closed']);

async function ask(env, user, operation, body) {
  const response = await userProfile(env, user).sharedAlias(operation, body);
  return { response, data: await response.clone().json().catch(() => ({})) };
}

/** The pointer behind a name this account joined, or null. */
async function pointer(request, env, name) {
  return (await ask(env, request.auth.user.userId, 'locate', { name })).data.joined ?? null;
}

/** An owner's answer to a member, under the name the member uses. */
function forMember({ response, data }, name) {
  if (!response.ok) return ENDED.has(data.error) ? ended() : response;
  return json({ ...data, alias: { ...data.alias, name } });
}

async function body(request) {
  try {
    const value = await request.json();
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

/** PUT (repoint) or DELETE (leave) on a joined name; null when the account has not joined it. */
export async function changeJoinedAlias(request, env, name, method, data) {
  const joined = await pointer(request, env, name);
  if (!joined) return null;
  const member = { name: joined.owner_name, member: request.auth.user.userId };
  if (method === 'DELETE') {
    const { response, data: result } = await ask(env, joined.owner, 'remove', member);
    if (!response.ok && !ENDED.has(result.error)) return response;
    await ask(env, request.auth.user.userId, 'leave', { name });
    return json({ deleted: true, left: true, name: joined.name });
  }
  if (request.auth.user.caveats?.cids) {
    const current = await ask(env, joined.owner, 'read', member);
    const denied = current.response.ok && checkCaveats(request.auth, { cid: current.data.alias.cid });
    if (denied) return denied;
  }
  return forMember(await ask(env, joined.owner, 'point', { ...member, cid: data.cid, expected_cid: data.expected_cid }), joined.name);
}

/** Rate-limit and normalize an alias route parameter, returning `{ errorResponse }` or `{ name }`. */
export function prepareAliasRequest(request, rawName) {
  const limited = applyRateLimit(request, request.auth);
  if (limited) return { errorResponse: limited };
  const name = normalizeAliasName(rawName);
  if (!name) return { errorResponse: json({ error: 'invalid_name' }, 400) };
  return { name };
}

/** GET /api/user/aliases/personal/{name}: where the name points right now, never a cached answer. */
export async function handleGetSharedAlias(request, env, match) {
  const prepared = prepareAliasRequest(request, match[1]);
  if (prepared.errorResponse) return prepared.errorResponse;
  const { name } = prepared;
  await ensureUserProfile(env, request.auth);
  const own = await ask(env, request.auth.user.userId, 'read', { name });
  const joined = own.data.error === 'alias_not_found' ? await pointer(request, env, name) : null;
  const response = joined
    ? forMember(await ask(env, joined.owner, 'read', { name: joined.owner_name, member: request.auth.user.userId }), joined.name)
    : own.response;
  if (!response.ok || !request.auth.user.caveats?.cids) return response;
  const { alias } = await response.json(), { cids } = request.auth.user.caveats;
  return checkCaveats(request.auth, { cid: alias.cid }) || json({ alias: { ...alias, history: alias.history.filter(entry => cids.includes(entry.cid)) } });
}

/** Sharing hands a name to someone else, so a credential limited to some content cannot do it. */
function refuseSharing(request) {
  return applyRateLimit(request, request.auth) ||
    (request.auth.user.caveats?.cids ? json({ error: 'caveat_denied', message: 'A credential limited to some content cannot share aliases' }, 403) : null);
}

/** POST /api/user/aliases/personal/{name}/invites → { invite, code, expires_at } */
export async function handleInviteToAlias(request, env, match) {
  const refused = refuseSharing(request);
  if (refused) return refused;
  const name = normalizeAliasName(match[1]);
  if (!name) return json({ error: 'invalid_name' }, 400);
  const owner = request.auth.user.userId;
  const { response, data } = await ask(env, owner, 'invite', { name });
  if (!response.ok) return response;
  return json({ invite: await sealInvite(env, { owner, name, id: data.id, expires: data.expires }), code: data.code, name, expires_at: new Date(data.expires).toISOString() }, 201);
}

/** DELETE /api/user/aliases/personal/{name}/members/{id}: the owner removes an account. */
export async function handleRemoveAliasMember(request, env, match) {
  const refused = refuseSharing(request);
  if (refused) return refused;
  return (await ask(env, request.auth.user.userId, 'remove', { name: match[1], member_id: match[2] })).response;
}

/** POST /api/user/aliases/joined { invite, code, label, name? } → { alias } */
export async function handleJoinAlias(request, env) {
  const refused = refuseSharing(request);
  if (refused) return refused;
  const data = await body(request);
  if (!data) return json({ error: 'invalid_json' }, 400);
  const label = cleanLabel(data.label);
  if (!label) return json({ error: 'invalid_label', message: 'Give the name other people will see: 1–40 characters' }, 400);
  const invite = await openInvite(env, data.invite);
  if (!invite) return json({ error: 'invite_not_found' }, 404);
  const user = request.auth.user.userId;
  if (invite.owner === user) return json({ error: 'own_alias', message: 'This is already your alias' }, 409);
  await ensureUserProfile(env, request.auth);
  const joining = { name: data.name ?? invite.name, owner: invite.owner, owner_name: invite.name, label };
  // Look before using up the invitation, so that a taken name can be retried under another one.
  const free = await ask(env, user, 'join', { ...joining, check: true });
  if (!free.response.ok) return free.response;
  const redeemed = await ask(env, invite.owner, 'redeem', { name: invite.name, id: invite.id, code: data.code, user, label });
  if (!redeemed.response.ok) return ['alias_not_found', 'profile_not_found', 'account_closed'].includes(redeemed.data.error) ? json({ error: 'invite_not_found' }, 404) : redeemed.response;
  const stored = await ask(env, user, 'join', joining);
  if (!stored.response.ok) return stored.response;
  return json({ alias: { ...redeemed.data.alias, name: stored.data.name } }, 201);
}
