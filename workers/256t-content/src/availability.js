// Per-isolate availability counts (todo/availability_stats.md, S23). Counts are best effort:
// they ride the reserve call a busy file makes anyway, and an idle tail is flushed once.
// Counts lost to isolate eviction are not recovered.
import { LIMIT_REASONS, REPORT_FIELDS as FIELDS, emptyCounts, countsEmpty as isEmpty } from '../../../src/utils/availability-report.js';
import { contentMetadata } from '../../../src/durable-objects/clients/content-metadata.js';
import { MINUTE_MS } from '../../../src/utils/units.js';

const UNAVAILABLE = { 404: 'gone', 451: 'legal', 503: 'error' };
const FLUSH_DELAY_MS = 25000;
const FLUSH_INTERVAL_MS = MINUTE_MS;
const MAX_BUFFERED_ENTRIES = 10000;
const byEnv = new WeakMap();

function entries(env) {
  if (!byEnv.has(env)) byEnv.set(env, new Map());
  return byEnv.get(env);
}
function entry(env, cid) {
  const map = entries(env);
  let found = map.get(cid);
  if (!found) {
    if (map.size >= MAX_BUFFERED_ENTRIES) map.delete(map.keys().next().value);
    found = { counts: emptyCounts(), pending: null, sent_at: 0, timer: false };
    map.set(cid, found);
  }
  return found;
}

/**
 * Classifies one finished request for a CID and counts it.
 * @param {object} env Worker bindings (counts are kept per env)
 * @param {string} cid the file requested
 * @param {object} outcome { status, source, reason, cacheHit } from serveContent
 * @returns {boolean} whether the request was counted
 */
export function countOutcome(env, cid, outcome) {
  const counts = entry(env, cid).counts;
  if (outcome.status >= 200 && outcome.status < 300) {
    if (!FIELDS.served.includes(outcome.source)) return false;
    counts.served[outcome.source] += 1;
    if (outcome.cacheHit) counts.served.cache_hits += 1;
  } else if (outcome.status === 429) {
    counts.limited[LIMIT_REASONS.includes(outcome.reason) ? outcome.reason : 'allowance'] += 1;
  } else if (UNAVAILABLE[outcome.status]) {
    counts.unavailable[UNAVAILABLE[outcome.status]] += 1;
  } else return false;
  return true;
}

/**
 * Takes the report to send for a CID, or null. Only one report per CID is in flight; one that
 * failed is sent again with the same id, so the DO can drop a duplicate of a lost reply.
 */
export function claimReport(env, cid) {
  const current = entries(env).get(cid);
  if (!current || current.pending?.inflight) return null;
  if (!current.pending) {
    if (isEmpty(current.counts)) return null;
    current.pending = { id: crypto.randomUUID(), counts: current.counts };
    current.counts = emptyCounts();
  }
  current.pending.inflight = true;
  current.sent_at = Date.now();
  return { id: current.pending.id, ...current.pending.counts };
}

/** Settles a claimed report: accepted reports are cleared, others are kept for the next attempt. */
export function settleReport(env, cid, report, accepted) {
  const current = entries(env).get(cid);
  if (!report || current?.pending?.id !== report.id) return;
  if (accepted) current.pending = null;
  else current.pending.inflight = false;
}

/** Sends a CID's refusal counts on their own, at most once a minute per isolate, after 25 seconds of idling. */
export function scheduleFlush(env, cid, ctx) {
  const current = entries(env).get(cid);
  if (!ctx?.waitUntil || !current || current.timer || !env.CONTENT_METADATA) return;
  current.timer = true;
  ctx.waitUntil(new Promise(resolve => setTimeout(resolve, FLUSH_DELAY_MS)).then(async () => {
    current.timer = false;
    if (Date.now() - current.sent_at < FLUSH_INTERVAL_MS) return;
    const report = claimReport(env, cid);
    if (!report) return;
    let accepted = false;
    try {
      const response = await contentMetadata(env, cid).reportAvailability(report);
      accepted = response.ok && (await response.json()).report_accepted === true;
    } finally { settleReport(env, cid, report, accepted); }
  }).catch(error => console.warn('Availability report failed', error.message)));
}
