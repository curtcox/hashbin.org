#!/usr/bin/env node
/**
 * Token-level copy-paste detector over src/, workers/, frontend/js/, scripts/ and spec/ with a no-growth ratchet baseline.
 *
 *   node scripts/check-duplication.mjs                    check for new or growing clones
 *   node scripts/check-duplication.mjs --update-baseline  tighten baseline after removing clones
 *   node scripts/check-duplication.mjs --write-baseline   grandfather current clones (adoption only)
 *   node scripts/check-duplication.mjs --pre-push <remote> <url> < refs
 */
import { createHash } from 'node:crypto';
import * as espree from 'espree';
import { readSources, runRatchet } from './ratchet.mjs';

const BASELINE_PATH = 'scripts/duplication-baseline.json';
const MIN_TOKENS = 50;
const UPDATE_HINT = 'npm run check:duplication -- --update-baseline';
const SOURCE_GLOBS = ['src/**/*.js', 'workers/**/*.js', 'frontend/js/**/*.js', 'scripts/**/*.{js,mjs}', 'spec/**/*.mjs'];
// Tests, third-party code, and copies: domain-migration.js is written from scripts/owned-apps/migration.js,
// and diagram-oauth.js is kept in step with curtcox/modl.
const IGNORED = ['**/*.test.js', 'src/vendor/**', 'workers/run-origin/src/index.js', 'frontend/js/dba-sdk.js',
  'frontend/js/subetha-reports.js', 'frontend/js/domain-migration.js', 'scripts/reports/pages/diagram-oauth.js'];

/**
 * Tokenize a JS module and strip leading `import` statements so repeated import blocks
 * are not reported as duplicated logic.
 * @param {string} source - JavaScript source text
 * @returns {{ tokens: object[], keys: string[] }}
 */
function tokenizeLogic(source) {
  // Espree reads neither `#!` lines nor import attributes.
  const readable = source.replace(/^#!.*/, '').replace(/^(import .*) with \{.*\};$/gm, '$1;');
  const tokens = espree.tokenize(readable, { ecmaVersion: 2022, loc: true });
  let start = 0;
  while (start < tokens.length && tokens[start].type === 'Keyword' && tokens[start].value === 'import') {
    while (start < tokens.length && tokens[start].value !== ';') start++;
    start++;
  }
  const body = tokens.slice(start);
  return { tokens: body, keys: body.map(t => `${t.type}:${t.value}`) };
}

function hashTokens(keys) {
  return createHash('sha256').update(keys.join('\0')).digest('hex').slice(0, 12);
}

/**
 * Find maximal duplicated token sequences across `files` (each `{ path, source }`).
 * Clones are grouped by content fingerprint so unrelated line shifts never cause churn.
 * @param {{ path: string, source: string }[]} files - Source files to scan
 * @param {number} [minTokens] - Minimum token sequence length to flag
 * @returns {{ counts: Record<string, number>, details: Map<string, { tokens: number, locations: string[] }> }}
 */
export function findDuplication(files, minTokens = MIN_TOKENS) {
  const tokenized = [];
  for (const file of files) {
    try {
      tokenized.push({ path: file.path, ...tokenizeLogic(file.source) });
    } catch (error) {
      // A file skipped quietly would never be checked.
      throw new Error(`${file.path}: ${error.message}`, { cause: error });
    }
  }

  const windowIndex = new Map();
  for (let fi = 0; fi < tokenized.length; fi++) {
    const { keys } = tokenized[fi];
    for (let i = 0; i + minTokens <= keys.length; i++) {
      const h = hashTokens(keys.slice(i, i + minTokens));
      const list = windowIndex.get(h);
      if (list) list.push([fi, i]);
      else windowIndex.set(h, [[fi, i]]);
    }
  }

  const groups = new Map();
  for (const occs of windowIndex.values()) {
    if (occs.length < 2) continue;
    for (let a = 0; a < occs.length; a++) {
      for (let b = a + 1; b < occs.length; b++) {
        const [fi1, i1] = occs[a];
        const [fi2, i2] = occs[b];
        if (fi1 === fi2 && Math.abs(i1 - i2) < minTokens) continue;
        const k1 = tokenized[fi1].keys;
        const k2 = tokenized[fi2].keys;
        if (i1 > 0 && i2 > 0 && k1[i1 - 1] === k2[i2 - 1]) continue;

        let len = minTokens;
        while (i1 + len < k1.length && i2 + len < k2.length && k1[i1 + len] === k2[i2 + len]) len++;

        const fp = hashTokens(k1.slice(i1, i1 + len));
        let group = groups.get(fp);
        if (!group) {
          group = { tokens: len, spans: new Map() };
          groups.set(fp, group);
        }
        group.spans.set(`${fi1}:${i1}`, { fi: fi1, start: i1, end: i1 + len });
        group.spans.set(`${fi2}:${i2}`, { fi: fi2, start: i2, end: i2 + len });
      }
    }
  }

  // Drop sub-clone groups whose every occurrence is strictly inside a longer clone's spans.
  const sortedGroups = [...groups.entries()].sort((a, b) => b[1].tokens - a[1].tokens);
  const kept = [];
  for (const [fp, group] of sortedGroups) {
    const spans = [...group.spans.values()];
    const shadowed = kept.some(([, longer]) =>
      longer.tokens > group.tokens &&
      spans.every(s => longer.spansList.some(l => l.fi === s.fi && l.start <= s.start && s.end <= l.end))
    );
    if (!shadowed) kept.push([fp, { ...group, spansList: spans }]);
  }

  const counts = {};
  const details = new Map();
  for (const [fp, group] of kept) {
    const locations = group.spansList
      .map(({ fi, start, end }) => {
        const { path, tokens } = tokenized[fi];
        return `${path}:${tokens[start].loc.start.line}-${tokens[end - 1].loc.end.line}`;
      })
      .sort();
    counts[fp] = locations.length;
    details.set(fp, { tokens: group.tokens, locations });
  }
  return { counts, details };
}

await runRatchet(import.meta.url, {
  baselinePath: BASELINE_PATH,
  comment: `Grandfathered token clones (>= ${MIN_TOKENS} tokens) in src/, workers/, frontend/js/, scripts/ and spec/. Clones may not grow; after deduplicating, run: ${UPDATE_HINT}. See scripts/check-duplication.mjs.`,
  updateHint: UPDATE_HINT,
  collect: async () => findDuplication(await readSources(SOURCE_GLOBS, IGNORED)),
  describeKey: (key, details) => {
    const info = details.get(key);
    return info ? `${key} (${info.tokens} tokens across ${info.locations.join(', ')})` : key;
  },
  label: 'code duplication',
});
