// Price generation (PRINCIPLES.md §4.1.6, §4.2): costs in, price table out, the margin band
// checked. Pure functions over the SKU model in src/pricing/skus.js, whose costs come from the
// rates in src/utils/cost-policy.js. `npm run prices` writes docs/business/prices.md from it, and
// src/pricing/generate.test.js fails CI when any live price is below the floor.

import { COST_POLICY, PRICE_FLOOR_COST_MULTIPLE } from '../utils/cost-policy.js';

export const PRICE_TABLE_VERSION = 1;
// PRINCIPLES.md §4.2.2: no SKU should keep more than this share of its kept revenue.
export const CEILING_MARGIN = 0.5;
export const OPERATOR = 'hashbin.org';
export const PLATFORM = 'Cloudflare Workers Paid (Workers, Durable Objects, R2), tally';

/** Margin on kept revenue (PRINCIPLES.md §4.2): (price × k − cost) / (price × k). */
export function marginOf(priceMicrodollars, costMicrodollars, kept = COST_POLICY.revenueKept) {
  const revenue = priceMicrodollars * kept;
  return revenue > 0 ? (revenue - costMicrodollars) / revenue : -Infinity;
}

/** The lowest price, in whole µ$, that meets HashBin's floor: price × k ≥ 1.5 × cost. */
export function floorPrice(costMicrodollars, kept = COST_POLICY.revenueKept) {
  return Math.max(1, Math.ceil(PRICE_FLOOR_COST_MULTIPLE * costMicrodollars / kept - 1e-9));
}

/** The highest price, in whole µ$, whose margin stays within CEILING_MARGIN. */
export function ceilingPrice(costMicrodollars, kept = COST_POLICY.revenueKept) {
  return Math.floor(costMicrodollars / (1 - CEILING_MARGIN) / kept + 1e-9);
}

const round4 = value => Math.round(value * 1e4) / 1e4;

/**
 * Build the price table from SKU definitions.
 * @param {Record<string, {description: string, unit: string, charge: 'action'|'rent', cost_microdollars: number,
 *   price_microdollars: number, basis: string, ceiling_reason?: string}>} skus
 * @returns {object} { version, operator, platform, generated_from, policy, skus }
 */
export function generatePrices(skus) {
  const table = {};
  for (const [id, sku] of Object.entries(skus)) {
    const cost = sku.cost_microdollars;
    const generated = floorPrice(cost);
    // A whole µ$ is the meter's smallest unit, so a price of 1 µ$ is never above the ceiling by choice.
    const ceiling = Math.max(generated, ceilingPrice(cost));
    const price = sku.price_microdollars;
    const margin = marginOf(price, cost);
    table[id] = {
      description: sku.description, unit: sku.unit, charge: sku.charge, basis: sku.basis,
      cost_microdollars: round4(cost),
      generated_price_microdollars: generated,
      ceiling_price_microdollars: ceiling,
      price_microdollars: price,
      margin: round4(margin),
      // Compared exactly, not against the whole-µ$ prices: a live price may be a fraction of a µ$.
      status: price * COST_POLICY.revenueKept < PRICE_FLOOR_COST_MULTIPLE * cost - 1e-9 ? 'below_floor'
        : price > ceiling && margin > CEILING_MARGIN ? 'above_ceiling' : 'in_band',
      ...(sku.ceiling_reason ? { ceiling_reason: sku.ceiling_reason } : {}),
    };
  }
  return {
    version: PRICE_TABLE_VERSION, operator: OPERATOR, platform: PLATFORM,
    generated_from: 'src/utils/cost-policy.js via src/pricing/skus.js', currency: 'USD', unit: 'microdollars',
    policy: { revenue_kept: COST_POLICY.revenueKept, floor_cost_multiple: PRICE_FLOOR_COST_MULTIPLE, ceiling_margin: CEILING_MARGIN },
    skus: table,
  };
}

/**
 * Check a price table against the margin band.
 * @returns {{ violations: string[], warnings: string[] }} violations break the floor (CI fails);
 *   warnings are above the ceiling without a listed reason (CI warns).
 */
export function checkPrices(table) {
  const violations = [], warnings = [];
  if (!table.operator || !table.platform) violations.push('operator and platform labels are required');
  for (const [id, sku] of Object.entries(table.skus)) {
    if (!(sku.cost_microdollars >= 0)) violations.push(`${id}: cost must be a non-negative number`);
    if (!Number.isFinite(sku.price_microdollars) || sku.price_microdollars < 0) violations.push(`${id}: price must be a non-negative number`);
    else if (sku.status === 'below_floor') {
      violations.push(`${id}: price ${sku.price_microdollars} µ$ is below the floor ${sku.generated_price_microdollars} µ$ (margin ${(sku.margin * 100).toFixed(1)}%)`);
    }
    if (sku.status === 'above_ceiling' && !sku.ceiling_reason) {
      warnings.push(`${id}: price ${sku.price_microdollars} µ$ is above the ceiling ${sku.ceiling_price_microdollars} µ$ (margin ${(sku.margin * 100).toFixed(1)}%) with no reason listed`);
    }
  }
  return { violations, warnings };
}

