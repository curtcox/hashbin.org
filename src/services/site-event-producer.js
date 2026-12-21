// HashBin site events (devicebasedauth.org B11 J7, its spec/site-events.md): the owner's consent
// as DBA last notified it, a 1¢ fee and staged event when an upload is recorded, and bounded
// delivery from the profile's alarm through a short-lived subetha publish token from DBA.
import { dbaIssuer } from '../auth/dba.js';
import { signHashbinEvent, siteEventSigningReady } from './site-events.js';
import { getContentMetadata } from './content-deletion.js';
import { PRICE_MICRODOLLARS } from '../pricing/skus.js';
import { MICRO_PER_CENT, microdollarsToCents } from '../utils/money.js';

const CONSENT = 'site-events';
export const SITE_EVENT_OUTBOX = 'evout:';
/** Owner-approved 2026-11-30: HashBin's smallest ledger unit, well above the worst-case cost. */
// The generated price in µ$ (src/pricing/skus.js).
export const SITE_EVENT_PRICE_MICRODOLLARS = PRICE_MICRODOLLARS.site_event;
export const SITE_EVENT_ATTEMPTS = 2;
const RETRY_MS = 60000;
const MAX_PENDING = 50;
const TYPES = new Set(['content.published', 'content.expiring', 'alias.expiring', 'balance.low', 'balance.deposited', 'account.link_removed']);
/**
 * Account events (HashBin has no account freeze, so never account.frozen). After one is published
 * HashBin also shows it to DBA (an event receipt), so the joined view refreshes its cached summary.
 */
const ACCOUNT_TYPES = new Set(['balance.low', 'balance.deposited', 'account.link_removed']);
/** balance.low fires when the balance falls below $1, once per descent. */
export const LOW_BALANCE_CENTS = 100;
export const EXPIRING_BEFORE_MS = 7 * 86400000;
const REMINDERS = 'evexp:';
const MAX_REMINDERS = 1000;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** subetha.us, or in local development a loopback LOCAL_SUBETHA_ORIGIN (DBA's joined four-Worker stack). */
export function subethaOrigin(env) {
  if (env.ENVIRONMENT !== 'local' || !env.LOCAL_SUBETHA_ORIGIN) return 'https://subetha.us';
  const url = new URL(env.LOCAL_SUBETHA_ORIGIN);
  if (url.protocol !== 'http:' || !LOOPBACK.has(url.hostname) || url.pathname !== '/' || url.username || url.password) throw new Error('LOCAL_SUBETHA_ORIGIN must be a loopback http origin');
  return url.origin;
}
const TOPIC = /^(?:@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[A-Za-z0-9_-]{1,64}|t_[a-z2-7]{26})$/;

/**
 * Apply DBA's `events.consent` to this profile when it is linked to that DBA account. The newest
 * version wins; a token refusal clears the types and keeps the version for DBA's next change.
 */
export async function recordConsent(object, { dba_account: dbaAccount, types, version, refused = false }) {
  const profile = await object.state.storage.get('profile');
  if (!profile || profile.dba_link?.account !== dbaAccount) return { applied: false };
  const current = await object.state.storage.get(CONSENT);
  if (refused) {
    if (current?.types?.length) await object.state.storage.put(CONSENT, { ...current, types: [] });
    return { applied: !!current?.types?.length };
  }
  if (!Number.isSafeInteger(version) || (current && current.version >= version)) return { applied: false };
  await object.state.storage.put(CONSENT, { types: (types || []).filter(type => TYPES.has(type)), version });
  return { applied: true };
}

/** Consented types, for the account page. */
export async function consentedTypes(object) {
  return (await object.state.storage.get(CONSENT))?.types || [];
}

/**
 * Charge 1¢ (idempotent on the event id) and stage one event when the owner consented to its type,
 * the deployment can sign and ask DBA, fewer than 50 are pending and the balance covers it.
 * `dbaAccount` defaults to the current link; unlinking passes the account it leaves.
 */
export async function stageSiteEvent(object, { type, jti, data, dbaAccount }) {
  const env = object.env;
  const profile = await object.state.storage.get('profile');
  const consent = await object.state.storage.get(CONSENT);
  const target = dbaAccount || profile?.dba_link?.account;
  if (!consent?.types?.includes(type) || !target || !profile || profile.deleted_at || !env.DBA_EVENTS_KEY || !siteEventSigningReady(env)) return null;
  if ((await object.state.storage.list({ prefix: SITE_EVENT_OUTBOX, limit: MAX_PENDING })).size >= MAX_PENDING) return null;
  if (await object.state.storage.get(`${SITE_EVENT_OUTBOX}${jti}`)) return null;
  const debit = await object.debitBalance({ amount_microdollars: SITE_EVENT_PRICE_MICRODOLLARS, request_id: `site-event:${jti}`, request_created_at: Date.now(),
    ...(dbaAccount ? { pay_from: dbaAccount } : {}) });
  if (!debit.ok) return null;
  const paid = await debit.json();
  const message = { dba_account: target, user_id: profile.user_id, type, jti, attempts: 0, next_at: Date.now(), receipt: ACCOUNT_TYPES.has(type),
    data: { ...data, charged_microdollars: SITE_EVENT_PRICE_MICRODOLLARS },
    payment: { balance_before_cents: paid.balance_before_cents, balance_after_cents: paid.balance_after_cents, recorded: false } };
  await object.state.storage.put(`${SITE_EVENT_OUTBOX}${jti}`, message);
  const alarm = await object.state.storage.getAlarm();
  if (alarm === null || alarm > Date.now() + 1000) await object.state.storage.setAlarm(Date.now() + 1000);
  return message;
}

/** After an upload is recorded: content.published, and a content.expiring reminder when consented. */
export async function stageContentPublished(object, upload) {
  const jti = `upload_${(upload.payment_id || crypto.randomUUID()).replace(/[^A-Za-z0-9]/g, '')}`;
  const staged = await stageSiteEvent(object, { type: 'content.published', jti, data: { cid: upload.content_hash, size_bytes: upload.size_bytes, ...(upload.alias ? { alias: upload.alias } : {}) } });
  await rememberExpiry(object, upload.content_hash);
  return staged;
}

/**
 * Balance edges after a balance change: a debit across $1 sends balance.low. Event fees never send
 * another event. Deposits happen at tally now, so hashbin no longer sends balance.deposited.
 */
export async function stageBalanceEvents(object, data, direction, result) {
  if (String(data.request_id || '').startsWith('site-event:')) return;
  if (direction === 'debit' && result.balance_before_cents >= LOW_BALANCE_CENTS && result.balance_after_cents < LOW_BALANCE_CENTS) {
    await stageSiteEvent(object, { type: 'balance.low', jti: `low_${data.request_id ? String(data.request_id).replace(/[^A-Za-z0-9]/g, '').slice(0, 100) : crypto.randomUUID().replace(/-/g, '')}`,
      data: { balance_microdollars: Math.max(0, result.balance_after_cents * MICRO_PER_CENT - SITE_EVENT_PRICE_MICRODOLLARS), threshold_microdollars: LOW_BALANCE_CENTS * MICRO_PER_CENT } });
  }
}

/** The DBA account this profile stops speaking for hears it once, if it consented. */
export async function stageLinkRemoved(object, link) {
  if (!link?.account) return null;
  return stageSiteEvent(object, { type: 'account.link_removed', dbaAccount: link.account, jti: `unlink_${String(link.linked_at || '').replace(/[^0-9]/g, '')}`, data: {} });
}

/** An alias the owner may lose within seven days (not renewing, or its renewal failing). */
export async function stageAliasExpiring(object, { name, paid_through: paidThrough, personal = false }) {
  return stageSiteEvent(object, { type: 'alias.expiring', jti: `alias_${String(name).replace(/[^A-Za-z0-9]/g, '').slice(0, 60)}_${Date.parse(paidThrough)}`,
    data: { alias: String(name).slice(0, 100), personal, paid_through: paidThrough } });
}

/**
 * Remember an upload's expiry while content.expiring is consented (at most 1,000 per account), so
 * the profile alarm can warn seven days before. The row is checked against metadata when due.
 */
async function rememberExpiry(object, cid) {
  const storage = object.state.storage;
  if (!(await storage.get(CONSENT))?.types?.includes('content.expiring') || !object.env.DBA_EVENTS_KEY) return;
  if ((await storage.list({ prefix: REMINDERS, limit: MAX_REMINDERS })).size >= MAX_REMINDERS) return;
  const metadata = await getContentMetadata(object.env, cid).catch(() => null);
  const expiry = Date.parse(metadata?.expires_at || '');
  if (!Number.isFinite(expiry)) return;
  await storage.put(`${REMINDERS}${cid}`, { cid, expires_at: metadata.expires_at, due: expiry - EXPIRING_BEFORE_MS });
}

/** Stage due content.expiring warnings (ten per alarm); extensions reschedule, deletions drop. */
async function remindExpiring(object) {
  const storage = object.state.storage, now = Date.now();
  let next = null, done = 0;
  for (const [key, reminder] of await storage.list({ prefix: REMINDERS, limit: MAX_REMINDERS })) {
    if (reminder.due > now || done >= 10) { if (reminder.due > now) next = Math.min(next ?? Infinity, reminder.due); else next = now + 1000; continue; }
    done++;
    const metadata = await getContentMetadata(object.env, reminder.cid).catch(() => undefined);
    if (metadata === undefined) { next = Math.min(next ?? Infinity, now + 60000); continue; }
    const expiry = Date.parse(metadata?.expires_at || '');
    if (!Number.isFinite(expiry) || expiry <= now) { await storage.delete(key); continue; }
    if (expiry - EXPIRING_BEFORE_MS > now) { await storage.put(key, { ...reminder, expires_at: metadata.expires_at, due: expiry - EXPIRING_BEFORE_MS }); next = Math.min(next ?? Infinity, expiry - EXPIRING_BEFORE_MS); continue; }
    await storage.delete(key);
    await stageSiteEvent(object, { type: 'content.expiring', jti: `expiring_${reminder.cid.replace(/[^A-Za-z0-9]/g, '').slice(0, 80)}_${expiry}`, data: { cid: reminder.cid, expires_at: metadata.expires_at } });
  }
  return next;
}

async function eventToken(env, dbaAccount) {
  const response = await (env.DBA_FETCH || fetch)(`${dbaIssuer(env)}/api/v1/joined/event-token`, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(3000),
    headers: { Authorization: `ApiKey ${env.DBA_EVENTS_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ account: dbaAccount, source: 'hashbin.org' })
  });
  const body = await response.json().catch(() => ({}));
  if (response.ok && typeof body.token === 'string' && typeof body.topic === 'string' && TOPIC.test(body.topic) && Array.isArray(body.types)) return body;
  if (['events_paused', 'source_not_allowed'].includes(body.code)) return { refused: true };
  throw new Error('event token unavailable');
}

/** Best effort: the receipt only refreshes DBA's 60-second cache sooner; never retried. */
async function sendReceipt(env, event) {
  try {
    const response = await (env.DBA_FETCH || fetch)(`${dbaIssuer(env)}/api/v1/joined/event-receipt`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(3000),
      headers: { Authorization: `ApiKey ${env.DBA_EVENTS_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ event })
    });
    await response.body?.cancel();
  } catch { /* the cache expires within a minute anyway */ }
}

/** One attempt for one staged event. Returns 'done' or 'retry'. Never logs tokens or events. */
async function attempt(object, message) {
  const env = object.env;
  if (!message.payment.recorded && env.PAYMENT_RECORDS && message.user_id) {
    // The fee appears in balance history once, whatever happens to delivery.
    await env.PAYMENT_RECORDS.get(env.PAYMENT_RECORDS.idFromName(message.user_id)).fetch(new Request('http://internal/transaction', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ transaction_id: `site-event:${message.jti}`, type: 'site_event', user_id: message.user_id, amount_cents: -microdollarsToCents(SITE_EVENT_PRICE_MICRODOLLARS), amount_microdollars: -SITE_EVENT_PRICE_MICRODOLLARS,
        balance_before_cents: message.payment.balance_before_cents, balance_after_cents: message.payment.balance_after_cents, cid: message.data.cid })
    }));
    message.payment.recorded = true;
  }
  const grant = await eventToken(env, message.dba_account);
  if (grant.refused) { await recordConsent(object, { dba_account: message.dba_account, refused: true }); return 'done'; }
  if (!grant.types.includes(message.type)) return 'done';
  const event = await signHashbinEvent(env, { acct: message.dba_account, jti: message.jti, type: message.type, data: message.data });
  const response = await (env.SUBETHA_FETCH || fetch)(`${subethaOrigin(env)}/${grant.topic}`, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(3000),
    headers: { Authorization: `Bearer ${grant.token}`, 'Content-Type': 'application/jwt', 'Idempotency-Key': message.jti }, body: event
  });
  await response.body?.cancel();
  if (response.ok && message.receipt) await sendReceipt(env, event);
  // A 4xx (subetha balance, budget, topic) will not improve in a minute; 429 and 5xx may.
  return response.ok || (response.status >= 400 && response.status < 500 && response.status !== 429) ? 'done' : 'retry';
}

/** Deliver due staged events (at most 10 per alarm). Returns the next due time, or null. */
export async function deliverSiteEvents(object) {
  let next = await remindExpiring(object);
  const now = Date.now();
  for (const [key, message] of await object.state.storage.list({ prefix: SITE_EVENT_OUTBOX, limit: 10 })) {
    if (message.next_at > now) { next = Math.min(next ?? Infinity, message.next_at); continue; }
    let outcome;
    try { outcome = await attempt(object, message); } catch { outcome = 'retry'; }
    if (outcome === 'done' || message.attempts + 1 >= SITE_EVENT_ATTEMPTS) { await object.state.storage.delete(key); continue; }
    const retry = { ...message, attempts: message.attempts + 1, next_at: now + RETRY_MS };
    await object.state.storage.put(key, retry); next = Math.min(next ?? Infinity, retry.next_at);
  }
  if ((await object.state.storage.list({ prefix: SITE_EVENT_OUTBOX, limit: 11 })).size > 10) next = Math.min(next ?? Infinity, now + 1000);
  return next;
}
