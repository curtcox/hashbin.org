/**
 * Tiered dispute resolution (task B2, done/content_dispute_resolution.md). A new content dispute
 * goes to tier 1 (HashBin's rules), then tier 2 (a model, dispute-review.js), then tier 3 (the
 * owner, alerted to decide at /admin/disputes.html). Tiers 1 and 2 decide on their own, approved
 * by the owner on 2026-12-14:
 *
 * - uphold: the content stays blocked (451) and is taken down when the appeal window closes;
 * - deny: the content is served again at once and the dispute closes when the window closes;
 * - escalate: the next tier decides.
 *
 * The uploader may appeal an uphold and the reporter a denial, once per decision, to the next
 * tier (src/api/dispute-appeals.js). Whatever a tier answers, automation never denies a copyright
 * or intimate-image claim (the law expects a person to), never asks the model about an
 * intimate-image report or content worth $50 or more in storage payments, and stops calling the
 * model after the day's budget. `DISPUTE_AUTOMATION=off` turns all of it off (owner decides all).
 * Alias disputes are left to the owner.
 */
import { NCII_CLAIM_TYPE } from '../durable-objects/dispute-record.js';
import { DECIDED_STATUSES, OWNER_TIER } from '../durable-objects/dispute-decisions.js';
import { REVIEW_CONFIDENCE, reviewDispute } from './dispute-review.js';
import { disputedText, URGENT_CATEGORIES } from './dispute-triage.js';
import { getRepeatInfringers } from '../api/admin-disputes.js';
import { handleDeleteContent } from '../api/content-deletion.js';
import { contentStore } from '../providers/storage/index.js';

export const RULE_CONFIDENCE = 0.8;
export const OWNER_VALUE_CENTS = 5000;
export const DEFAULT_DAILY_REVIEWS = 50;
/** Claims only a person may deny. */
export const NO_AUTOMATED_DENIAL = ['copyright', NCII_CLAIM_TYPE];
export const AUTOMATION_ACTOR = 'dispute-automation';

const json = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const record = (env, cid) => env.DISPUTE_RECORD.get(env.DISPUTE_RECORD.idFromName(`dispute:${cid}`));
const index = env => env.DISPUTE_INDEX.get(env.DISPUTE_INDEX.idFromName('dispute-index:global'));

export const automationOn = env => env.DISPUTE_AUTOMATION !== 'off';

/** What the uploader has paid to keep the content, in cents. */
export function contentValueCents(metadata) {
  return (metadata?.retention_payments || []).reduce((sum, p) => sum + (Number(p.amount_cents) || 0), 0);
}

/**
 * Tier 1: HashBin's own rules. Each rule that matches is sure enough to act on
 * (RULE_CONFIDENCE); anything else goes to tier 2.
 * @param {{dispute: Object, triage?: Object, history?: Object[], repeatInfringer?: boolean}} facts
 */
export function tierOneDecision({ dispute, triage, history = [], repeatInfringer = false }) {
  if (triage?.screened && (triage.refused || []).some(c => URGENT_CATEGORIES.includes(c))) {
    return { decision: 'uphold', confidence: 0.95, rule: 'child_safety_flag', reason: 'The moderation screen flagged this content as sexual content involving minors.' };
  }
  if (history.some(d => d.dispute_id !== dispute.dispute_id && d.claim_type === dispute.claim_type && d.status === 'closed_deleted')) {
    return { decision: 'uphold', confidence: 0.9, rule: 'previously_upheld', reason: 'A dispute of the same kind against this exact content was upheld before.' };
  }
  if (dispute.claim_type === 'copyright' && repeatInfringer) {
    return { decision: 'uphold', confidence: 0.85, rule: 'repeat_infringer', reason: 'The uploader is a repeat copyright infringer under HashBin\'s policy.' };
  }
  return { decision: 'escalate', confidence: 1, rule: 'no_rule_matched', reason: 'No automatic rule applies; sent to review.' };
}

/** A tier's answer, limited by what automation may do. */
export function limitDecision(dispute, answer, floor) {
  if (answer.decision === 'deny' && NO_AUTOMATED_DENIAL.includes(dispute.claim_type)) {
    return { ...answer, decision: 'escalate', reason: `${answer.reason} Only the owner may deny a ${dispute.claim_type} claim.`.trim() };
  }
  if (answer.decision !== 'escalate' && !(answer.confidence >= floor)) {
    return { ...answer, decision: 'escalate', reason: `${answer.reason} Not confident enough to decide.`.trim() };
  }
  return answer;
}

/** Block (451 on 256t.us) or serve the disputed content. */
export async function setBlocked(env, cid, blocked, disputeId) {
  const response = await env.CONTENT_METADATA.get(env.CONTENT_METADATA.idFromName(cid))
    .fetch(new Request('http://internal/availability', json({ disputed: blocked })));
  if (!response.ok) throw new Error('Failed to publish content availability');
  try {
    if (blocked) await contentStore(env).put(`${cid}.disputed`, JSON.stringify({ dispute_id: disputeId, updated_at: new Date().toISOString() }), { httpMetadata: { contentType: 'application/json' } });
    else await contentStore(env).delete(`${cid}.disputed`);
  } catch (error) {
    console.error('Error updating dispute marker:', error);
  }
}

async function alertOwner(env, cid, dispute) {
  try {
    const last = (dispute.decisions || []).at(-1);
    await env.ALERT_STORE.get(env.ALERT_STORE.idFromName('global')).fetch(new Request('https://dummy/create', json({
      type: 'dispute_escalated', severity: 'warning', title: 'A dispute needs your decision',
      message: `Dispute ${dispute.dispute_id} on ${cid} reached tier 3${last ? ` (${last.reason})` : ''}. Decide at /admin/disputes.html.`,
      metadata: { cid, dispute_id: dispute.dispute_id }
    })));
  } catch (error) {
    console.error('Error alerting owner about a dispute:', error);
  }
}

async function logDecision(env, cid, dispute, entry) {
  try {
    await env.ADMIN_ACTION_LOG.get(env.ADMIN_ACTION_LOG.idFromName('admin-action-log:global')).fetch(new Request('http://internal/log', json({
      admin_user_id: AUTOMATION_ACTOR, action_type: 'dispute_tier_decision', target_cid: cid, target_dispute_id: dispute.dispute_id,
      details: { tier: entry.tier, by: entry.by, decision: entry.decision, confidence: entry.confidence, rule: entry.rule, model: entry.model, reason: entry.reason }
    })));
  } catch (error) {
    console.error('Error logging dispute decision:', error);
  }
}

async function reviewAllowed(env) {
  const limit = Number.parseInt(env.DISPUTE_REVIEW_DAILY_LIMIT || DEFAULT_DAILY_REVIEWS, 10);
  const response = await index(env).fetch(new Request('http://internal/review-budget', json({ limit })));
  return response.ok && (await response.json()).allowed === true;
}

async function tierTwoAnswer(env, cid, dispute, metadata) {
  const escalate = (rule, reason) => ({ decision: 'escalate', confidence: 1, rule, reason });
  if (dispute.claim_type === NCII_CLAIM_TYPE) return escalate('intimate_image_report', 'Intimate-image reports are decided by the owner.');
  if (contentValueCents(metadata) >= OWNER_VALUE_CENTS) return escalate('high_value', 'Content with $50 or more in storage payments is decided by the owner.');
  const text = await disputedText(env, cid, metadata?.content_type);
  if (!text) return escalate('not_text', 'The review can only read text content.');
  if (!await reviewAllowed(env)) return escalate('review_budget', 'Today\'s automated reviews are used up.');
  const answer = await reviewDispute(env, dispute, { text, type: metadata?.content_type || 'unknown', size: metadata?.size_bytes ?? text.length });
  if (answer.error) return escalate(answer.error, 'The automated review was not available.');
  return limitDecision(dispute, answer, REVIEW_CONFIDENCE);
}

/**
 * Run the active dispute's current tier, and the next ones while they escalate. Called after a
 * dispute is filed (with its triage) and after an appeal. Never throws.
 * @param {Object} env
 * @param {string} cid - Disputed content
 * @param {Object} metadata - Its content metadata (content_type, size, uploader_id, retention_payments)
 * @param {{triage?: Object}} [facts]
 * @returns {Promise<Object|null>} The dispute as left, or null when nothing ran
 */
export async function runDisputeTiers(env, cid, metadata, { triage = null } = {}) {
  try {
    if (!automationOn(env) || String(cid).startsWith('@')) return null;
    const active = await record(env, cid).fetch(new Request('http://internal/dispute'));
    if (!active.ok) return null;
    let current = await active.json();
    if (current.target_type === 'alias') return null;
    while ((current.tier || 1) < OWNER_TIER && ['open', 'under_review'].includes(current.status)) {
      const tier = current.tier || 1;
      let answer;
      if (tier === 1) {
        const history = (await (await record(env, cid).fetch(new Request('http://internal/history'))).json()).disputes || [];
        const repeatInfringer = current.claim_type === 'copyright' && metadata?.uploader_id
          ? ((await getRepeatInfringers(env)).infringers || []).some(i => i.uploader_id === metadata.uploader_id) : false;
        answer = limitDecision(current, tierOneDecision({ dispute: current, triage, history, repeatInfringer }), RULE_CONFIDENCE);
      } else {
        answer = await tierTwoAnswer(env, cid, current, metadata);
      }
      const entry = { dispute_id: current.dispute_id, tier, by: tier === 1 ? 'rules' : 'model', ...answer };
      const response = await record(env, cid).fetch(new Request('http://internal/decision', json(entry)));
      if (!response.ok) return current;
      current = (await response.json()).dispute;
      await logDecision(env, cid, current, entry);
      if (current.status === 'denied') await setBlocked(env, cid, false, current.dispute_id);
    }
    // An intimate-image report has already raised its own critical alert
    if (current.tier === OWNER_TIER && ['open', 'under_review'].includes(current.status) && current.claim_type !== NCII_CLAIM_TYPE) await alertOwner(env, cid, current);
    return current;
  } catch (error) {
    console.error('Dispute tiers failed:', error?.message);
    return null;
  }
}

/** A dispute left below tier 3 this long without a decision is run again (tier 2's SLA). */
export const PENDING_RETRY_MS = 4 * 60 * 60 * 1000;

/**
 * Hourly: make tier 1–2 decisions final once their appeal window has closed. An upheld dispute
 * takes the content down (the full deletion flow, which closes the dispute); a denied one closes.
 * A dispute whose tiers never finished (the Worker stopped mid-review) is run again.
 * @returns {Promise<{removed: number, closed: number, retried: number}>}
 */
export async function finalizeDisputeDecisions(env, now = Date.now()) {
  const counts = { removed: 0, closed: 0, retried: 0 };
  if (!automationOn(env)) return counts;
  const list = await (await index(env).fetch(new Request('http://internal/list?limit=1000'))).json();
  for (const entry of list.disputes || []) {
    if (entry.target_type === 'alias') continue;
    try {
      const response = await record(env, entry.cid).fetch(new Request('http://internal/dispute'));
      if (!response.ok) continue;
      const dispute = await response.json();
      if ((dispute.tier || 1) < OWNER_TIER && ['open', 'under_review'].includes(dispute.status)
        && now - new Date(dispute.updated_at || dispute.created_at).getTime() >= PENDING_RETRY_MS) {
        const content = await env.CONTENT_METADATA.get(env.CONTENT_METADATA.idFromName(entry.cid)).fetch(new Request('http://internal/content'));
        if (content.ok && await runDisputeTiers(env, entry.cid, await content.json())) counts.retried++;
        continue;
      }
      if (!DECIDED_STATUSES.includes(dispute.status) || !dispute.final_after || new Date(dispute.final_after).getTime() > now) continue;
      const last = (dispute.decisions || []).at(-1);
      const reason = `Decided at tier ${last?.tier} by ${last?.by}: ${last?.reason || ''}`.slice(0, 1000);
      if (dispute.status === 'upheld') {
        const takedown = new Request('https://internal/takedown', json({ reason }));
        takedown.isAdmin = true;
        takedown.user = { userId: AUTOMATION_ACTOR };
        takedown.resolvedBy = AUTOMATION_ACTOR;
        const result = await handleDeleteContent(takedown, env, entry.cid);
        if (result.ok) counts.removed++;
        continue;
      }
      const closed = await record(env, entry.cid).fetch(new Request('http://internal/dispute', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'closed_denied', resolution: 'denied', resolution_reason: reason, resolved_by: AUTOMATION_ACTOR })
      }));
      if (!closed.ok) continue;
      await index(env).fetch(new Request('http://internal/remove', json({ dispute_id: dispute.dispute_id })));
      counts.closed++;
    } catch (error) {
      console.error(`Error finalizing dispute ${entry.dispute_id}:`, error);
    }
  }
  return counts;
}
