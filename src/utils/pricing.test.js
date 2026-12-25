/**
 * Pricing Calculator Tests (P0 Priority)
 * Tests for src/utils/pricing.js
 */

import { describe, it, expect } from 'vitest';
import {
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

  // PRICE-20: one-cent minimum; otherwise exact to the µ$ (owner decision 2026-12-14)
  describe('PRICE-20: One-cent minimum, then whole µ$', () => {
    it('charges $0.01 for tiny non-inline content', () => {
      expect(calculateRetentionCost(65, 1)).toBe(1);
      expect(calculateRetentionCost(1024, 1)).toBe(1);
      expect(calculateRetentionCost(100 * 1024, 1)).toBe(1);
    });

    it('charges at least a cent, and above that the exact µ$ rounded up', () => {
      // 10 MB × 1 month = $0.0003 → the $0.01 minimum
      expect(calculateRetentionMicrodollars(10e6, 1)).toBe(10000);
      // 50 MB × 12 months = $0.018 exactly; 1 byte more rounds up one µ$
      expect(calculateRetentionMicrodollars(50e6, 12)).toBe(18000);
      expect(calculateRetentionCost(50e6, 12)).toBe(1.8);
      expect(calculateRetentionMicrodollars(1_000_000_001, 1)).toBe(30001);
    });
  });

  // PRICE-01: Calculate cost for 1 GB for 1 month
  describe('PRICE-01: 1 GB × 1 month calculation', () => {
    it('should calculate cost for 1 GB for 1 month', () => {
      const oneGB = 1e9; // the price is per decimal GB
      // 1 GB × 1 month × $0.03 = 3 cents
      expect(calculateRetentionCost(oneGB, 1)).toBe(3);
      // 1 GB × 12 months = 36 cents (matches the pricing page)
      expect(calculateRetentionCost(oneGB, 12)).toBe(36);
      // A GiB is 1.0737 GB
      expect(calculateRetentionMicrodollars(1024 ** 3, 1)).toBe(32213);
    });

    it('should not inflate exact amounts through float noise', () => {
      // 100 GB × 1 month = $3.00 exactly
      const hundredGB = 100e9;
      expect(calculateRetentionCost(hundredGB, 1)).toBe(300);
    });
  });

  // PRICE-15: charges are whole µ$
  describe('PRICE-15: µ$ rounding', () => {
    it('charges a whole number of µ$, which may be a fraction of a cent', () => {
      const micro = calculateRetentionMicrodollars(1234567890, 1); // ~1.23 GB
      expect(Number.isInteger(micro)).toBe(true);
      expect(micro).toBe(37038);
      expect(calculateRetentionCost(1234567890, 1)).toBe(3.7038);
      expect(centsToMicrodollars(3.7038)).toBe(37038);
      expect(formatCents(3.7038)).toBe('$0.037038');
    });
  });

  // PRICE-16: Avoid floating point errors
  describe('PRICE-16: Floating point precision', () => {
    it('should use integer cents internally to avoid float errors', () => {
      // Classic float error: 0.1 + 0.2 !== 0.3
      // Using cents avoids this
      const result1 = calculateRetentionCost(100e6, 1);
      const result2 = calculateRetentionCost(100e6, 1);
      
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
      // 1 GB for 12 months costs 36 cents; 500 cents is enough
      const result = checkBalanceSufficient(500, oneGB, 12);
      expect(result.sufficient).toBe(true);
      expect(result.required).toBe(36);
      expect(result.shortfall).toBe(0);
    });

    it('should detect insufficient balance', () => {
      const oneGB = 1e9;
      // 1 GB for 12 months costs 36 cents; 10 cents is not enough
      const result = checkBalanceSufficient(10, oneGB, 12);
      expect(result.sufficient).toBe(false);
      expect(result.required).toBe(36);
      expect(result.shortfall).toBe(26);
    });
  });
});
