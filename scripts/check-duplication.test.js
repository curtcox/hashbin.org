import { describe, expect, it } from 'vitest';
import { findDuplication } from './check-duplication.mjs';

describe('scripts/check-duplication', () => {
  it('detects copied helper logic across files while ignoring leading imports and line shifts', () => {
    const helper = `
      export function chargeAndRecord(env, userId, amount) {
        const payload = { user_id: userId, amount_microdollars: amount, ts: Date.now() };
        if (amount <= 0) return { ok: false, error: 'invalid_amount', status: 400 };
        return env.call('/debit', payload);
      }
    `;
    const first = findDuplication([
      { path: 'src/a.js', source: `import { x } from './x.js';\n${helper}` },
      { path: 'src/b.js', source: `import { y } from './y.js';\n\n\n${helper}` },
    ], 30);

    const keys = Object.keys(first.counts);
    expect(keys).toHaveLength(1);
    expect(first.counts[keys[0]]).toBe(2);

    // Shifting line numbers with extra blank lines produces the exact same fingerprint.
    const shifted = findDuplication([
      { path: 'src/a.js', source: `import { x } from './x.js';\n\n\n\n\n${helper}` },
      { path: 'src/b.js', source: `import { y } from './y.js';\n${helper}` },
    ], 30);
    expect(Object.keys(shifted.counts)).toEqual(keys);

    // Copying into a third file grows the count to 3.
    const third = findDuplication([
      { path: 'src/a.js', source: helper },
      { path: 'src/b.js', source: helper },
      { path: 'src/c.js', source: helper },
    ], 30);
    expect(third.counts[keys[0]]).toBe(3);
  });

  it('ignores distinct modules below the token threshold', () => {
    const result = findDuplication([
      { path: 'src/a.js', source: 'export const alpha = x => x + 1;' },
      { path: 'src/b.js', source: 'export const beta = y => y * 2;' },
    ], 30);
    expect(result.counts).toEqual({});
  });
});
