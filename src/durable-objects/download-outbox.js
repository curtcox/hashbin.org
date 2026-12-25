import { paymentRecord } from './clients/payment-record.js';
import { alertStore } from './clients/alert-store.js';
import { platformStats } from './clients/platform-stats.js';
import { MICRO_PER_CENT, microdollarsToCents } from '../utils/money.js';

const PREFIX = 'download-outbox:';
const BATCH_SIZE = 16;

/** Append a sequenced accounting event onto `profile.download_outbox`. */
export function pushDownloadOutbox(profile, event) {
  profile.download_event_sequence = (profile.download_event_sequence || 0) + 1;
  (profile.download_outbox ||= []).push({
    id: crypto.randomUUID(),
    user_id: profile.user_id,
    sequence: profile.download_event_sequence,
    period: new Date().toISOString().slice(0, 7),
    ...event
  });
}

/**
 * Count a per-action fee (negative for a refund) as revenue. Fees are a few µ$ each, so reporting
 * every one would cost a good part of it: they add up on the profile, which each debit writes
 * anyway, and are reported together from one cent, in the month they reach it.
 * A report costs about 9 µ$, under 0.1% of what it covers, which moves no price in src/pricing/skus.js.
 */
export function countFee(profile, microdollars) {
  const pending = (profile.unreported_fees_microdollars || 0) + microdollars;
  const due = pending >= MICRO_PER_CENT;
  if (due) pushDownloadOutbox(profile, { revenue_cents: microdollarsToCents(pending), revenue_type: 'fee' });
  profile.unreported_fees_microdollars = due ? 0 : pending;
}

// Include pending events in the same atomic put as the balance and receipts.
// The array remains only as a staging area and for migration of old profiles.
export function stageDownloadOutbox(profile, entries) {
  const capacity = Math.min(120, 128 - Object.keys(entries).length);
  const events = profile.download_outbox?.splice(0, capacity) || [];
  for (const event of events) entries[`${PREFIX}${String(event.sequence).padStart(16, '0')}`] = event;
  if (events.length) profile.download_outbox_pending = (profile.download_outbox_pending || 0) + events.length;
}

export function hasDownloadOutbox(profile) {
  return Boolean(profile?.download_outbox_pending || profile?.download_outbox?.length);
}

async function deliver(owner, event) {
  const options = { signal: AbortSignal.timeout(5000) };
  let response;
  if (event.transaction) {
    if (!owner.env.PAYMENT_RECORDS) throw new Error('Download accounting bindings unavailable');
    response = await paymentRecord(owner.env, event.user_id).recordTransaction(event.transaction, options);
  } else if (event.alert) {
    if (!owner.env.ALERT_STORE) throw new Error('Download accounting bindings unavailable');
    response = await alertStore(owner.env).create(event.alert, options);
  } else if (event.revenue_cents !== undefined) {
    if (!owner.env.PLATFORM_STATS) throw new Error('Download accounting bindings unavailable');
    const stats = platformStats(owner.env);
    const record = { alias: stats.recordAliasRevenue, fee: stats.recordFeeRevenue }[event.revenue_type] || stats.recordDownloadRevenue;
    response = await record(event, options);
  } else {
    throw new Error('Download accounting bindings unavailable');
  }
  if (!response.ok) throw new Error('Download accounting unavailable');
}

export async function flushDownloadOutbox(owner) {
  const profile = await owner.state.storage.get('profile');
  if (!profile) return false;
  if (profile.download_outbox?.length) {
    const entries = { profile };
    stageDownloadOutbox(profile, entries);
    await owner.state.storage.put(entries);
  }
  const rows = await owner.state.storage.list({ prefix: PREFIX, limit: BATCH_SIZE });
  const delivered = [];
  const started = Date.now();
  let failure;
  try {
    for (const [key, event] of rows) {
      // Leave room for account requests between batches, even with slow sinks.
      if (delivered.length && Date.now() - started >= 1000) break;
      await deliver(owner, event);
      delivered.push(key);
    }
  } catch (error) { failure = error; }
  if (delivered.length) {
    const updated = { ...profile, download_outbox_pending: Math.max(0, (profile.download_outbox_pending || 0) - delivered.length) };
    // A failed acknowledgement leaves the events queued for idempotent replay.
    await owner.state.storage.transaction(async storage => {
      await storage.delete(delivered);
      await storage.put('profile', updated);
    });
    profile.download_outbox_pending = updated.download_outbox_pending;
  }
  if (failure) throw failure;
  return hasDownloadOutbox(profile);
}
