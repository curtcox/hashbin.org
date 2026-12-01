// HashBin site events (devicebasedauth.org B11 J7, its spec/site-events.md): the owner's consent
// as DBA last notified it, a 1¢ fee and staged event when an upload is recorded, and bounded
// delivery from the profile's alarm through a short-lived subetha publish token from DBA.
import { dbaIssuer } from '../auth/dba.js';
import { signHashbinEvent, siteEventSigningReady } from './site-events.js';

const CONSENT = 'site-events';
export const SITE_EVENT_OUTBOX = 'evout:';
/** Owner-approved 2026-11-30: HashBin's smallest ledger unit, well above the worst-case cost. */
export const SITE_EVENT_PRICE_CENTS = 1;
export const SITE_EVENT_ATTEMPTS = 2;
const RETRY_MS = 60000;
const MAX_PENDING = 50;
const TYPES = new Set(['content.published']);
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
 * After an upload is recorded: charge 1¢ (idempotent on the event id) and stage the event when
 * the owner consented, the deployment can sign and ask DBA, and fewer than 50 are pending.
 */
export async function stageContentPublished(object, upload) {
  const env = object.env;
  const profile = await object.state.storage.get('profile');
  const consent = await object.state.storage.get(CONSENT);
  if (!consent?.types?.includes('content.published') || !profile?.dba_link?.account || profile.deleted_at || !env.DBA_EVENTS_KEY || !siteEventSigningReady(env)) return null;
  if ((await object.state.storage.list({ prefix: SITE_EVENT_OUTBOX, limit: MAX_PENDING })).size >= MAX_PENDING) return null;
  if ((profile.balance_cents || 0) < SITE_EVENT_PRICE_CENTS) return null;
  const jti = `upload_${(upload.payment_id || crypto.randomUUID()).replace(/[^A-Za-z0-9]/g, '')}`;
  const debit = await object.debitBalance({ amount_cents: SITE_EVENT_PRICE_CENTS, request_id: `site-event:${jti}`, request_created_at: Date.now() });
  if (!debit.ok) return null;
  const paid = await debit.json();
  const message = { dba_account: profile.dba_link.account, user_id: profile.user_id, type: 'content.published', jti, attempts: 0, next_at: Date.now(),
    data: { cid: upload.content_hash, size_bytes: upload.size_bytes, charged_microdollars: SITE_EVENT_PRICE_CENTS * 10000 },
    payment: { balance_before_cents: paid.balance_before_cents, balance_after_cents: paid.balance_after_cents, recorded: false } };
  await object.state.storage.put(`${SITE_EVENT_OUTBOX}${jti}`, message);
  const alarm = await object.state.storage.getAlarm();
  if (alarm === null || alarm > Date.now() + 1000) await object.state.storage.setAlarm(Date.now() + 1000);
  return message;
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

/** One attempt for one staged event. Returns 'done' or 'retry'. Never logs tokens or events. */
async function attempt(object, message) {
  const env = object.env;
  if (!message.payment.recorded && env.PAYMENT_RECORDS && message.user_id) {
    // The fee appears in balance history once, whatever happens to delivery.
    await env.PAYMENT_RECORDS.get(env.PAYMENT_RECORDS.idFromName(message.user_id)).fetch(new Request('http://internal/transaction', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ transaction_id: `site-event:${message.jti}`, type: 'site_event', user_id: message.user_id, amount_cents: -SITE_EVENT_PRICE_CENTS,
        balance_before_cents: message.payment.balance_before_cents, balance_after_cents: message.payment.balance_after_cents, cid: message.data.cid })
    }));
    message.payment.recorded = true;
  }
  const grant = await eventToken(env, message.dba_account);
  if (grant.refused) { await recordConsent(object, { dba_account: message.dba_account, refused: true }); return 'done'; }
  if (!grant.types.includes(message.type)) return 'done';
  const event = await signHashbinEvent(env, { acct: message.dba_account, jti: message.jti, type: message.type, data: message.data });
  const response = await (env.SUBETHA_FETCH || fetch)(`https://subetha.us/${grant.topic}`, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(3000),
    headers: { Authorization: `Bearer ${grant.token}`, 'Content-Type': 'application/jwt', 'Idempotency-Key': message.jti }, body: event
  });
  await response.body?.cancel();
  // A 4xx (subetha balance, budget, topic) will not improve in a minute; 429 and 5xx may.
  return response.ok || (response.status >= 400 && response.status < 500 && response.status !== 429) ? 'done' : 'retry';
}

/** Deliver due staged events (at most 10 per alarm). Returns the next due time, or null. */
export async function deliverSiteEvents(object) {
  const now = Date.now(); let next = null;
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
