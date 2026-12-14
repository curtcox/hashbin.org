// Prices against tally's overhead (tally docs/PLAN.md §7, tally STATUS B8). Every charge reaches
// tally as whole cents; tally's share of a charge must fit in what revenueKept sets aside, so every
// floor computed on kept revenue (retention, downloads, the joined summary) still holds.
import { describe, expect, it } from 'vitest';
import { COST_POLICY, DOWNLOAD_COST_DOLLARS, FUNDED_LEASE_COST_DOLLARS, identifiedDownloadPriceUc, joinedSummaryWorstCostMicrodollars, tallyOverheadMicrodollars } from '../utils/cost-policy.js';
import { DBA_SUMMARY_MICRODOLLARS } from '../api/dba-summary.js';
import { MICRO_PER_CENT } from '../durable-objects/tally.js';

const setAside = cents => cents * MICRO_PER_CENT * (1 - COST_POLICY.revenueKept);

describe("tally's share of a charge", () => {
  it('fits in the share revenueKept sets aside, from 1¢ to $10,000', () => {
    for (let cents = 1; cents <= 1_000_000; cents = cents < 100 ? cents + 1 : cents * 2) {
      expect(tallyOverheadMicrodollars(cents)).toBeLessThanOrEqual(setAside(cents));
    }
    expect(tallyOverheadMicrodollars(1)).toBe(23); // 0.23% of the smallest charge
  });

  it('leaves the joined summary above its floor', () => {
    // Settlement is inside the (1 − k) share, so the floor counts the summary and the meter's rows.
    const kept = DBA_SUMMARY_MICRODOLLARS * COST_POLICY.revenueKept;
    expect(kept).toBeGreaterThanOrEqual(1.5 * joinedSummaryWorstCostMicrodollars());
    expect(DBA_SUMMARY_MICRODOLLARS * (1 - COST_POLICY.revenueKept)).toBeGreaterThanOrEqual(tallyOverheadMicrodollars(1) * DBA_SUMMARY_MICRODOLLARS / MICRO_PER_CENT);
  });

  it('leaves warm identified downloads with a margin: the float draws 1¢ at a time', () => {
    const perDownloadMicro = identifiedDownloadPriceUc(100) / 100; // micro-cents → µ$
    const perDraw = MICRO_PER_CENT / perDownloadMicro; // downloads one 1¢ draw pays for
    const cost = (DOWNLOAD_COST_DOLLARS + FUNDED_LEASE_COST_DOLLARS / COST_POLICY.leaseSize) * 1e6 + tallyOverheadMicrodollars(1) / perDraw;
    expect(perDownloadMicro * COST_POLICY.revenueKept).toBeGreaterThan(cost);
  });
});
