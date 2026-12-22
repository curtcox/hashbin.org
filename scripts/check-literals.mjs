#!/usr/bin/env node
/**
 * Repeated numeric constant & money/unit literal checker over src/ and workers/
 * with a no-growth ratchet baseline.
 *
 *   node scripts/check-literals.mjs                    check for new repeated constants
 *   node scripts/check-literals.mjs --update-baseline  tighten baseline after deduplicating constants
 *   node scripts/check-literals.mjs --write-baseline   grandfather existing repeated constants (adoption only)
 *   node scripts/check-literals.mjs --pre-push <remote> <url> < refs
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as espree from 'espree';
import { glob } from 'tinyglobby';
import { runRatchetCli } from './ratchet.mjs';

export const BASELINE_PATH = 'scripts/literals-baseline.json';
const UPDATE_HINT = 'npm run check:literals -- --update-baseline';
const SOURCE_GLOBS = ['src/**/*.js', 'workers/**/*.js'];
const IGNORED = ['**/*.test.js', 'src/vendor/**', 'workers/run-origin/src/index.js'];

const UPPER_CONST = /^[A-Z][A-Z0-9_]{2,}$/;
const UNIT_FAMILIES = [
  ['ms', /(_MS|^DAY$|^HOUR$|^MINUTE$|^SECOND$)$/],
  ['s', /_SECONDS$/],
  ['days', /_DAYS$/],
  ['hours', /_HOURS$/],
  ['cents', /_CENTS$/],
  ['microdollars', /(_MICRODOLLARS|^MICRO_PER_|^MICROS_PER_)/],
  ['bytes', /(_BYTES|_KIB|_MIB|^KIB$|^MIB$)$/],
];
const MIN_UNIT_VALUE = 1000;

function unitFamilyOf(name) {
  for (const [family, pattern] of UNIT_FAMILIES) {
    if (pattern.test(name)) return family;
  }
  return null;
}

/** Evaluate a pure numeric literal or constant arithmetic AST expression, or return null. */
export function evalNumeric(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'number' && Number.isFinite(node.value)) {
    return node.value;
  }
  if (node.type === 'UnaryExpression' && (node.operator === '-' || node.operator === '+')) {
    const inner = evalNumeric(node.argument);
    return inner === null ? null : (node.operator === '-' ? -inner : inner);
  }
  if (node.type === 'BinaryExpression') {
    const left = evalNumeric(node.left);
    const right = evalNumeric(node.right);
    if (left === null || right === null) return null;
    if (node.operator === '*') return left * right;
    if (node.operator === '/') return right === 0 ? null : left / right;
    if (node.operator === '+') return left + right;
    if (node.operator === '-') return left - right;
  }
  return null;
}

/**
 * Find repeated module-level `UPPER_CASE` numeric constants across `files` (`{ path, source }[]`).
 * Flags:
 *   1. Identical `NAME=value` declared in more than one file (e.g., `MICRO_PER_CENT = 10_000` x5).
 *   2. Unit-named constants (`*_MS`, `*_CENTS`, `*_MICRODOLLARS`, `DAY`, etc.) sharing the same
 *      value >= 1000 across multiple files under distinct names (e.g., `DAY` and `DAY_MS = 86400000`).
 * @param {{ path: string, source: string }[]} files - Source files to inspect
 * @returns {{ counts: Record<string, number>, details: Map<string, string> }}
 */
export function findRepeatedLiterals(files) {
  const byNameValue = new Map();
  const byUnitValue = new Map();

  for (const { path, source } of files) {
    let ast;
    try {
      ast = espree.parse(source, { ecmaVersion: 2022, sourceType: 'module' });
    } catch {
      continue;
    }
    for (const node of ast.body) {
      const decl = node.type === 'ExportNamedDeclaration' ? node.declaration : node;
      if (decl?.type !== 'VariableDeclaration' || decl.kind !== 'const') continue;
      for (const item of decl.declarations) {
        if (item.id?.type !== 'Identifier' || !UPPER_CONST.test(item.id.name)) continue;
        const value = evalNumeric(item.init);
        if (value === null) continue;
        const name = item.id.name;
        const nvKey = `const:${name}=${value}`;
        if (!byNameValue.has(nvKey)) byNameValue.set(nvKey, new Set());
        byNameValue.get(nvKey).add(path);

        const family = unitFamilyOf(name);
        if (family && Math.abs(value) >= MIN_UNIT_VALUE) {
          const uKey = `unit:${family}:${value}`;
          if (!byUnitValue.has(uKey)) byUnitValue.set(uKey, new Map());
          byUnitValue.get(uKey).set(`${path}:${name}`, path);
        }
      }
    }
  }

  const counts = {};
  const details = new Map();
  const coveredFileSets = new Set();

  for (const [key, fileSet] of byNameValue) {
    if (fileSet.size < 2) continue;
    const sortedFiles = [...fileSet].sort();
    counts[key] = sortedFiles.length;
    details.set(key, `${key} defined in ${sortedFiles.join(', ')}`);
    coveredFileSets.add(`${key.split('=')[1]}::${sortedFiles.join('|')}`);
  }

  for (const [key, entryMap] of byUnitValue) {
    const distinctFiles = [...new Set(entryMap.values())].sort();
    if (distinctFiles.length < 2) continue;
    const value = key.split(':').at(-1);
    if (coveredFileSets.has(`${value}::${distinctFiles.join('|')}`)) continue;
    counts[key] = distinctFiles.length;
    details.set(key, `${key} unit literal repeated in ${[...entryMap.keys()].sort().join(', ')}`);
  }

  return { counts, details };
}

async function collectRepoLiterals() {
  const paths = (await glob(SOURCE_GLOBS, { ignore: IGNORED })).sort();
  const files = paths.map(path => ({ path, source: readFileSync(path, 'utf8') }));
  return findRepeatedLiterals(files);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  process.exitCode = await runRatchetCli({
    argv: process.argv.slice(2),
    baselinePath: BASELINE_PATH,
    comment: `Grandfathered repeated numeric/unit constants in src/ and workers/. None may be added or copied further; after deduplicating, run: ${UPDATE_HINT}. See scripts/check-literals.mjs.`,
    updateHint: UPDATE_HINT,
    collect: collectRepoLiterals,
    describeKey: (key, details) => details.get(key) || key,
    label: 'repeated literal',
  });
}
