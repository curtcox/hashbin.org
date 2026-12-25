#!/usr/bin/env node
/**
 * Function complexity checker over src/, workers/, frontend/js/, scripts/ and spec/ with a no-growth
 * ratchet baseline. A function's complexity is one plus its decision points: branches, loops, cases, catches
 * and `&&`, `||`, `??`. It is counted here, not by ESLint, whose count changes between versions.
 *
 *   node scripts/check-complexity.mjs                    check for functions over the limit
 *   node scripts/check-complexity.mjs --update-baseline  tighten baseline after simplifying one
 *   node scripts/check-complexity.mjs --write-baseline   grandfather existing functions (adoption only)
 *   node scripts/check-complexity.mjs --pre-push <remote> <url> < refs
 */
import { parseModule, walk } from './ast.mjs';
import { readSources, runRatchet } from './ratchet.mjs';

const MAX_COMPLEXITY = 25;
const BASELINE_PATH = 'scripts/complexity-baseline.json';
const UPDATE_HINT = 'npm run check:complexity -- --update-baseline';
const SOURCE_GLOBS = ['src/**/*.js', 'workers/**/*.js', 'frontend/js/**/*.js', 'scripts/**/*.{js,mjs}', 'spec/**/*.mjs'];
// Tests, and third-party and ported code
const IGNORED = ['**/*.test.js', 'src/vendor/**', 'frontend/js/dba-sdk.js', 'frontend/js/subetha-reports.js', 'scripts/reports/pages/diagram-oauth.js'];
const FUNCTION = /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/;
const BRANCH = /^(IfStatement|ConditionalExpression|LogicalExpression|ForStatement|ForInStatement|ForOfStatement|WhileStatement|DoWhileStatement|CatchClause)$/;
const isDecision = node => BRANCH.test(node.type) || (node.type === 'SwitchCase' && node.test) ||
  (node.type === 'AssignmentExpression' && /^(&&|\|\||\?\?)=$/.test(node.operator));

/** Decision points in one function, leaving out the functions inside it. */
function complexityOf(fn) {
  let complexity = 1;
  walk(fn, node => {
    if (node !== fn && FUNCTION.test(node.type)) return false;
    if (isDecision(node)) complexity++;
  });
  return complexity;
}

/** A function's own name, or that of the method, property or variable holding it. */
function nameOf(fn, parent) {
  const name = fn.id ?? parent?.key ?? (parent?.type === 'VariableDeclarator' ? parent.id : null);
  return name?.name ?? name?.value ?? 'anonymous';
}

/**
 * Find functions over `max`, keyed `path#name`; further ones of the same name get `#2`, `#3`, most
 * complex first, so a key doesn't change when lines move.
 * @param {{ path: string, source: string }[]} files
 * @param {number} [max]
 * @returns {{ counts: Record<string, number>, details: Map<string, string> }}
 */
export function findComplexFunctions(files, max = MAX_COMPLEXITY) {
  const counts = {};
  const details = new Map();
  for (const { path, source } of files) {
    const found = [];
    walk(parseModule(source, path), (node, parent) => {
      if (FUNCTION.test(node.type)) found.push({ name: nameOf(node, parent), line: node.loc.start.line, complexity: complexityOf(node) });
    });
    const seen = new Map();
    for (const { name, line, complexity } of found.filter(fn => fn.complexity > max).sort((a, b) => b.complexity - a.complexity)) {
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
