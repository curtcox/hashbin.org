/**
 * Pricing Calculator Tests (P0 Priority)
 * Tests for src/utils/pricing.js
 */

import { describe, it, expect } from 'vitest';
import {
  STORAGE_MICRODOLLARS_PER_GB_MONTH,
  UPLOAD_PRICE_MICRODOLLARS,
  calculateRetentionMicrodollars,
  calculateRetentionCost,
  checkBalanceSufficient,
  formatCents,
} from './pricing.js';
import { centsToMicrodollars } from './money.js';

describe('Pricing Calculator - P0 Tests', () => {
  // PRICE-19: Inline content (≤64 bytes) returns cost of 0
  describe('PRICE-19: Inline content pricing', () => {
    it('should return $0 for content ≤64 bytes', () => {
      expect(calculateRetentionCost(0, 1)).toBe(0);
      expect(calculateRetentionCost(32, 1)).toBe(0);
      expect(calculateRetentionCost(64, 1)).toBe(0);
    });

    it('should return $0 for inline content regardless of retention period', () => {
      expect(calculateRetentionCost(64, 1)).toBe(0);
      expect(calculateRetentionCost(64, 12)).toBe(0);
      expect(calculateRetentionCost(64, 60)).toBe(0);
    });
  });

  // PRICE-20: a flat part per upload plus storage, both generated, with no minimum (owner decision 2026-12-25)
  describe('PRICE-20: Flat part plus storage, in whole µ$', () => {
    it('charges tiny content the flat part, far below a cent', () => {
      expect(UPLOAD_PRICE_MICRODOLLARS).toBe(465);
      expect(STORAGE_MICRODOLLARS_PER_GB_MONTH).toBe(28500);
      expect(calculateRetentionMicrodollars(65, 1)).toBe(466);
      expect(calculateRetentionMicrodollars(1024, 1)).toBe(466);
      expect(calculateRetentionMicrodollars(100 * 1024, 1)).toBe(468);
    });

    it('adds storage exactly, rounded up to a whole µ$', () => {
      expect(calculateRetentionMicrodollars(10e6, 1)).toBe(465 + 285);
      expect(calculateRetentionMicrodollars(50e6, 12)).toBe(465 + 17100);
      expect(calculateRetentionMicrodollars(1_000_000_001, 1)).toBe(465 + 28501);
    });

    it('never costs more than the price it replaced: $0.03 per GB-month, at least one cent', () => {
      for (const size of [65, 1e3, 1e6, 90e6, 333e6, 334e6, 1e9, 5 * 1024 ** 3]) for (const months of [1, 3, 12, 120]) {
        expect(calculateRetentionMicrodollars(size, months)).toBeLessThanOrEqual(Math.max(10000, size / 1e9 * months * 30000));
      }
    });
  });

  // PRICE-01: Calculate cost for 1 GB for 1 month
  describe('PRICE-01: 1 GB × 1 month calculation', () => {
    it('should calculate cost for 1 GB for 1 month', () => {
      const oneGB = 1e9; // the price is per decimal GB
      // $0.0285 plus the flat $0.000465
      expect(calculateRetentionCost(oneGB, 1)).toBe(2.8965);
      expect(calculateRetentionCost(oneGB, 12)).toBe(34.2465);
      // A GiB is 1.0737 GB
      expect(calculateRetentionMicrodollars(1024 ** 3, 1)).toBe(465 + 30602);
    });

    it('should not inflate exact amounts through float noise', () => {
      // 100 GB × 1 month = $2.85 exactly, plus the flat part
      const hundredGB = 100e9;
      expect(calculateRetentionCost(hundredGB, 1)).toBe(285.0465);
    });
  });

  // PRICE-15: charges are whole µ$
  describe('PRICE-15: µ$ rounding', () => {
    it('charges a whole number of µ$, which may be a fraction of a cent', () => {
      const micro = calculateRetentionMicrodollars(1234567890, 1); // ~1.23 GB
      expect(Number.isInteger(micro)).toBe(true);
      expect(micro).toBe(35651);
      expect(calculateRetentionCost(1234567890, 1)).toBe(3.5651);
      expect(centsToMicrodollars(3.7038)).toBe(37038);
      expect(formatCents(3.7038)).toBe('$0.037038');
    });
  });

  // PRICE-16: Avoid floating point errors
  describe('PRICE-16: Floating point precision', () => {
    it('should use integer µ$ internally to avoid float errors', () => {
      // Classic float error: 0.1 + 0.2 !== 0.3
      // Using whole µ$ avoids this
      const result1 = calculateRetentionMicrodollars(100e6, 1);
      const result2 = calculateRetentionMicrodollars(100e6, 1);
      
      expect(result1).toBe(result2);
      expect(Number.isInteger(result1)).toBe(true);
    });

    it('should handle multiple calculations without accumulating errors', () => {
      const results = [];
      for (let i = 0; i < 100; i++) {
        results.push(calculateRetentionCost(1024 * 1024, 1));
      }
      
      // All results should be identical (no accumulated error)
      const first = results[0];
      expect(results.every(r => r === first)).toBe(true);
    });

    it('should format cents correctly without float errors', () => {
      expect(formatCents(100)).toBe('$1.00');
      expect(formatCents(150)).toBe('$1.50');
      expect(formatCents(333)).toBe('$3.33');
      expect(formatCents(1)).toBe('$0.01');
    });
  });

  // Additional validation tests
  describe('Additional pricing validations', () => {
    it('should reject negative size', () => {
      expect(() => calculateRetentionCost(-1, 1)).toThrow('Size must be finite and non-negative; retention must be whole months, at most 120');
    });

    it('should reject negative retention months', () => {
      expect(() => calculateRetentionCost(1024, -1)).toThrow('Size must be finite and non-negative; retention must be whole months, at most 120');
    });

    it('should enforce minimum retention of 1 month', () => {
      expect(() => calculateRetentionCost(1024, 0)).toThrow('Minimum retention is 1 month(s)');
    });

    it('should check balance sufficiency correctly', () => {
      const oneGB = 1e9;
      // 1 GB for 12 months costs 34.2465 cents; 500 cents is enough
      const result = checkBalanceSufficient(500, oneGB, 12);
      expect(result.sufficient).toBe(true);
      expect(result.required).toBe(34.2465);
      expect(result.shortfall).toBe(0);
    });

    it('should detect insufficient balance', () => {
      const oneGB = 1e9;
      // 1 GB for 12 months costs 34.2465 cents; 10 cents is not enough
      const result = checkBalanceSufficient(10, oneGB, 12);
      expect(result.sufficient).toBe(false);
      expect(result.required).toBe(34.2465);
      expect(result.shortfall).toBeCloseTo(24.2465, 9);
    });
  });
});
