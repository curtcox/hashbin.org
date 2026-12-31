/**
 * Money lives in tally (the ledger shared with devicebasedauth.org, cronly.org and subetha.us;
 * ../tally). A user's spending on hashbin is metered in their UserProfile against a lease tally
 * grants on their hashbin allowance (`hold:<acct>:hashbin`) and settled in batches from the
 * profile's alarm. tally's client is vendored unmodified in src/vendor/tally/.
 *
 * The tally account is the user's linked devicebasedauth.org account (`profile.dba_link`): paying
 * needs a DBA identity (tally DECISIONS T10). Hashbin keeps cents; the meter takes micro-dollars
 * (× 10,000 at this boundary). UserProfile runs one request at a time (its profileQueue), so a
 * charge may call tally in the middle of a request without another request slipping in.
 */
import { createMeter, localMeter } from '../vendor/tally/index.js';
import { MICRO_PER_CENT } from '../utils/money.js';

const SERVICE = 'hashbin';
const DEFAULT_ORIGIN = 'https://tally.devicebasedauth.org';

/**
 * The tally account that pays for this profile: its linked DBA account, or null. In local mode
 * (no real money, LocalDev sign-in) an unlinked user pays from `local_<user_id>` in the local tally.
 */
export function tallyAccount(profile, env) {
  if (profile?.dba_link?.account) return profile.dba_link.account;
  if (env?.ENVIRONMENT !== 'local' || !profile?.user_id) return null;
  return profile.local_tally_account ?? `local_${profile.user_id}`;
}

/** Where a user adds money or allowance: tally's page for hashbin. */
export function topupUrl(env) {
  try {
    const url = new URL(env.TALLY_ORIGIN || DEFAULT_ORIGIN);
    if (url.username || url.password) return `${DEFAULT_ORIGIN}/?service=${SERVICE}`;
    return new URL(`/?service=${SERVICE}`, url).href;
  } catch { return `${DEFAULT_ORIGIN}/?service=${SERVICE}`; }
}

/** Where a signed-in user links devicebasedauth.org, which paying needs. */
const LINK_DBA_URL = '/dashboard/account#dba';

/**
 * How hashbin reaches tally: the TALLY service binding when there is one, else HTTPS to an
 * explicitly configured TALLY_ORIGIN (http to localhost only in local mode). Null when neither.
 */
export function tallyFetch(env) {
  if (env.TALLY?.fetch) return request => env.TALLY.fetch(request);
  if (!env.TALLY_ORIGIN) return null;
  try {
    const url = new URL(env.TALLY_ORIGIN);
    const local = env.ENVIRONMENT === 'local' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.username || url.password || (url.protocol !== 'https:' && !local)) return null;
  } catch { return null; }
  return request => fetch(request);
}

/**
 * The meter for a UserProfile's storage. Without a way to reach tally and a key (a deployment
 * before TALLY_KEY is set) every renewal is refused as unavailable: paid work fails closed.
 */
function tallyMeter(env, storage) {
  const send = tallyFetch(env);
  const local = localMeter({ storage });
  if (!send || !env.TALLY_KEY) {
    const unavailable = async (_acct, amount = 0) => ({ ok: false, code: 'ledger_unavailable', required_microdollars: amount });
    return {
      ...local, configured: false, ensure: unavailable, refresh: unavailable,
      authorize: async (acct, price) => { const r = await local.authorize(acct, price); return r.ok ? r : unavailable(acct, price); },
      flush: async () => ({ sent: 0, failed: 0, next_at: null }), nextFlushAt: async () => null
    };
  }
  return Object.assign(createMeter({ service: SERVICE, storage, ledger: { fetch: send, key: env.TALLY_KEY, origin: env.TALLY_ORIGIN || DEFAULT_ORIGIN } }), { configured: true });
}

/** The profile's meter (one per object). */
export const meterOf = owner => (owner.tallyMeter ||= tallyMeter(owner.env, owner.state.storage));

/**
 * The user's hashbin money as hashbin shows it: their allowance (tally's hold, less what is used
 * here and not settled yet), in whole cents (rounded down) and in micro-dollars.
 */
export async function funds(owner, profile, { refresh = false } = {}) {
  // A profile moved to another user id keeps nothing: its money goes with the account.
  const account = profile?.migrated_to ? null : tallyAccount(profile, owner.env);
  if (account) await carryLocalBalance(owner, profile, account);
  let state = account ? await meterOf(owner).state(account) : null;
  // An explicit balance read must also see allocations made since a still-valid lease.
  if (state && (refresh || !(state.expires_at > Date.now())) && (await meterOf(owner).refresh(account)).ok) state = await meterOf(owner).state(account);
  const micro = state ? state.allowance_microdollars : 0;
  return { account, balance_cents: Math.floor(micro / MICRO_PER_CENT), balance_microdollars: micro, topup_url: topupUrl(owner.env) };
}

/**
 * Local mode only: a balance kept in the profile from before hashbin moved onto tally (local data,
 * or a test's seed) is play money; it moves once into the local tally so it can still be spent.
 * In production the old balance stays where it is, for the owner's opening entry in tally.
 */
async function carryLocalBalance(owner, profile, account) {
  if (owner.env.ENVIRONMENT !== 'local' || !(profile.balance_cents > 0) || !tallyFetch(owner.env)) return;
  const storage = owner.state.storage;
  if (await storage.get('tally:carried')) return;
  const funded = await devFund(owner.env, account, profile.balance_cents, `carry-${profile.user_id}`);
  // A refusal leaves the balance for a later read to carry. Unreachable is an error: reporting the
  // meter's balance alone would show the user too little until tally answers.
  if (funded.status === 503) throw new Error(funded.error);
  if (!funded.ok) return;
  await storage.put('tally:carried', { account, cents: profile.balance_cents, at: Date.now() });
  await meterOf(owner).refresh?.(account);
}

/** The JSON body and status for a charge tally refused. `cents` may be a fraction of a cent. */
function refusal(env, result, cents) {
  if (result.code === 'dba_link_required') {
    return { status: 402, body: { error: 'dba_link_required', message: 'Link devicebasedauth.org to pay on hashbin; your money is kept by tally, shared with the other sites', required_cents: cents, link_url: LINK_DBA_URL, topup_url: topupUrl(env) } };
  }
  if (result.code === 'ledger_unavailable') {
    return { status: 503, body: { error: 'ledger_unavailable', message: 'Billing is temporarily unavailable; try again shortly', required_cents: cents, retry_after_seconds: 30 } };
  }
  const available = Math.floor((result.available_microdollars || 0) / MICRO_PER_CENT);
  // 400, as hashbin has always answered a short balance; the body now says where to add money.
  return { status: 400, body: { error: 'insufficient_balance', message: 'Insufficient balance for this transaction', balance_cents: available, required_cents: cents,
    shortfall_cents: Math.max(cents - available, 0), required_microdollars: Math.round(cents * MICRO_PER_CENT), topup_url: topupUrl(env) } };
}

/**
 * Charges `cents` to the profile's tally account, renewing the lease from tally if needed.
 * Returns `{ ok: true, balance_before_cents, balance_after_cents }` or `{ ok: false, status, body }`.
 */
export async function spend(owner, profile, cents, account = tallyAccount(profile, owner.env)) {
  return spendMicrodollars(owner, profile, cents * MICRO_PER_CENT, account);
}

/** As spend, for an amount in whole micro-dollars (PRINCIPLES.md §4.1.1). */
export async function spendMicrodollars(owner, profile, microdollars, account = tallyAccount(profile, owner.env)) {
  const cents = microdollars / MICRO_PER_CENT;
  if (!account) return { ok: false, ...refusal(owner.env, { code: 'dba_link_required' }, cents) };
  const before = await funds(owner, profile);
  const result = await meterOf(owner).authorize(account, microdollars);
  if (!result.ok) return { ok: false, ...refusal(owner.env, result, cents) };
  await scheduleSettlement(owner, result.flush_at);
  const after = await funds(owner, profile);
  return { ok: true, balance_before_cents: before.balance_cents, balance_after_cents: after.balance_cents, balance_after_microdollars: after.balance_microdollars };
}

/**
 * Gives `cents` back to the profile's tally account (an undone charge, a returned alias offer, an
 * alias sale's proceeds): first from what is used here and not settled yet, the rest by tally's
 * service credit (from hashbin's revenue to the user's tally balance), keyed by `key` so a retry
 * credits once. With `sale`, nothing comes from the local use (it is the buyer's money), and tally
 * puts the credit in the hashbin allowance as spend-only: the terms say sale money is never paid out.
 * Returns `{ ok: true, ... }` or `{ ok: false, status, body }` to retry later.
 */
export async function give(owner, profile, cents, key, reason, { sale = false } = {}) {
  const account = tallyAccount(profile, owner.env);
  if (!account) return { ok: false, status: 409, body: { error: 'dba_link_required', message: 'This account has no devicebasedauth.org link to pay back to' } };
  const meter = meterOf(owner);
  const micro = Math.round(cents * MICRO_PER_CENT); // cents may be a fraction from µ$ charges
  const refunded = sale ? { refunded_microdollars: 0, remainder_microdollars: micro } : await meter.refund(account, micro);
  if (refunded.remainder_microdollars > 0) {
    const credited = await serviceCredit(owner.env, account, refunded.remainder_microdollars, key || `hashbin-credit-${crypto.randomUUID()}`, reason, sale);
    if (!credited.ok) {
      // Put back what was refunded locally so a retry starts from the same place.
      if (refunded.refunded_microdollars > 0) await meter.authorize(account, refunded.refunded_microdollars);
      return { ok: false, status: 503, body: { error: 'ledger_unavailable', message: 'Could not return the money yet; try again shortly' } };
    }
  }
  return { ok: true, refunded_locally_cents: refunded.refunded_microdollars / MICRO_PER_CENT, credited_cents: refunded.remainder_microdollars / MICRO_PER_CENT };
}

/** tally's service credit: hashbin's revenue to `account`'s tally balance, or to spend here only. */
async function serviceCredit(env, account, amount, key, reason = 'hashbin credit', spendOnly = false) {
  const send = tallyFetch(env);
  if (!send || !env.TALLY_KEY) return { ok: false };
  try {
    const response = await send(new Request(`${env.TALLY_ORIGIN || DEFAULT_ORIGIN}/v1/service/credits`, {
      method: 'POST', headers: { Authorization: `Service ${env.TALLY_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': String(key).slice(0, 200) },
      body: JSON.stringify({ account, amount_microdollars: amount, reason: String(reason).slice(0, 200),
        ...(spendOnly ? { into: 'allowance', spend_only: true } : {}) })
    }));
    return { ok: response.ok };
  } catch { return { ok: false }; }
}

/**
 * Settles everything this profile has used and not settled yet, so hashbin's revenue holds it
 * (an alias purchase, whose proceeds go straight to the seller by service credit).
 */
export async function settleNow(owner, profile) {
  const account = tallyAccount(profile, owner.env);
  if (account) await meterOf(owner).flush(account, { all: true });
}

/** Settle before copying an account: a fresh meter must not see unbooked use as spendable. */
export async function settleForMove(owner) {
  const states = await owner.state.storage.list({ prefix: 'tally:a:' });
  const pending = await owner.state.storage.list({ prefix: 'tally:s:' });
  if (!states.size && !pending.size) return true;
  const meter = meterOf(owner);
  if (!meter.configured || (await meter.flush(undefined, { all: true })).failed) return false;
  if ((await owner.state.storage.list({ prefix: 'tally:s:' })).size) return false;
  return [...(await owner.state.storage.list({ prefix: 'tally:a:' })).values()]
    .every(state => state.consumed === 0 && state.inflight === 0 && state.reserved === 0);
}

/** Wakes the profile's alarm in time to settle (the alarm calls `settleDue`). */
async function scheduleSettlement(owner, at) {
  if (!Number.isFinite(at)) return;
  const pending = await owner.state.storage.getAlarm();
  if (pending === null || pending > at) await owner.state.storage.setAlarm(at);
}

/** For the alarm: settles what is due and says when to come back (or null). */
export async function settleDue(owner) {
  const meter = meterOf(owner);
  const { next_at } = await meter.flush();
  return next_at ?? null;
}

/**
 * Local development only: adds `cents` to the account's money in a local tally and moves it into
 * the hashbin allowance, as a top-up would. tally refuses these routes outside local mode.
 */
export async function devFund(env, account, cents, key) {
  const send = tallyFetch(env);
  if (!send) return { ok: false, status: 503, error: 'No local tally is configured (TALLY_ORIGIN)' };
  const origin = env.TALLY_ORIGIN || DEFAULT_ORIGIN;
  const amount = cents * MICRO_PER_CENT;
  for (const [path, body, suffix] of [['/v1/dev/topups', { credit_microdollars: amount }, 'topup'], [`/v1/allowances/${SERVICE}`, { amount_microdollars: amount }, 'allowance']]) {
    let response;
    try {
      response = await send(new Request(`${origin}${path}`, { method: 'POST', headers: { Authorization: `LocalDev ${account}`, 'Content-Type': 'application/json', 'Idempotency-Key': `hashbin-dev-${suffix}-${key}` }, body: JSON.stringify(body) }));
    } catch { return { ok: false, status: 503, error: `No local tally answers at ${origin} (docs/local-development.md)` }; }
    if (!response.ok) return { ok: false, status: 502, error: `Local tally refused ${path} (${response.status})` };
  }
  return { ok: true };
}
