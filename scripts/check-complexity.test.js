import { describe, expect, it } from 'vitest';
import { findComplexFunctions } from './check-complexity.mjs';

const branches = count => Array.from({ length: count }, (_, i) => `if (a === ${i}) return ${i};`).join('\n');

describe('scripts/check-complexity', () => {
  it('reports functions over the limit by name, whatever line they are on', () => {
    const source = `export function simple(a) { ${branches(2)} }\nexport async function busy(a) { ${branches(4)} }`;
    const { counts, details } = findComplexFunctions([{ path: 'src/a.js', source }], 4);
    expect(counts).toEqual({ 'src/a.js#busy': 5 });
    expect(details.get('src/a.js#busy')).toMatch(/^busy at src\/a\.js:\d+ has a complexity of 5; the limit is 4$/);
    expect(findComplexFunctions([{ path: 'src/a.js', source: `\n\n${source}` }], 4).counts).toEqual(counts);
  });

  it('keeps functions with the same name, or none, apart', () => {
    const source = `export default [a => { ${branches(4)} }, a => { ${branches(6)} }];`;
    expect(findComplexFunctions([{ path: 'src/a.js', source }], 4).counts)
      .toEqual({ 'src/a.js#anonymous': 7, 'src/a.js#anonymous#2': 5 });
  });

  it('counts branches, loops, cases and logical operators, but not nested functions', () => {
    const source = `const busy = a => {
      for (const b of a) while (b) if (b && a || b) switch (b) { case 1: break; case 2: break; default: }
      a ??= a ? 1 : 2;
      return () => (a ? 1 : 2);
    };`;
    expect(findComplexFunctions([{ path: 'src/a.js', source }], 4).counts).toEqual({ 'src/a.js#busy': 10 });
  });

  it('fails on a file it cannot parse', () => {
    expect(() => findComplexFunctions([{ path: 'src/b.js', source: 'const = 1;' }])).toThrow('src/b.js:1');
  });
});
