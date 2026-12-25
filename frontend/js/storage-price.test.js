import { expect, it } from 'vitest';
import { STORAGE_MICRODOLLARS_PER_GB_MONTH, UPLOAD_MICRODOLLARS, storagePriceCents } from './storage-price.js';
import { exactCents, formatBalance } from './utils.js';
import * as server from '../../src/utils/pricing.js';

it('prices uploads exactly as the server charges them', () => {
  expect(UPLOAD_MICRODOLLARS).toBe(server.UPLOAD_PRICE_MICRODOLLARS);
  expect(STORAGE_MICRODOLLARS_PER_GB_MONTH).toBe(server.STORAGE_MICRODOLLARS_PER_GB_MONTH);
  for (const size of [1, 64, 65, 1024, 1e6, 90 * 1024 * 1024, 1e9, 5 * 1024 ** 3]) {
    for (const months of [1, 7, 120]) expect(storagePriceCents(size, months)).toBe(server.calculateRetentionCost(size, months));
  }
});

it('shows every digit of a price below a cent, and prefers the exact price to rounded cents', () => {
  expect(formatBalance(0.0466)).toBe('$0.000466');
  expect(formatBalance(1250)).toBe('$12.50');
  expect(formatBalance(100.00000001)).toBe('$1.00');
  expect(exactCents(466, 1)).toBe(0.0466);
  expect(exactCents(undefined, 3)).toBe(3);
});
