/**
 * Move an account's data to a new user ID.
 *
 * Moving from a development to a production Clerk instance gives every user a new ID,
 * and HashBin keys account data by that ID. This copies the profile and payment
 * records to the new ID, re-points ownership of uploads, suppliers and developer apps,
 * and retires the old profile so its balance cannot be spent twice.
 *
 * Keys, app grants, refresh tokens, admin keys and download sessions name the old ID
 * in their signed form, so they are revoked rather than moved; the owner reissues them.
 * Historical records (rate-limit purchases, deletions, admin actions) keep the old ID.
 *
 * Re-running with the same IDs finishes an interrupted move without copying again.
 * See todo/clerk_remaining.md (CL12-CL13).
 */

import { uploadsFromEntries } from '../durable-objects/upload-history.js';
import { circleRequired } from '../utils/circle-binding.js';
import { userProfile } from '../durable-objects/clients/user-profile.js';
import { aliasRecord } from '../durable-objects/clients/alias-record.js';
import { readBackupEntries, restoreBackupEntries } from '../durable-objects/clients/rpc.js';

const OUTBOX_PREFIX = 'download-outbox:';

async function readEntries(env, binding, name) {
  const response = await readBackupEntries(env[binding], name);
  if (!response.ok) throw new Error(`Could not read ${binding}/${name}: HTTP ${response.status}`);
  return (await response.json()).entries;
}

async function writeEntries(env, binding, name, entries) {
  const response = await restoreBackupEntries(env[binding], name, { entries, overwrite: true });
  if (!response.ok) throw new Error(`Could not write ${binding}/${name}: HTTP ${response.status}`);
}

// A profile the new user has only signed in to: no payment history, nothing spent,
// uploaded or issued. (Local accounts start with a credit that has no payment record.)
function isFresh(profile, payments, entries) {
  if (!profile) return true;
  return Object.keys(payments).length === 0 && (profile.total_spent_cents || 0) === 0 &&
    !uploadsFromEntries(entries).length && !(profile.api_keys || []).length && !(profile.oauth_grants || []).length &&
    !(profile.supplier_ids || []).length;
}

/**
 * The old profile as it will live under the new ID: same balance and history, with
 * every credential that names the old ID revoked.
 */
function movedProfile(old, from, to, newProfile, now) {
  const revoke = item => ({ ...item, revoked_at: item.revoked_at || now });
  const profile = {
    ...old,
    user_id: to,
    aliases_closing: false,
    alias_move_to: undefined,
    providers: newProfile?.providers?.length ? newProfile.providers : old.providers,
    api_keys: (old.api_keys || []).map(revoke),
    oauth_grants: (old.oauth_grants || []).map(revoke),
    oauth_refresh_tokens: (old.oauth_refresh_tokens || []).map(revoke),
    admin_keys: (old.admin_keys || []).map(revoke),
    oauth_used_codes: [],
    // The DbaLink index names the old ID, so the devicebasedauth.org link is dropped; the
    // owner links again from the new account (the old link is then taken over as stale).
    dba_link: undefined,
    dba_credentials: [],
    // Money is in tally under the DBA account, so it follows the owner's next link. In local mode an
    // unlinked user's play money stays under the old local tally account (durable-objects/tally.js).
    local_tally_account: old.local_tally_account ?? `local_${from}`,
    migrated_from: from,
    migrated_at: now,
    updated_at: now
  };
  const sessions = profile.download_budget?.sessions;
  if (sessions) {
    profile.download_budget = { ...profile.download_budget,
      sessions: Object.fromEntries(Object.entries(sessions).map(([sid, session]) => [sid, revoke(session)])) };
  }
  return profile;
}

// Rewrite one stored record's owner field; returns true when it changed
async function reassign(env, binding, name, key, field, from, to, dryRun) {
  const entries = await readEntries(env, binding, name);
  const record = entries[key];
  if (!record) return false;
  if (Array.isArray(record)) {
    const owned = record.filter(item => item?.[field] === from);
    if (!owned.length) return 0;
    if (!dryRun) {
      entries[key] = record.map(item => item?.[field] === from ? { ...item, [field]: to } : item);
      await writeEntries(env, binding, name, entries);
    }
    return owned.length;
  }
  if (record[field] !== from) return false;
  if (!dryRun) {
    entries[key] = { ...record, [field]: to };
    await writeEntries(env, binding, name, entries);
  }
  return true;
}

const ALIAS_PREFIXES = ['global-alias:', 'alias-offer:'];
const startsWithAny = (key, prefixes) => prefixes.some(prefix => key.startsWith(prefix));
const without = (entries, prefixes) => Object.fromEntries(Object.entries(entries).filter(([key]) => !startsWithAny(key, prefixes)));

/** Names of the global aliases a profile owns or has offered for. */
function aliasNames(entries) {
  return new Set(Object.entries(entries).filter(([key]) => startsWithAny(key, ALIAS_PREFIXES)).map(([, value]) => value.name));
}

/** Throws when either account is in a state that a move would lose or duplicate. */
async function requireMovable(env, { from, to, old, oldEntries, current, newEntries }) {
  if (current?.migrated_from !== from && !isFresh(current, await readEntries(env, 'PAYMENT_RECORDS', to), newEntries)) {
    throw new Error(`${to} already has account data; move only into an account that has just signed in`);
  }
  if (old.download_outbox?.length || old.download_outbox_pending || Object.keys(oldEntries).some(key => key.startsWith(OUTBOX_PREFIX))) {
    throw new Error(`${from} has download accounting still being delivered; try again in a few minutes`);
  }
}

/** Stop alias changes and credits to the old account, and answer its entries once they have settled. */
async function freezeAliases(env, from, to) {
  const frozen = await userProfile(env, from).closeAliases();
  if (!frozen.ok) throw new Error('Could not freeze alias changes for account move');
  const names = aliasNames(await readEntries(env, 'USER_PROFILES', from));
  for (const name of env.ALIAS_RECORDS ? names : []) {
    const settled = await aliasRecord(env, name).settle({ name, admin: true });
    if (!settled.ok) throw new Error(`Alias ${name} has accounting pending; retry the move`);
  }
  const barrier = await userProfile(env, from).moveAliases({ to });
  if (!barrier.ok) throw new Error('Could not freeze alias credits for account move');
  return readEntries(env, 'USER_PROFILES', from);
}

/** Copy the profile and payment records to the new ID. */
async function copyAccount(env, move, report) {
  const { from, to, dryRun, now, oldEntries, current } = move, old = oldEntries.profile;
  const active = items => (items || []).filter(item => !item.revoked_at).length;
  report.revoked = { api_keys: active(old.api_keys), oauth_grants: active(old.oauth_grants), admin_keys: active(old.admin_keys) };
  report.balance_cents = old.balance_cents || 0;
  report.profile = 'copied';
  const payments = await readEntries(env, 'PAYMENT_RECORDS', from);
  const hasPayments = Object.keys(payments).length > 0;
  report.payment_records = hasPayments ? 'copied' : 'none';
  if (dryRun || current?.migrated_from === from) return;
  // The move barrier settled the old meter first. Its lease and receipts stay behind.
  await writeEntries(env, 'USER_PROFILES', to, { ...without(oldEntries, ['tally:a:', 'tally:s:']), profile: movedProfile(old, from, to, current, now) });
  if (hasPayments) await writeEntries(env, 'PAYMENT_RECORDS', to, payments);
}

async function moveGlobalAliases(env, { from, to, dryRun, oldEntries }, report) {
  const names = aliasNames(oldEntries);
  report.aliases = names.size;
  if (!dryRun) for (const name of names) {
    const response = await aliasRecord(env, name).moveOwner({
      name, admin: true, from, to, request_id: `move-${from}-${to}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100)
    });
    if (!response.ok) throw new Error(`Could not move alias ${name}`);
  }
}

// Shared personal aliases name accounts on both sides: the owner in each member's pointer, and
// each member in the owner's record (src/durable-objects/shared-aliases.js).
async function moveSharedAliases(env, { from, to, dryRun, oldEntries }, report) {
  const tell = async (user, operation, body) => {
    const response = await userProfile(env, user).sharedAlias(operation, body);
    if (!response.ok && response.status !== 404) throw new Error(`Could not move shared aliases of ${user}`);
  };
  const stored = prefix => Object.entries(oldEntries).filter(([key]) => key.startsWith(prefix)).map(([, value]) => value);
  const members = new Set(stored('personal-alias:').flatMap(alias => (alias.members || []).map(member => member.user_id)));
  const joined = stored('joined-alias:');
  report.shared_aliases = members.size + joined.length;
  if (dryRun) return;
  for (const member of members) await tell(member, 'owner-moved', { from, to });
  for (const { owner, owner_name: name } of joined) await tell(owner, 'member-moved', { name, from, to });
}

/** Re-point uploads, suppliers and apps. Each step is idempotent, so a resumed move simply repeats it. */
async function moveOwnership(env, { from, to, dryRun, oldEntries }, report) {
  for (const upload of uploadsFromEntries(oldEntries)) {
    if (upload.content_hash && await reassign(env, 'CONTENT_METADATA', upload.content_hash, 'content', 'uploader_id', from, to, dryRun)) report.uploads++;
  }
  for (const supplierId of oldEntries.profile.supplier_ids || []) {
    if (await reassign(env, 'SUPPLIER_REGISTRY', supplierId, 'supplier', 'owner_user_id', from, to, dryRun)) report.suppliers++;
  }
  report.apps = Number(await reassign(env, 'APPLICATION_REGISTRY', 'global', 'apps', 'owner_user_id', from, to, dryRun)) || 0;
}

/**
 * Move account `from` to user ID `to`. With dryRun, nothing is written and the
 * report says what would change. Throws with a message when the move is refused.
 */
export async function moveAccount(env, { from, to, dryRun = false }) {
  if (typeof from !== 'string' || typeof to !== 'string' || !from || !to || from === to) {
    throw new Error('from and to must be two different user IDs');
  }
  const now = new Date().toISOString();
  const report = { from, to, dry_run: dryRun, profile: 'unchanged', payment_records: 'unchanged',
    uploads: 0, suppliers: 0, apps: 0, revoked: {} };

  let oldEntries = await readEntries(env, 'USER_PROFILES', from);
  const old = oldEntries.profile;
  if (!old) throw new Error(`No profile for ${from}`);
  const resuming = old.migrated_to === to;
  if (old.migrated_to && !resuming) throw new Error(`${from} was already moved to ${old.migrated_to}`);
  if (old.deleted_at && !resuming) throw new Error(`${from} is deleted`);

  const newEntries = await readEntries(env, 'USER_PROFILES', to);
  const current = newEntries.profile;
  if (circleRequired(old.circle_binding) || circleRequired(current?.circle_binding)) throw new Error('Circle protection must finish its announced release before moving either account');

  if (!resuming) {
    await requireMovable(env, { from, to, old, oldEntries, current, newEntries });
    if (!dryRun && !old.alias_move_to) oldEntries = await freezeAliases(env, from, to);
    const { alias_move_to: movingTo } = oldEntries.profile;
    if (movingTo && movingTo !== to) throw new Error(`${from} has an unfinished move to ${movingTo}`);
    await copyAccount(env, { from, to, dryRun, now, oldEntries, current }, report);
  }

  const move = { from, to, dryRun, oldEntries };
  await moveGlobalAliases(env, move, report);
  await moveSharedAliases(env, move, report);
  await moveOwnership(env, move, report);

  // Retire the old profile last, so an interrupted move can be resumed
  if (!dryRun && !resuming) {
    const moved = oldEntries.profile;
    await writeEntries(env, 'USER_PROFILES', from, {
      ...without(oldEntries, ['personal-alias:', 'joined-alias:', ...ALIAS_PREFIXES]),
      profile: { ...movedProfile(moved, from, to, null, now), user_id: from, balance_cents: 0,
        moved_balance_cents: moved.balance_cents || 0, migrated_from: undefined, migrated_to: to, deleted_at: now }
    });
  }
  report.resumed = resuming;
  return report;
}
