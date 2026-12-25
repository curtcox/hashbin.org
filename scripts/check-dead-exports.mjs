#!/usr/bin/env node
/**
 * Finds exports nothing imports in src/, workers/, scripts/ and frontend/js/. Drop the `export`
 * when only its own file uses it (ESLint then flags it once unused); otherwise delete it.
 *
 *   node scripts/check-dead-exports.mjs                    check for dead exports
 *   node scripts/check-dead-exports.mjs --pre-push <remote> <url> < refs
 *
 * An import from a test counts as a use. There is no baseline: none were left when it was adopted.
 */
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as espree from 'espree';
import { glob } from 'tinyglobby';
import { runRatchetCli } from './ratchet.mjs';

const CHECKED = ['src/**/*.js', 'workers/**/*.js', 'scripts/**/*.{js,mjs}', 'frontend/js/**/*.js'];
const IMPORTERS = [...CHECKED, 'frontend/**/*.{js,html}', 'tests/**/*.{js,mjs}', 'test-utils/**/*.js', 'spec/**/*.mjs', '*.{js,mjs}'];
// Third-party, released or generated (scripts/install-owned-app-notices.mjs) files
const IGNORED = ['**/node_modules/**', 'src/vendor/**', 'frontend/js/dba-sdk.js', 'frontend/js/subetha-reports.js', 'frontend/js/domain-migration.js', 'frontend/sdk/v*/**'];
// Cloudflare loads these by name (handlers and Durable Object classes)
const ENTRY_POINTS = new Set(['src/index.js', 'workers/256t-content/src/index.js', 'workers/run-origin/src/index.js']);
const TEST_FILE = /\.(test|spec)\.m?js$/;
const MODULE_SCRIPT = /<script\b[^>]*type="module"[^>]*>([\s\S]*?)<\/script>/g;
const EVERYTHING = '*';

/** Parse a module. espree 9 can't read `#!` lines or import attributes, which don't matter here. */
function parse(source, path) {
  try {
    return espree.parse(source.replace(/^#!/, '//').replace(/\bwith\s*\{\s*type:\s*'json'\s*\}/g, ''), { ecmaVersion: 2022, sourceType: 'module' });
  } catch (error) {
    throw new Error(`${path}:${error.lineNumber}: ${error.message}`);
  }
}

function walk(node, visit) {
  if (!node || typeof node.type !== 'string') return;
  visit(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(child => walk(child, visit));
    else if (value && typeof value === 'object') walk(value, visit);
  }
}

/** The repository path an import names: relative, or absolute from the site root (frontend/). */
function resolve(from, specifier) {
  if (typeof specifier !== 'string') return null;
  const path = specifier.replace(/[?#].*$/, '');
  if (path.startsWith('/')) return posix.join('frontend', path);
  return path.startsWith('.') ? posix.normalize(posix.join(posix.dirname(from), path)) : null;
}

const nameOf = node => node.name ?? node.value;

function importsOf(ast, path) {
  const uses = [];
  walk(ast, node => {
    const target = node.source && resolve(path, node.source.value);
    if (!target) return;
    if (node.type === 'ImportDeclaration') {
      for (const item of node.specifiers) {
        uses.push([target, item.type === 'ImportSpecifier' ? nameOf(item.imported) : item.type === 'ImportDefaultSpecifier' ? 'default' : EVERYTHING]);
      }
    } else if (node.type === 'ExportNamedDeclaration') {
      for (const item of node.specifiers) uses.push([target, nameOf(item.local)]);
    } else if (node.type === 'ExportAllDeclaration' || node.type === 'ImportExpression') {
      uses.push([target, EVERYTHING]);
    }
  });
  return uses;
}

function exportsOf(ast) {
  const names = [];
  for (const node of ast.body) {
    if (node.type === 'ExportDefaultDeclaration') names.push('default');
    if (node.type !== 'ExportNamedDeclaration') continue;
    names.push(...node.specifiers.map(item => nameOf(item.exported)));
    if (node.declaration?.id) names.push(node.declaration.id.name);
    for (const item of node.declaration?.declarations || []) {
      if (item.id.type === 'Identifier') names.push(item.id.name);
    }
  }
  return names;
}

/**
 * Find exports of checked files that no file imports.
 * @param {{ path: string, source: string, checked: boolean }[]} files - Every file that may import; `checked` ones are reported on
 * @returns {{ counts: Record<string, number>, details: Map<string, string> }}
 */
export function findDeadExports(files) {
  const used = new Set();
  const exported = [];
  for (const { path, source, checked } of files) {
    const scripts = path.endsWith('.html') ? [...source.matchAll(MODULE_SCRIPT)].map(match => match[1]) : [source];
    for (const script of scripts) {
      const ast = parse(script, path);
      for (const [target, name] of importsOf(ast, path)) used.add(`${target}#${name}`);
      if (checked) exported.push(...exportsOf(ast).map(name => [path, name]));
    }
  }
  const counts = {};
  const details = new Map();
  for (const [path, name] of exported) {
    if (used.has(`${path}#${name}`) || used.has(`${path}#${EVERYTHING}`)) continue;
    counts[`${path}#${name}`] = 1;
    details.set(`${path}#${name}`, `${path} exports ${name}, which nothing imports`);
  }
  return { counts, details };
}

async function collectDeadExports() {
  const checked = new Set((await glob(CHECKED, { ignore: IGNORED })).filter(path => !TEST_FILE.test(path) && !ENTRY_POINTS.has(path)));
  const paths = (await glob(IMPORTERS, { ignore: IGNORED })).sort();
  return findDeadExports(paths.map(path => ({ path, source: readFileSync(path, 'utf8'), checked: checked.has(path) })));
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  process.exitCode = await runRatchetCli({
    argv: process.argv.slice(2),
    baselinePath: 'scripts/dead-exports-baseline.json',
    comment: 'Exports nothing imports. See scripts/check-dead-exports.mjs.',
    updateHint: 'npm run check:dead-exports -- --update-baseline',
    collect: collectDeadExports,
    describeKey: (key, details) => details.get(key) || key,
    label: 'dead export',
  });
}
