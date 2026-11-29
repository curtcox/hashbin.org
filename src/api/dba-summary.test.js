import { describe, expect, it } from 'vitest';
import { COST_POLICY, joinedSummaryWorstCostMicrodollars } from '../utils/cost-policy.js';
import { DBA_SUMMARY_CENTS } from '../utils/pricing.js';

describe('joined summary price (DBA B11 D20)', () => {
  it('covers the bounded worst-case history scan at the approved one-cent price', () => {
    expect(DBA_SUMMARY_CENTS).toBe(1);
    expect(DBA_SUMMARY_CENTS * 10000 * COST_POLICY.revenueKept).toBeGreaterThanOrEqual(1.5 * joinedSummaryWorstCostMicrodollars());
  });
});
