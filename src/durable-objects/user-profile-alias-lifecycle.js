/**
 * UserProfile's routes for what happens to a user's aliases as a whole: the index of global names
 * and offers, purchase counts, and closing or moving the account. The aliases themselves are in
 * ./personal-aliases.js. `owner` is the Durable Object.
 */
import { circleRequired, circleRefusal } from '../utils/circle-binding.js';
import { countAliasChange } from './personal-aliases.js';
import { withBody } from './router.js';
import { settleForMove } from './tally.js';

/** Freeze this account's aliases and money before they move to another user. */
async function moveAliases(owner, { to }) {
  const profile = await owner.state.storage.get('profile');
  if (!profile || !profile.aliases_closing || !to || (profile.alias_move_to && profile.alias_move_to !== to)) return Response.json({ error: 'invalid_move' }, { status: 409 });
  if (!await settleForMove(owner)) return Response.json({ error: 'settlement_pending' }, { status: 503 });
  profile.alias_move_to = to;
  await owner.state.storage.put('profile', profile);
  return Response.json({ frozen: true });
}

async function canActOnAliases(owner) {
  const profile = await owner.state.storage.get('profile');
  return profile && !profile.deleted_at && !profile.aliases_closing ? Response.json({ allowed: true })
    : Response.json({ error: 'account_closed' }, { status: 403 });
}

async function closeAliases(owner) {
  const profile = await owner.state.storage.get('profile');
  if (!profile) return Response.json({ closed: true });
  if (circleRequired(profile.circle_binding)) return circleRefusal('circle_move_locked', 409);
  profile.aliases_closing = true;
  await owner.state.storage.put('profile', profile);
  return Response.json({ closed: true });
}

async function updateAliasIndex(owner, { kind, name, remove, value }) {
  const key = `${kind === 'offer' ? 'alias-offer' : 'global-alias'}:${name}`;
  if (remove) await owner.state.storage.delete(key);
  else await owner.state.storage.put(key, { name, ...value });
  return Response.json({ updated: true });
}

export const ALIAS_LIFECYCLE_ROUTES = [
  ['POST', '/aliases/move', withBody(moveAliases)],
  ['POST', '/aliases/can-act', canActOnAliases],
  ['POST', '/aliases/close', closeAliases],
  ['POST', '/aliases/index', withBody(updateAliasIndex)],
  ['POST', '/aliases/count-change', withBody((owner, data) => countAliasChange(owner, data))],
  ['POST', '/aliases/purchase-limit', withBody((owner, data) => countAliasChange(owner, data, true))],
];
