import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { generatePrices, checkPrices, floorPrice, ceilingPrice, marginOf } from './generate.js';
import { SKUS } from './skus.js';
import { renderPriceReport } from './report.js';
import { handlePrices } from './handler.js';
import { COST_POLICY, PRICE_FLOOR_COST_MULTIPLE } from '../utils/cost-policy.js';

describe('price generator (PRINCIPLES.md §4.2.3)', () => {
  const table = generatePrices(SKUS);

  it('fails when any live price is below the margin floor', () => {
    expect(checkPrices(table).violations).toEqual([]);
  });

  it('warns above the ceiling unless a reason is listed', () => {
    const { warnings } = checkPrices(table);
    // CI SHOULD warn (§4.2.3): print, do not fail.
    for (const warning of warnings) console.warn(`price ceiling: ${warning}`);
    for (const sku of Object.values(table.skus)) {
      if (sku.status === 'above_ceiling' && sku.ceiling_reason) expect(sku.ceiling_reason.length).toBeGreaterThan(10);
    }
  });

  it('generates whole-µ$ prices inside the band for every SKU', () => {
    for (const [id, sku] of Object.entries(table.skus)) {
      expect(Number.isSafeInteger(sku.generated_price_microdollars), id).toBe(true);
      expect(sku.generated_price_microdollars * COST_POLICY.revenueKept, id).toBeGreaterThanOrEqual(PRICE_FLOOR_COST_MULTIPLE * sku.cost_microdollars - 1e-6);
      expect(sku.ceiling_price_microdollars, id).toBeGreaterThanOrEqual(sku.generated_price_microdollars);
    }
  });

  it('labels the table with its operator and platform (§4.1.6)', () => {
    expect(table.operator).toBe('hashbin.org');
    expect(table.platform).toMatch(/Cloudflare/);
  });

  it('flags a price below the floor and an unexplained one above the ceiling', () => {
    const checked = checkPrices(generatePrices({
      cheap: { description: 'd', unit: 'u', charge: 'action', cost_microdollars: 100, price_microdollars: 150, basis: 'b' },
      dear: { description: 'd', unit: 'u', charge: 'action', cost_microdollars: 100, price_microdollars: 10000, basis: 'b' },
      excused: { description: 'd', unit: 'u', charge: 'action', cost_microdollars: 100, price_microdollars: 10000, basis: 'b', ceiling_reason: 'abuse deterrent' },
    }));
    expect(checked.violations).toEqual([expect.stringContaining('cheap')]);
    expect(checked.warnings).toEqual([expect.stringContaining('dear')]);
  });

  it('computes floor, ceiling and margin on kept revenue', () => {
    expect(floorPrice(92)).toBe(150);
    expect(ceilingPrice(92)).toBe(200);
    expect(marginOf(200, 92)).toBeCloseTo(0.5);
    expect(floorPrice(0)).toBe(1);
  });

  it('keeps docs/business/prices.md current (npm run prices)', () => {
    expect(readFileSync(new URL('../../docs/business/prices.md', import.meta.url), 'utf8')).toBe(renderPriceReport());
  });

  it('serves the table at GET /v1/prices with public caching (§4.2.4)', async () => {
    const response = handlePrices();
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('cache-control')).toContain('public');
    const body = await response.json();
    expect(body).toEqual(JSON.parse(JSON.stringify(table)));
    expect(body.skus.storage_gib_month).toMatchObject({ margin: expect.any(Number), cost_microdollars: expect.any(Number) });
  });
});
