import { describe, expect, it } from 'vitest';
import { findDeadExports } from './check-dead-exports.mjs';

const dead = files => Object.keys(findDeadExports(Object.entries(files).map(([path, source]) => ({ path, source, checked: path.startsWith('src/') || path.startsWith('frontend/js/') }))).counts);

describe('scripts/check-dead-exports', () => {
  it('reports functions, constants, classes and lists nothing imports', () => {
    expect(dead({
      'src/a.js': 'export function f() {} export const g = 1, h = 2; export class C {} const x = 1; export { x as y }; export default f;',
      'src/b.js': 'import { g } from "./a.js"; g();',
    })).toEqual(['src/a.js#f', 'src/a.js#h', 'src/a.js#C', 'src/a.js#y', 'src/a.js#default']);
  });

  it('counts imports from tests, re-exports, namespaces and dynamic imports as uses', () => {
    expect(dead({
      'src/a.js': 'export const tested = 1;',
      'src/a.test.js': 'import { tested as t } from "./a.js"; t;',
      'src/b.js': 'export const passed = 1;',
      'tests/c.js': 'export { passed } from "../src/b.js"; import * as all from "../src/d.js"; await import("../src/e.js");',
      'src/d.js': 'export const one = 1;',
      'src/e.js': 'export const two = 2;',
    })).toEqual([]);
  });

  it('reads module scripts in pages, with paths from the site root', () => {
    expect(dead({
      'frontend/js/x.js': 'export const used = 1; export const unused = 2;',
      'frontend/page.html': '<script>not a module</script><script type="module">import { used } from "/js/x.js?v=1"; used();</script>',
    })).toEqual(['frontend/js/x.js#unused']);
  });

  it('reads JSON import attributes and #! lines', () => {
    expect(dead({ 'src/a.js': '#!/usr/bin/env node\nimport data from "./x.json" with { type: \'json\' }; export const a = data;' })).toEqual(['src/a.js#a']);
  });
});
