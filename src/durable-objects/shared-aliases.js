import { normalizeAliasName, validateAliasCid } from '../utils/alias-names.js';
import { COST_POLICY } from '../utils/cost-policy.js';
import { INVITE_DAYS, INVITE_TRIES, hashInviteCode, newInviteCode, normalizeInviteCode } from '../utils/alias-invites.js';

/**
 * Personal aliases shared between accounts (docs/shared-aliases.md). The owner's UserProfile holds
 * the one record of where the name points, its members and its invitations, so every account's
 * change is checked against the same value, in one queue. A member's profile holds only a pointer
 * (`joined-alias:<name>`) to it.
 *
 * Every change is counted against the owner's daily alias changes, whoever made it: the owner pays
 * for the name, and that count is what keeps a name inside its price.
 */
export const JOINED = 'joined-alias:';
const PREFIX = 'personal-alias:';
const DAY = 86400000;
const GRACE = 30 * DAY;
export const MAX_HISTORY = 20;
export const MAX_MEMBERS = 20;
export const MAX_INVITES = 10;
export const MAX_JOINED = 100;

const answer = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', ...headers } });
const fail = (error, status, extra = {}) => answer({ error, ...extra }, status,
  error === 'change_limit' ? { 'Retry-After': String(Math.ceil((DAY - Date.now() % DAY) / 1000)) } : {});

/** A name people give themselves so others can tell who changed something: text, 1–40 characters. */
export function cleanLabel(input) {
  if (typeof input !== 'string') return null;
  const label = input.normalize('NFC').trim();
  return label && [...label].length <= 40 && !/[\p{Cc}\p{Cf}]/u.test(label) ? label : null;
}

/** Who made a change, as `viewer` (a member ID, or null for the owner) may see it. */
const person = (by, viewer) => ({ you: (by?.member ?? null) === viewer, label: by?.label ?? null });

/**
 * Point an alias at `cid`. With `expected`, refuse when it no longer points there: the caller
 * would replace a version it has not seen.
 * @returns {{ unchanged?: boolean, conflict?: Response }}
 */
export function repoint(alias, { cid, expected, by = null, now }) {
  if (expected !== undefined) {
    // A retry after a lost answer: the name already points where the caller wants it.
    if (alias.cid === cid) return { unchanged: true };
    if (alias.cid !== expected) {
      return { conflict: fail('alias_changed', 409, { current: { cid: alias.cid, changed_at: alias.changed_at ?? alias.created_at, changed_by: person(alias.changed_by, by?.member ?? null) } }) };
    }
  }
  if (alias.cid !== cid) {
    alias.history = [{ cid: alias.cid, at: alias.changed_at ?? alias.created_at, by: alias.changed_by ?? null }, ...(alias.history || [])].slice(0, MAX_HISTORY);
    alias.cid = cid;
    alias.changed_at = new Date(now).toISOString();
    alias.changed_by = by;
  }
  return {};
}

/** One alias as its owner or a member sees it. Account IDs and code hashes never leave. */
export function aliasView(alias, viewer = null, name = alias.name) {
  const members = alias.members || [], now = Date.now();
  return {
    name, cid: alias.cid, role: viewer ? 'member' : 'owner', shared: members.length > 0,
    paid_through: alias.paid_through, created_at: alias.created_at,
    changed_at: alias.changed_at ?? alias.created_at, changed_by: person(alias.changed_by, viewer),
    history: (alias.history || []).map(({ cid, at, by }) => ({ cid, at, by: person(by, viewer) })),
    ...(viewer ? {} : {
      auto_renew: Boolean(alias.auto_renew),
      members: members.map(({ id, label, joined_at: joinedAt }) => ({ id, label, joined_at: joinedAt })),
      open_invites: (alias.invites || []).filter(invite => !invite.used_by && invite.expires > now).length
    })
  };
}

async function changes(storage, now) {
  const window = await storage.get('alias-changes'), day = Math.floor(now / DAY);
  const count = window?.day === day ? window.count : 0;
  return count >= COST_POLICY.aliasChangesPerDay ? { refused: fail('change_limit', 429) } : { 'alias-changes': { day, count: count + 1 } };
}

async function readAlias(storage, data, now) {
  const name = normalizeAliasName(data.name);
  if (!name) return { refused: fail('invalid_name', 400) };
  const alias = await storage.get(PREFIX + name);
  if (!alias || Date.parse(alias.paid_through) + GRACE <= now) return { refused: fail('alias_not_found', 404) };
  if (data.member === undefined) return { name, alias, member: null };
  const member = (alias.members || []).find(entry => entry.user_id === data.member);
  return member ? { name, alias, member } : { refused: fail('not_a_member', 403) };
}

/** The owner's side: read, point, invite, redeem, remove. */
const OWNER = {
  async read({ alias, member }) { return answer({ alias: aliasView(alias, member?.id ?? null) }); },

  async point({ storage, name, alias, member, data, now }) {
    if (!validateAliasCid(data.cid)) return fail('invalid_cid', 400);
    if (data.expected_cid !== undefined && !validateAliasCid(data.expected_cid)) return fail('invalid_cid', 400);
    const by = member ? { member: member.id, label: member.label } : null;
    const { unchanged, conflict } = repoint(alias, { cid: data.cid, expected: data.expected_cid, by, now });
    if (conflict) return conflict;
    if (!unchanged) {
      const { refused, ...count } = await changes(storage, now);
      if (refused) return refused;
      alias.updated_at = new Date(now).toISOString();
      await storage.put({ ...count, [PREFIX + name]: alias });
    }
    return answer({ alias: aliasView(alias, member?.id ?? null) });
  },

  async invite({ storage, name, alias, now }) {
    alias.invites = (alias.invites || []).filter(invite => invite.expires > now);
    if ((alias.members || []).length >= MAX_MEMBERS) return fail('member_limit', 409);
    if (alias.invites.filter(invite => !invite.used_by).length >= MAX_INVITES) return fail('invite_limit', 409);
    const { refused, ...count } = await changes(storage, now);
    if (refused) return refused;
    const id = crypto.randomUUID(), code = newInviteCode(), expires = now + INVITE_DAYS * DAY;
    alias.invites.push({ id, code_hash: await hashInviteCode(id, code), expires, tries: 0 });
    await storage.put({ ...count, [PREFIX + name]: alias });
    return answer({ id, code, expires });
  },

  async redeem({ storage, name, alias, data, now }) {
    const invite = (alias.invites || []).find(entry => entry.id === data.id && entry.expires > now);
    const members = alias.members || [];
    if (!invite || (invite.used_by && invite.used_by !== data.user) || invite.tries >= INVITE_TRIES) return fail('invite_not_found', 404);
    if (!normalizeInviteCode(data.code) || await hashInviteCode(invite.id, data.code) !== invite.code_hash) {
      invite.tries += 1;
      await storage.put(PREFIX + name, alias);
      return fail('wrong_code', 403, { tries_left: INVITE_TRIES - invite.tries });
    }
    let member = members.find(entry => entry.user_id === data.user);
    // The same account using the same invitation again gets the same answer: its first try may
    // have been lost before its own profile recorded the name.
    if (!member) {
      if (invite.used_by) return fail('invite_not_found', 404);
      if (members.length >= MAX_MEMBERS) return fail('member_limit', 409);
      const { refused, ...count } = await changes(storage, now);
      if (refused) return refused;
      member = { id: `mem_${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`, user_id: data.user, label: data.label, joined_at: new Date(now).toISOString() };
      alias.members = [...members, member];
      invite.used_by = data.user;
      await storage.put({ ...count, [PREFIX + name]: alias });
    }
    return answer({ alias: aliasView(alias, member.id) });
  },

  async remove({ storage, name, alias, member, data, now }) {
    const id = member ? member.id : data.member_id;
    const removed = (alias.members || []).find(entry => entry.id === id);
    if (!removed) return fail('member_not_found', 404);
    const { refused, ...count } = await changes(storage, now);
    // Leaving is never refused: people can always take themselves off a list.
    if (refused && !member) return refused;
    alias.members = alias.members.filter(entry => entry.id !== id);
    // A used invitation must not let the removed account back in.
    alias.invites = (alias.invites || []).filter(invite => invite.used_by !== removed.user_id);
    await storage.put({ ...(refused ? {} : count), [PREFIX + name]: alias });
    return answer({ removed: true, alias: member ? undefined : aliasView(alias) });
  }
};
/** What still works once the name's paid term has ended, until its grace period does too. */
const AFTER_EXPIRY = new Set(['read', 'remove']);

/** The member's side: which shared names this account has joined. */
const MEMBER = {
  async locate({ storage, data }) {
    const name = normalizeAliasName(data.name);
    return answer({ joined: name ? await storage.get(JOINED + name) ?? null : null });
  },

  async join({ storage, data, now }) {
    const name = normalizeAliasName(data.name);
    if (!name) return fail('invalid_name', 400);
    const own = await storage.get(PREFIX + name), existing = await storage.get(JOINED + name);
    const same = existing?.owner === data.owner && existing?.owner_name === data.owner_name;
    if ((own && Date.parse(own.paid_through) + GRACE > now) || (existing && !same)) return fail('name_taken', 409);
    const joined = await storage.list({ prefix: JOINED });
    if (!existing && joined.size >= MAX_JOINED) return fail('alias_limit', 409);
    if ([...joined.values()].some(entry => entry.name !== name && entry.owner === data.owner && entry.owner_name === data.owner_name)) return fail('already_joined', 409);
    if (!data.check) await storage.put(JOINED + name, { name, owner: data.owner, owner_name: data.owner_name, label: data.label, joined_at: existing?.joined_at ?? new Date(now).toISOString() });
    return answer({ name });
  },

  async leave({ storage, data }) {
    const name = normalizeAliasName(data.name);
    if (name) await storage.delete(JOINED + name);
    return answer({ left: true });
  },

  /** Every pointer with its owner, for closing the account (src/services/alias-lifecycle.js). */
  async list({ storage }) { return answer({ joined: [...(await storage.list({ prefix: JOINED })).values()] }); },

  /** An owner's account moved to a new ID (src/services/account-move.js). */
  async 'owner-moved'({ storage, data }) {
    for (const [key, entry] of await storage.list({ prefix: JOINED })) {
      if (entry.owner === data.from) await storage.put(key, { ...entry, owner: data.to });
    }
    return answer({ moved: true });
  }
};

/** Internal routes `/aliases/shared/<operation>`; the API layer alone supplies account IDs. */
export async function handleSharedAliases(owner, request) {
  const storage = owner.state.storage, now = Date.now();
  const profile = await storage.get('profile');
  if (!profile || profile.deleted_at) return fail('profile_not_found', 404);
  const operation = new URL(request.url).pathname.split('/').pop(), data = await request.json();
  if (Object.hasOwn(MEMBER, operation)) {
    if (profile.aliases_closing && operation === 'join') return fail('account_closed', 403);
    return MEMBER[operation]({ storage, data, now });
  }
  if (operation === 'member-moved') {
    const alias = await storage.get(PREFIX + data.name);
    if (alias?.members) await storage.put(PREFIX + data.name, { ...alias, members: alias.members.map(entry => entry.user_id === data.from ? { ...entry, user_id: data.to } : entry) });
    return answer({ moved: true });
  }
  if (!Object.hasOwn(OWNER, operation)) return fail('not_found', 404);
  if (profile.aliases_closing && operation !== 'read') return fail('account_closed', 403);
  const found = await readAlias(storage, data, now);
  if (found.refused) return found.refused;
  if (!AFTER_EXPIRY.has(operation) && Date.parse(found.alias.paid_through) <= now) return fail('alias_expired', 410);
  return OWNER[operation]({ ...found, storage, data, now });
}

/** The names this account has joined, for its alias list. */
export async function joinedAliases(storage) {
  return [...(await storage.list({ prefix: JOINED })).values()].map(({ name, label, joined_at: joinedAt }) => ({ name, label, joined_at: joinedAt }));
}
