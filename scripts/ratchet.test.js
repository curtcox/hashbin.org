import { describe, expect, it } from 'vitest';
import { checkRatchet, findRatchetLoosening, grandfatherRatchet, tightenRatchet } from './ratchet.mjs';

describe('scripts/ratchet', () => {
  it('flags added, grown, and stale entries', () => {
    const baseline = { a: 3, b: 2, c: 1 };
    const current = { a: 4, b: 1, d: 2 };
    expect(checkRatchet(current, baseline)).toEqual({
      added: [{ key: 'd', value: 2 }],
      grew: [{ key: 'a', value: 4, allowed: 3 }],
      stale: [
        { key: 'b', allowed: 2, value: 1, reason: 'shrank' },
        { key: 'c', allowed: 1, value: undefined, reason: 'fixed' },
      ],
    });
  });

  it('tightens without ever adding or raising entries', () => {
    expect(tightenRatchet({ a: 5, b: 1, d: 2 }, { a: 3, b: 2, c: 1 })).toEqual({ a: 3, b: 1 });
    expect(grandfatherRatchet({ z: 1, a: 2 })).toEqual({ a: 2, z: 1 });
  });

  it('detects baseline loosening between base and tip', () => {
    expect(findRatchetLoosening({ a: 2, b: 3 }, { a: 3, b: 2, c: 1 })).toEqual([
      { key: 'a', before: 2, after: 3 },
      { key: 'c', before: undefined, after: 1 },
    ]);
  });
});
