import { describe, expect, it } from 'vitest';
import { MICRO_PER_CENT, centsToMicrodollars, microdollarsToCents } from './money.js';

describe('money unit conversions', () => {
  it('defines MICRO_PER_CENT as 10,000 µ$ per cent', () => {
    expect(MICRO_PER_CENT).toBe(10_000);
  });

  it('converts cents to whole micro-dollars and back', () => {
    expect(centsToMicrodollars(1)).toBe(10_000);
    expect(centsToMicrodollars(3.7038)).toBe(37_038);
    expect(microdollarsToCents(10_000)).toBe(1);
    expect(microdollarsToCents(37_038)).toBe(3.7038);
  });
});
