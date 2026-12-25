import { downloadBudget, downloadIdentityValid, identityKey, UC_PER_CENT as UC, validDownloadCaps } from '../utils/download-budget.js';
import { findSpender, recordSpend, rollSpend, spendRoomCents } from '../utils/credential-spend.js';
import { readDownloadLease, downloadLeaseEntries } from './download-leases.js';
import { pushDownloadOutbox as outbox, stageDownloadOutbox, hasDownloadOutbox } from './download-outbox.js';
import { checkStoredDbaSpender } from './dba-spend-check.js';
import { recordFundedContent, listFundedContent } from './funded-content.js';
import { funds, give, spend } from './tally.js';
import { IDENTIFIED_DOWNLOAD_UC, MIN_LEASE_CHARGE_UC } from '../utils/cost-policy.js';
export { flushDownloadOutbox } from './download-outbox.js';

// Identities that are a credential with its own monthly spending limit (credential-spend.js)
const DELEGATED = new Set(['key', 'oauth', 'dba']);
/**
 * Moves whole cents between the user's money in tally and the download float: a positive amount
 * is charged (download_spend), a negative one given back (download_refund). False if tally
 * refused or could not be reached, and then nothing moved.
 */
async function moneyMovement(owner, profile, amount, type) {
  const moved = amount > 0 ? await spend(owner, profile, amount)
    : await give(owner, profile, -amount, `download-refund-${profile.user_id}-${crypto.randomUUID()}`, 'download_refund');
  if (!moved.ok) return false;
  const before = moved.balance_before_cents ?? null; const after = moved.balance_after_cents ?? null;
  profile.total_spent_cents = (profile.total_spent_cents || 0) + amount;
  outbox(profile, { transaction: { transaction_id: crypto.randomUUID(), user_id: profile.user_id, type,
    amount_cents: amount, balance_before_cents: before, balance_after_cents: after } });
  return true;
}
async function rollover(owner, profile, b, now) {
  const day = now.toISOString().slice(0, 10), month = day.slice(0, 7);
  if (month !== b.spend.month) {
    // Money moves in whole cents. Preserve the sub-cent remainder as spending credit; a refund
    // tally cannot take now stays in the float for the next rollover.
    const refund = Math.floor(b.float_uc / UC);
    if (refund && await moneyMovement(owner, profile, -refund, 'download_refund')) b.float_uc -= refund * UC;
    b.spend.month = month;
    b.spend.account.month_uc = 0;
    for (const usage of Object.values(b.spend.keys)) usage.month_uc = 0;
  }
  if (day !== b.spend.day) {
    b.spend.day = day; b.spend.account.day_uc = 0;
    for (const usage of Object.values(b.spend.keys)) usage.day_uc = 0;
  }
}
async function returnLease(owner, profile, b, identity, data, writes, now) {
  if (!data.lease_id) return;
  const lease = await readDownloadLease(owner.state.storage, b, writes, data.lease_id, now.getTime());
  if (!lease || lease.returned_at || lease.identity !== identityKey(identity)) return;
  if (!Number.isSafeInteger(data.unused_uc) || data.unused_uc < 0 || data.unused_uc > lease.lease_uc) throw new Error('Invalid lease return');
  // Retain the receipt for the same retry window as outstanding leases. Removing
  // it would let a delayed allocation retry charge for this lease again.
  lease.returned_at = new Date().toISOString();
  writes.set(data.lease_id, lease);
  delete b.leases[data.lease_id]; // Migrate legacy receipts on access.
  // A lease keeps at least its minimum charge (cost-policy.js); leases from before it refund all unused.
  const charged = lease.charge_uc ?? lease.lease_uc, kept = Math.max(lease.lease_uc - data.unused_uc, lease.min_uc ?? 0);
  const amount = Math.max(0, charged - kept);
  b.float_uc += amount;
  for (const usage of [b.spend.account, lease.k && b.spend.keys[lease.k]].filter(Boolean)) {
    if (b.spend.day === lease.day) usage.day_uc -= amount;
    if (b.spend.month === lease.month) usage.month_uc -= amount;
  }
  const credential = DELEGATED.has(lease.kind) && findSpender(profile, { kind: lease.kind, id: lease.k });
  if (credential && b.spend.month === lease.month && credential.spend_reset === (lease.spend_reset ?? lease.grant_reset)) recordSpend(credential, -amount / UC);
  if (amount) outbox(profile, { revenue_cents: -amount / UC, period: lease.month });
}

async function saveDownloadBudget(owner, profile, now, writes) {
  profile.updated_at = now.toISOString();
  const entries = { profile, ...downloadLeaseEntries(writes) };
  stageDownloadOutbox(profile, entries);
  // The balance, float, caps, lease and durable accounting outbox commit together.
  const nextMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const alarmAt = hasDownloadOutbox(profile) ? Math.min(Date.now() + 1000, nextMonth) : nextMonth;
  const pendingAlarm = await owner.state.storage.getAlarm?.();
  // Frequent checks and leases must not keep pushing an undelivered outbox
  // into the future. Preserve an earlier retry or monthly rollover alarm.
  if (pendingAlarm == null || pendingAlarm > alarmAt) await owner.state.storage.setAlarm?.(alarmAt);
  await owner.state.storage.put(entries);
}

const refuse = (error, status = 400) => Response.json({ error }, { status });

/** One request against a profile's download budget. `reply` saves the profile, then answers. */
class BudgetRequest {
  constructor(owner, profile, data, now) {
    Object.assign(this, { owner, profile, data, now, budget: downloadBudget(profile, now), writes: new Map(), debited: 0 });
  }

  async reply(body, status = 200) {
    try { await saveDownloadBudget(this.owner, this.profile, this.now, this.writes); }
    catch (error) {
      // The charge reached the meter before this save failed: give it back, so nothing is spent.
      if (this.debited) await give(this.owner, this.profile, this.debited, null, 'download_spend undone');
      throw error;
    }
    return Response.json(body, { status });
  }

  /** Refusals are saved too: the month's refund may already have been paid when one is given. */
  refuse(error, status = 400) { return this.reply({ error }, status); }
}

async function showBudget(call) {
  const { budget: b } = call;
  return call.reply({ account: b.account, keys: b.keys, spend: b.spend, float_uc: b.float_uc, balance_cents: (await funds(call.owner, call.profile)).balance_cents });
}

function setBudget(call) {
  if (!validDownloadCaps(call.data.account)) return call.refuse('Invalid caps');
  call.budget.account = call.data.account;
  return showBudget(call);
}

function setKeyBudget(call) {
  const { profile, data, budget } = call;
  const collection = data.kind === 'oauth' ? profile.oauth_grants : data.kind === 'dba' ? profile.dba_credentials : profile.api_keys;
  if (!collection?.some(k => (k.key_id || k.grant_id || k.credential_id) === data.key_id && !k.revoked_at)) return call.refuse('Key or grant not found', 404);
  if (!validDownloadCaps(data.caps)) return call.refuse('Invalid caps');
  if (data.caps === null) delete budget.keys[data.key_id]; else budget.keys[data.key_id] = data.caps;
  return call.reply({ caps: data.caps });
}

function listSessions(call) {
  return call.reply({ sessions: Object.entries(call.budget.sessions).map(([session_id, s]) => ({ session_id, ...s })) });
}

function openSession(call) {
  const { sessions } = call.budget, now = call.now.getTime();
  for (const [id, s] of Object.entries(sessions)) {
    if (s.revoked_at || s.expires_at <= now || (!s.active && s.handshake_expires_at <= now)) delete sessions[id];
  }
  if (Object.keys(sessions).length >= 100) return call.refuse('Revoke an existing session first');
  const sid = crypto.randomUUID();
  sessions[sid] = { created_at: call.now.toISOString(), revoked_at: null, active: false, expires_at: now + 30 * 86400000, handshake_expires_at: now + 60000 };
  return call.reply({ sid });
}

function revokeSession(call) {
  const { sessions } = call.budget;
  if (!Object.hasOwn(sessions, call.data.sid)) return call.refuse('Session not found', 404);
  sessions[call.data.sid].revoked_at = call.now.toISOString();
  return call.reply({ revoked: true });
}

function activateSession(call) {
  const { sessions } = call.budget;
  const s = Object.hasOwn(sessions, call.data.sid) ? sessions[call.data.sid] : null;
  if (!s || s.revoked_at || s.active || s.handshake_expires_at <= call.now.getTime()) return call.refuse('Invalid handshake', 401);
  s.active = true;
  return call.reply({ expires_at: s.expires_at });
}

/** The answer that refuses a lease before any money is looked at, or null. */
async function leaseRefusal(call) {
  const { owner, profile, data, now } = call;
  // A returned remainder is independent of eligibility for a replacement.
  // Commit it even when revocation or the hard stop rejects that replacement.
  if (owner.env.COST_SAFETY_HARD_STOP === 'true') return call.reply({ funded: false, reason: 'hard_stop' }, 503);
  // A DBA credential may have been revoked at DBA since it signed this URL
  if (data.identity?.kind === 'dba' && !await checkStoredDbaSpender(owner.env, profile, { kind: 'dba', id: data.identity.k })) {
    return call.reply({ funded: false, reason: 'dba_unavailable' }, 503);
  }
  if (!downloadIdentityValid(profile, data.identity, now.getTime(), typeof data.cid === 'string' ? data.cid : undefined)) return call.reply({ funded: false, reason: 'invalid_identity' }, 401);
  if (!Number.isSafeInteger(data.price_uc) || data.price_uc < IDENTIFIED_DOWNLOAD_UC || !Number.isInteger(data.requests) || data.requests < 1 || data.requests > 250 ||
    typeof data.request_id !== 'string' || !data.request_id.length || data.request_id.length > 100) return call.reply({ error: 'Invalid lease' }, 400);
  return null;
}

/** The answer to a request whose lease was already made (a retry must not debit twice), or null. */
async function priorLease(call) {
  const { owner, data, budget, writes, now } = call;
  const prior = await readDownloadLease(owner.state.storage, budget, writes, data.request_id, now.getTime());
  if (!prior) return null;
  if (prior.identity !== identityKey(data.identity) ||
    (prior.price_uc !== undefined && (prior.price_uc !== data.price_uc || prior.requests !== data.requests))) {
    return call.reply({ error: 'Lease request mismatch' }, 400);
  }
  if (prior.returned_at) return call.reply({ funded: false, reason: 'returned' });
  return call.reply({ ...prior, lease_id: data.request_id, funded: true });
}

/** What the identity may still spend, under its balance, download caps and credential limit. */
async function leaseRoom(call, usage, credential) {
  const { owner, profile, budget: b, now, data: { identity } } = call;
  let room = (await funds(owner, profile)).balance_cents * UC + b.float_uc;
  // Keys and grants need their own download caps; a DBA credential has them only if set
  // (its grant's spend cap and the account caps bound it either way).
  const ownCaps = identity.k && (identity.kind !== 'dba' || b.keys[identity.k]);
  for (const [caps, used] of [[b.account, b.spend.account], ...(ownCaps ? [[b.keys[identity.k], usage]] : [])]) {
    room = Math.min(room, caps ? caps.daily_cap_cents * UC - used.day_uc : 0, caps ? caps.monthly_cap_cents * UC - used.month_uc : 0);
  }
  // The key or grant's own monthly spending limit applies on top of download caps
  if (credential) {
    rollSpend(credential, now, owner.nextMonthlyReset(now));
    const credentialRoom = spendRoomCents(credential);
    if (credentialRoom !== Infinity) room = Math.min(room, Math.floor(credentialRoom * UC + 0.0001));
  }
  return room;
}

/** Record a lease's charge against the account, the identity and its credential. */
function countLeaseCharge(call, charge, usage, credential) {
  const { owner, profile, budget: b } = call;
  b.float_uc -= charge;
  for (const used of [b.spend.account, usage].filter(Boolean)) { used.day_uc += charge; used.month_uc += charge; }
  if (!credential) return;
  const before = credential.spend_used_cents || 0;
  recordSpend(credential, charge / UC);
  const limit = credential.caveats?.monthly_spend_limit_cents;
  if (credential.grant_id && limit && before < limit * 0.8 && credential.spend_used_cents >= limit * 0.8) {
    owner.securityEvent(profile, 'grant_spend_80_percent', credential.grant_id);
  }
}

/** Fund a lease of downloads, or with `checkOnly` say whether one would be funded. */
async function lease(call, checkOnly = false) {
  const answered = await leaseRefusal(call) || await priorLease(call);
  if (answered) return answered;
  const { owner, profile, budget: b, data, now } = call, { identity, price_uc: price, requests } = data;
  const usage = identity.k ? (b.spend.keys[identity.k] ||= { day_uc: 0, month_uc: 0 }) : null;
  const credential = DELEGATED.has(identity.kind) && findSpender(profile, { kind: identity.kind, id: identity.k }, now);
  const room = await leaseRoom(call, usage, credential);
  const amount = Math.floor(Math.min(room, price * requests) / price) * price;
  // The lease's request budget stays `amount`; what it charges is at least the minimum lease charge.
  const charge = Math.max(amount, MIN_LEASE_CHARGE_UC);
  if (amount < price || charge > room) return call.reply({ funded: false, reason: 'exhausted' });
  if (checkOnly) return call.reply({ funded: true, expires_at: now.getTime() + 60000 });
  const debit = Math.max(0, Math.ceil((charge - b.float_uc) / UC));
  if (debit && !await moneyMovement(owner, profile, debit, 'download_spend')) return call.reply({ funded: false, reason: 'exhausted' });
  if (debit) { b.float_uc += debit * UC; call.debited = debit; }
  countLeaseCharge(call, charge, usage, credential);
  // Keep old leases long enough for delayed returns; evicted isolates remain spent.
  for (const [id, l] of Object.entries(b.leases)) if (l.expires_at < now.getTime() - 86400000) delete b.leases[id];
  const expires_at = Math.min(now.getTime() + 60000, Date.parse(`${b.spend.day}T00:00:00Z`) + 86400000,
    identity.exp ? identity.exp * 1000 : Infinity);
  call.writes.set(data.request_id, { identity: identityKey(identity), kind: identity.kind, k: identity.k, spend_reset: credential?.spend_reset,
    price_uc: price, requests, lease_uc: amount, charge_uc: charge, min_uc: MIN_LEASE_CHARGE_UC,
    expires_at, day: b.spend.day, month: b.spend.month });
  outbox(profile, { revenue_cents: charge / UC });
  return call.reply({ funded: true, lease_id: data.request_id, lease_uc: amount, expires_at });
}

const BUDGET_ROUTES = new Map([
  ['GET /download/budget', showBudget],
  ['PUT /download/budget', setBudget],
  ['PUT /download/key-budget', setKeyBudget],
  ['GET /download/sessions', listSessions],
  ['POST /download/sessions', openSession],
  ['DELETE /download/sessions', revokeSession],
  ['POST /download/session/activate', activateSession],
  ['POST /download/return', call => call.reply({ returned: true })],
  ['POST /download/lease', call => lease(call)],
  ['POST /download/check', call => lease(call, true)],
]);

export async function handleDownloadBudget(owner, request) {
  const url = new URL(request.url), path = url.pathname, method = request.method;
  if (path === '/download/funded-content' && method === 'GET') return Response.json({ items: await listFundedContent(owner.state.storage, url.searchParams.get('cid')) });
  const profile = await owner.state.storage.get('profile');
  if (!profile || profile.deleted_at) return refuse('Profile not found', 404);
  const route = BUDGET_ROUTES.get(`${method} ${path}`);
  if (!route) return refuse('Not found', 404);
  const now = new Date();
  const data = method === 'GET' ? {} : await request.json();
  const call = new BudgetRequest(owner, profile, data, now);
  // Returns from the previous UTC window must be reconciled before rolling it over.
  if (path === '/download/lease' || path === '/download/return') {
    await returnLease(owner, profile, call.budget, data.identity, data, call.writes, now);
    // Which files the returned lease served (S23); a failure never refuses the lease.
    try { await recordFundedContent(owner.state.storage, data.cids, now); } catch (error) { console.warn('Funded content index skipped', error.message); }
  }
  await rollover(owner, profile, call.budget, now);
  return route(call);
}
