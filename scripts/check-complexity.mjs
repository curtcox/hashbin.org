#!/usr/bin/env node
/**
 * Function complexity checker over src/, workers/, frontend/js/, scripts/ and spec/ with a no-growth
 * ratchet baseline. It counts the paths through each function as ESLint's `complexity` rule does.
 *
 *   node scripts/check-complexity.mjs                    check for functions over the limit
 *   node scripts/check-complexity.mjs --update-baseline  tighten baseline after simplifying one
 *   node scripts/check-complexity.mjs --write-baseline   grandfather existing functions (adoption only)
 *   node scripts/check-complexity.mjs --pre-push <remote> <url> < refs
 */
import { Linter } from 'eslint';
import { readSources, runRatchet } from './ratchet.mjs';

const MAX_COMPLEXITY = 25;
const BASELINE_PATH = 'scripts/complexity-baseline.json';
const UPDATE_HINT = 'npm run check:complexity -- --update-baseline';
const SOURCE_GLOBS = ['src/**/*.js', 'workers/**/*.js', 'frontend/js/**/*.js', 'scripts/**/*.{js,mjs}', 'spec/**/*.mjs'];
// Tests, third-party and ported code, and two files ESLint 8 can't parse (import attributes)
const IGNORED = ['**/*.test.js', 'src/vendor/**', 'frontend/js/dba-sdk.js', 'frontend/js/subetha-reports.js',
  'scripts/reports/pages/diagram-oauth.js', 'src/app-safety.js', 'workers/run-origin/src/index.js'];
// "Async method 'fetch' has a complexity of 40. Maximum allowed is 25."
const MESSAGE = /^(.*?)(?: '(.+)')? has a complexity of (\d+)\./;

/**
 * Find functions over `max`, keyed `path#name`; further ones of the same name get `#2`, `#3`, most
 * complex first, so a key doesn't change when lines move.
 * @param {{ path: string, source: string }[]} files
 * @param {number} [max]
 * @returns {{ counts: Record<string, number>, details: Map<string, string> }}
 */
export function findComplexFunctions(files, max = MAX_COMPLEXITY) {
  const linter = new Linter({ configType: 'flat' });
  const config = { languageOptions: { ecmaVersion: 'latest', sourceType: 'module' }, linterOptions: { noInlineConfig: true }, rules: { complexity: ['warn', max] } };
  const counts = {};
  const details = new Map();
  for (const { path, source } of files) {
    const found = linter.verify(source, config).filter(message => {
      if (message.fatal) throw new Error(`${path}:${message.line}: ${message.message}`);
      return message.ruleId === 'complexity';
    }).map(({ line, message }) => {
      const [, kind, name, complexity] = message.match(MESSAGE);
      return { line, name: name || kind.toLowerCase(), complexity: Number(complexity) };
    });
    const seen = new Map();
    for (const { line, name, complexity } of found.sort((a, b) => b.complexity - a.complexity)) {
      const nth = (seen.get(name) || 0) + 1;
      seen.set(name, nth);
      const key = `${path}#${name}${nth > 1 ? `#${nth}` : ''}`;
      counts[key] = complexity;
      details.set(key, `${name} at ${path}:${line} has a complexity of ${complexity}; the limit is ${max}`);
    }
  }
  return { counts, details };
}

await runRatchet(import.meta.url, {
  baselinePath: BASELINE_PATH,
  comment: `Functions over a complexity of ${MAX_COMPLEXITY} when the check arrived. None may be added or grow; after simplifying one, run: ${UPDATE_HINT}. See scripts/check-complexity.mjs.`,
  updateHint: UPDATE_HINT,
  collect: async () => findComplexFunctions(await readSources(SOURCE_GLOBS, IGNORED)),
  describeKey: (key, details) => details.get(key) || key,
  label: 'function complexity',
});
