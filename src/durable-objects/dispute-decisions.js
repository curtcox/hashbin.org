/**
 * Tiered dispute decisions and appeals (task B2, done/content_dispute_resolution.md): the pure
 * state changes DisputeRecord applies to its active dispute. Tier 1 is HashBin's rules, tier 2 a
 * model, tier 3 the owner. A decision below tier 3 takes effect at once but is final only after
 * an appeal window; each one may be appealed once, to the next tier. Owner decisions go through
 * the admin API and close the dispute, so they never reach here.
 */

export const DECISIONS = ['uphold', 'deny', 'escalate'];
export const APPEAL_WINDOW_DAYS = 7;
export const OWNER_TIER = 3;
/** Statuses of a dispute decided below the owner and waiting out its appeal window. */
export const DECIDED_STATUSES = ['upheld', 'denied'];
export const REASON_MAX = 1000;

const clip = (value, max) => String(value ?? '').slice(0, max);

/**
 * Record a tier 1 or 2 decision on `dispute`.
 * @param {Object} dispute - The active dispute
 * @param {{dispute_id: string, tier: number, by: string, decision: string, confidence?: number, reason?: string, rule?: string, model?: string}} input
 * @param {number} [now]
 * @returns {{dispute?: Object, error?: string}}
 */
export function applyDecision(dispute, input, now = Date.now()) {
  if (!dispute || dispute.dispute_id !== input?.dispute_id) return { error: 'NO_ACTIVE_DISPUTE' };
  const tier = dispute.tier || 1;
  if (input.tier !== tier || tier >= OWNER_TIER) return { error: 'WRONG_TIER' };
  if (!['open', 'under_review'].includes(dispute.status)) return { error: 'NOT_PENDING' };
  if (!DECISIONS.includes(input.decision)) return { error: 'INVALID_DECISION' };
  const at = new Date(now).toISOString();
  const record = {
    tier, by: clip(input.by, 32), decision: input.decision,
    confidence: Number.isFinite(input.confidence) ? Math.max(0, Math.min(1, input.confidence)) : null,
    reason: clip(input.reason, REASON_MAX), rule: input.rule ? clip(input.rule, 64) : null,
    model: input.model ? clip(input.model, 64) : null, at, appealed_at: null
  };
  const next = { ...dispute, decisions: [...(dispute.decisions || []), record], updated_at: at };
  if (input.decision === 'escalate') {
    next.tier = Math.min(OWNER_TIER, tier + 1);
    next.final_after = null;
  } else {
    next.status = input.decision === 'uphold' ? 'upheld' : 'denied';
    next.final_after = new Date(now + APPEAL_WINDOW_DAYS * 86_400_000).toISOString();
  }
  return { dispute: next };
}

/**
 * Appeal the latest decision on `dispute`. The uploader appeals an uphold, the reporter a
 * denial; either sends it to the next tier and blocks the content again until it is decided.
 * @param {Object} dispute - The active dispute
 * @param {{dispute_id: string, party: 'uploader'|'reporter', reason?: string}} input
 * @param {number} [now]
 * @returns {{dispute?: Object, error?: string}}
 */
export function applyAppeal(dispute, input, now = Date.now()) {
  if (!dispute || dispute.dispute_id !== input?.dispute_id) return { error: 'NO_ACTIVE_DISPUTE' };
  if (!DECIDED_STATUSES.includes(dispute.status)) return { error: 'NOTHING_TO_APPEAL' };
  const decisions = dispute.decisions || [];
  const last = decisions[decisions.length - 1];
  if (!last || last.appealed_at) return { error: 'ALREADY_APPEALED' };
  const party = dispute.status === 'upheld' ? 'uploader' : 'reporter';
  if (input.party !== party) return { error: 'NOT_YOUR_APPEAL' };
  if (dispute.final_after && new Date(dispute.final_after).getTime() <= now) return { error: 'APPEAL_WINDOW_CLOSED' };
  const at = new Date(now).toISOString();
  const appealed = { ...last, appealed_at: at, appealed_by: party, appeal_reason: clip(input.reason, REASON_MAX) };
  return { dispute: {
    ...dispute, decisions: [...decisions.slice(0, -1), appealed],
    status: 'open', tier: Math.min(OWNER_TIER, last.tier + 1), final_after: null, updated_at: at
  } };
}

/** SHA-256 of an appeal token, base64url, as kept on the dispute. */
export async function appealTokenHash(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(token)));
  return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A new random appeal token for the reporter (returned once, when the dispute is filed). */
export function newAppealToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
