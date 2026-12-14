import { describe, it, expect } from 'vitest';
import { fundedMarginExceeded } from './cost-monitor.js';
import { modelIdentifiedDownload } from '../../scripts/cost-safety-model.js';
import { FUNDED_LEASE_COST_DOLLARS, PRICE_FLOOR_COST_MULTIPLE } from '../utils/cost-policy.js';
describe('funded margin monitoring', () => {
  it('models positive warm and cold singleton margin, and large-file unreported charges', () => {
    expect(modelIdentifiedDownload(100, 250).margin).toBeGreaterThan(0);
    // The minimum lease charge (PRINCIPLES.md §4.2.1): every lease size meets the margin floor.
    for (let requests = 1; requests <= 250; requests++) {
      const model = modelIdentifiedDownload(100, requests);
      expect(model.kept).toBeGreaterThanOrEqual(PRICE_FLOOR_COST_MULTIPLE * model.cost);
    }
    // A full 250-request lease at $3 per million, whatever the file size.
    expect(modelIdentifiedDownload(100).maxUnreportedCharge).toBe(0.00075);
    expect(modelIdentifiedDownload(1024 ** 3).maxUnreportedCharge).toBe(0.00075);
  });
  it('alerts on cold lease overhead above 50% and accepts amortized leases', () => {
    expect(fundedMarginExceeded({ downloads: 1000, price_dollars: 0.004, lease_cost_dollars: FUNDED_LEASE_COST_DOLLARS * 1000 })).toBe(true);
    expect(fundedMarginExceeded({ downloads: 1000, price_dollars: 0.004, lease_cost_dollars: FUNDED_LEASE_COST_DOLLARS * 4 })).toBe(false);
    expect(() => fundedMarginExceeded({ downloads: -1 })).toThrow();
  });
  it('accepts empty SQL aggregates and numeric strings, but rejects absent columns', () => {
    expect(fundedMarginExceeded({ downloads: null, price_dollars: null, lease_cost_dollars: null })).toBe(false);
    expect(fundedMarginExceeded({ downloads: '1000', price_dollars: '0.004', lease_cost_dollars: '0' })).toBe(false);
    expect(() => fundedMarginExceeded({})).toThrow('Incomplete');
    expect(() => fundedMarginExceeded({ downloads: 1, price_dollars: 0.004 })).toThrow('Incomplete');
    expect(() => fundedMarginExceeded({ downloads: 1, price_dollars: 'unknown', lease_cost_dollars: 0 })).toThrow('Invalid');
    for (const invalid of ['', false, [], {}, undefined, null]) {
      expect(() => fundedMarginExceeded({ downloads: 1, price_dollars: invalid, lease_cost_dollars: 0 })).toThrow('Invalid');
    }
  });
});
