import { describe, expect, it } from 'vitest';
import { evalNumeric, findRepeatedLiterals } from './check-literals.mjs';

describe('scripts/check-literals', () => {
  it('evaluates constant numeric expressions', () => {
    const { counts } = findRepeatedLiterals([
      { path: 'src/a.js', source: 'const DAY_MS = 24 * 60 * 60 * 1000;\nexport const MICRO_PER_CENT = 10_000;' },
      { path: 'src/b.js', source: 'const DAY = 86400000;\nconst MICRO_PER_CENT = 10000;' },
    ]);
    expect(counts).toEqual({
      'const:MICRO_PER_CENT=10000': 2,
      'unit:ms:86400000': 2,
    });
    expect(evalNumeric({ type: 'Literal', value: 42 })).toBe(42);
  });

  it('does not flag unique constants or small non-unit literals', () => {
    const { counts } = findRepeatedLiterals([
      { path: 'src/a.js', source: 'const MAX_RETRIES = 3;\nconst UNIQUE_MS = 12345;' },
      { path: 'src/b.js', source: 'const MAX_DEPTH = 3;\nconst OTHER_MS = 67890;' },
    ]);
    expect(counts).toEqual({});
  });

  it('does not collide across unrelated unit families', () => {
    const { counts } = findRepeatedLiterals([
      { path: 'src/a.js', source: 'const SECOND_MS = 1000;' },
      { path: 'src/b.js', source: 'const STARTING_BALANCE_CENTS = 1000;' },
    ]);
    expect(counts).toEqual({});
  });
});
