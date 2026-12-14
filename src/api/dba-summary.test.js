import { describe, expect, it } from 'vitest';
import { COST_POLICY, joinedSummaryWorstCostMicrodollars } from '../utils/cost-policy.js';
import { DBA_SUMMARY_MICRODOLLARS } from './dba-summary.js';

describe('joined summary price (DBA B11 D20)', () => {
  it('covers the bounded worst-case history scan at its generated µ$ price', () => {
    expect(Number.isSafeInteger(DBA_SUMMARY_MICRODOLLARS)).toBe(true);
    expect(DBA_SUMMARY_MICRODOLLARS * COST_POLICY.revenueKept).toBeGreaterThanOrEqual(1.5 * joinedSummaryWorstCostMicrodollars());
  });
});
