#!/usr/bin/env node
/**
 * Declarative module-boundary and circular-dependency checker over src/ and workers/
 * with a no-growth ratchet baseline.
 *
 *   node scripts/check-boundaries.mjs                    check layer boundaries and cycles
 *   node scripts/check-boundaries.mjs --update-baseline  tighten baseline after removing cycles/violations
 *   node scripts/check-boundaries.mjs --write-baseline   grandfather existing cycles (adoption only)
 *   node scripts/check-boundaries.mjs --pre-push <remote> <url> < refs
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as espree from 'espree';
import madge from 'madge';
import { glob } from 'tinyglobby';
import { runRatchetCli } from './ratchet.mjs';

export const BASELINE_PATH = 'scripts/boundaries-baseline.json';
const UPDATE_HINT = 'npm run check:boundaries -- --update-baseline';
const SOURCE_GLOBS = ['src/**/*.js', 'workers/**/*.js'];
const IGNORED = ['**/*.test.js', 'src/vendor/**', 'workers/run-origin/src/index.js'];

/** Classify a repository-relative file path into its architectural layer. */
export function layerOf(path) {
  if (path.startsWith('workers/')) return 'workers';
  const parts = path.split('/');
  if (parts[0] !== 'src') return 'other';
  if (parts[1] === 'durable-objects' && parts[2] === 'clients') return 'do-clients';
  if (parts[1] === 'durable-objects') return 'do-impl';
  if (parts.length === 2) return 'root';
  return parts[1];
}

/**
 * Declarative module import rules. Every relative or package import in src/ and workers/
 * is checked against these rules.
 */
export const BOUNDARY_RULES = [
  {
    id: 'clerk-provider-only',
    test: (from, specifier) => specifier === '@clerk/backend' && !from.startsWith('src/providers/sign-in/'),
    message: 'Import @clerk/backend only from src/providers/sign-in/.',
  },
  {
    id: 'do-clients-leaf',
    test: (from, _spec, target) => Boolean(target) && layerOf(from) === 'do-clients' && layerOf(target) !== 'do-clients',
    message: 'src/durable-objects/clients/ modules may only import other client helpers.',
  },
  {
    id: 'pricing-pure',
    test: (from, _spec, target) => Boolean(target) && layerOf(from) === 'pricing' && !['pricing', 'utils'].includes(layerOf(target)),
    message: 'src/pricing/ modules may only import src/pricing/ or src/utils/.',
  },
  {
    id: 'utils-no-api-or-do',
    test: (from, _spec, target) =>
      Boolean(target) && layerOf(from) === 'utils' &&
      ((layerOf(target) === 'api' && target !== 'src/api/conventions.js') || layerOf(target) === 'do-impl'),
    message: 'src/utils/ modules may not import src/api/ handlers or Durable Object implementations.',
  },
  {
    id: 'providers-no-api-or-do',
    test: (from, _spec, target) =>
      Boolean(target) && layerOf(from) === 'providers' &&
      ((layerOf(target) === 'api' && target !== 'src/api/conventions.js') || layerOf(target) === 'do-impl'),
    message: 'src/providers/ modules may not import src/api/ handlers or Durable Object implementations.',
  },
  {
    id: 'workers-no-api-or-do',
    test: (from, _spec, target) =>
      Boolean(target) && layerOf(from) === 'workers' && ['api', 'do-impl'].includes(layerOf(target)),
    message: 'Auxiliary workers/ may not import src/api/ handlers or Durable Object implementations.',
  },
];

function resolveRelative(from, specifier) {
  if (!specifier.startsWith('.')) return null;
  return new URL(specifier, `file:///${from}`).pathname.slice(1);
}

/**
 * Extract all static import/re-export specifiers from a JS module.
 * @param {string} source - Module source text
 * @returns {string[]}
 */
export function extractImports(source) {
  let ast;
  try {
    ast = espree.parse(source, { ecmaVersion: 2022, sourceType: 'module' });
  } catch {
    return [];
  }
  const specs = [];
  for (const node of ast.body) {
    if (node.source && typeof node.source.value === 'string') specs.push(node.source.value);
  }
  return specs;
}

/**
 * Evaluate declarative module boundary rules over `files` (`{ path, source }[]`).
 * @param {{ path: string, source: string }[]} files - Source files to inspect
 * @returns {{ counts: Record<string, number>, details: Map<string, string> }}
 */
export function checkLayerBoundaries(files) {
  const counts = {};
  const details = new Map();
  for (const { path, source } of files) {
    for (const specifier of extractImports(source)) {
      const target = resolveRelative(path, specifier);
      for (const rule of BOUNDARY_RULES) {
        if (rule.test(path, specifier, target)) {
          const key = `boundary:${rule.id}:${path}->${target || specifier}`;
          counts[key] = 1;
          details.set(key, `${path} imports ${target || specifier} (${rule.message})`);
        }
      }
    }
  }
  return { counts, details };
}

/** Canonicalize a cycle array so rotation order never changes its key. */
export function canonicalCycleKey(cycle) {
  const minIdx = cycle.reduce((best, cur, idx) => (cur < cycle[best] ? idx : best), 0);
  const rotated = [...cycle.slice(minIdx), ...cycle.slice(0, minIdx)];
  return `cycle:${rotated.join('->')}`;
}

async function collectRepoBoundaries() {
  const paths = (await glob(SOURCE_GLOBS, { ignore: IGNORED })).sort();
  const files = paths.map(path => ({ path, source: readFileSync(path, 'utf8') }));
  const { counts, details } = checkLayerBoundaries(files);

  const graph = await madge('src', {
    fileExtensions: ['js'],
    excludeRegExp: [/\.test\.js$/, /(^|\/)vendor\//],
  });
  for (const cycle of graph.circular()) {
    const key = canonicalCycleKey(cycle);
    counts[key] = 1;
    details.set(key, `circular import ${cycle.join(' -> ')} -> ${cycle[0]}`);
  }
  return { counts, details };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  process.exitCode = await runRatchetCli({
    argv: process.argv.slice(2),
    baselinePath: BASELINE_PATH,
    comment: `Grandfathered module boundary violations and circular imports in src/ and workers/. None may be added; after breaking a cycle, run: ${UPDATE_HINT}. See scripts/check-boundaries.mjs.`,
    updateHint: UPDATE_HINT,
    collect: collectRepoBoundaries,
    describeKey: (key, details) => details.get(key) || key,
    label: 'module boundary',
  });
}
