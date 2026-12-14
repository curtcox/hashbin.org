import { describe, expect, it } from 'vitest';
import { APPEAL_WINDOW_DAYS, applyAppeal, applyDecision, appealTokenHash, newAppealToken } from './dispute-decisions.js';

const base = { dispute_id: 'd1', status: 'open', tier: 1, decisions: [] };
const now = Date.parse('2026-12-14T00:00:00Z');

describe('dispute decisions', () => {
  it('escalates a tier, or decides and opens the appeal window', () => {
    const up = applyDecision(base, { dispute_id: 'd1', tier: 1, by: 'rules', decision: 'escalate', reason: 'none' }, now).dispute;
    expect(up).toMatchObject({ tier: 2, status: 'open', final_after: null });
    const denied = applyDecision(up, { dispute_id: 'd1', tier: 2, by: 'model', decision: 'deny', confidence: 0.9 }, now).dispute;
    expect(denied).toMatchObject({ status: 'denied', tier: 2, final_after: new Date(now + APPEAL_WINDOW_DAYS * 86_400_000).toISOString() });
    expect(applyDecision(denied, { dispute_id: 'd1', tier: 2, decision: 'uphold' }, now).error).toBe('NOT_PENDING');
  });

  it('refuses the wrong dispute, tier or decision', () => {
    expect(applyDecision(base, { dispute_id: 'other', tier: 1, decision: 'deny' }).error).toBe('NO_ACTIVE_DISPUTE');
    expect(applyDecision(base, { dispute_id: 'd1', tier: 2, decision: 'deny' }).error).toBe('WRONG_TIER');
    expect(applyDecision({ ...base, tier: 3 }, { dispute_id: 'd1', tier: 3, decision: 'deny' }).error).toBe('WRONG_TIER');
    expect(applyDecision(base, { dispute_id: 'd1', tier: 1, decision: 'delete' }).error).toBe('INVALID_DECISION');
  });

  it('allows one appeal per decision, by the losing party, inside the window', () => {
    const upheld = applyDecision(base, { dispute_id: 'd1', tier: 1, by: 'rules', decision: 'uphold', confidence: 0.9 }, now).dispute;
    expect(applyAppeal(upheld, { dispute_id: 'd1', party: 'reporter' }, now).error).toBe('NOT_YOUR_APPEAL');
    expect(applyAppeal(upheld, { dispute_id: 'd1', party: 'uploader' }, Date.parse(upheld.final_after)).error).toBe('APPEAL_WINDOW_CLOSED');
    const appealed = applyAppeal(upheld, { dispute_id: 'd1', party: 'uploader', reason: 'mine' }, now).dispute;
    expect(appealed).toMatchObject({ status: 'open', tier: 2 });
    expect(appealed.decisions[0]).toMatchObject({ appealed_by: 'uploader', appeal_reason: 'mine' });
    expect(applyAppeal(appealed, { dispute_id: 'd1', party: 'uploader' }, now).error).toBe('NOTHING_TO_APPEAL');
  });

  it('keeps only a hash of a random appeal token', async () => {
    const token = newAppealToken();
    expect(token).not.toBe(newAppealToken());
    expect(await appealTokenHash(token)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
