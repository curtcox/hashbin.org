/**
 * Shared no-growth ratchet baseline helpers for repository quality checks.
 * Modeled after scripts/check-file-sizes.mjs: grandfathered violations may only shrink
 * or disappear, never grow or be added.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { glob } from 'tinyglobby';
import { isMain } from './cli.mjs';

const ZERO_SHA = /^0+$/;

/** Return a copy of `object` with keys sorted lexicographically. */
function sortKeys(object) {
  return Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * Compare current violations against a ratcheted baseline.
 * @param {Record<string, number>} current - Key -> current count/size (> 0)
 * @param {Record<string, number>} baseline - Key -> grandfathered maximum count/size
 * @returns {{ added: { key: string, value: number }[], grew: { key: string, value: number, allowed: number }[], stale: { key: string, allowed: number, value: number | undefined, reason: 'fixed' | 'shrank' }[] }}
 */
export function checkRatchet(current, baseline) {
  const added = [];
  const grew = [];
  const stale = [];
  for (const [key, value] of Object.entries(current)) {
    const allowed = baseline[key];
    if (allowed === undefined) added.push({ key, value });
    else if (value > allowed) grew.push({ key, value, allowed });
  }
  for (const [key, allowed] of Object.entries(baseline)) {
    const value = current[key];
    if (value === undefined) stale.push({ key, allowed, value: undefined, reason: 'fixed' });
    else if (value < allowed) stale.push({ key, allowed, value, reason: 'shrank' });
  }
  return { added, grew, stale };
}

/**
 * Lower or drop baseline entries to lock in improvements; never adds or raises entries.
 * @param {Record<string, number>} current - Current violations
 * @param {Record<string, number>} baseline - Existing baseline
 * @returns {Record<string, number>} Tightened baseline
 */
export function tightenRatchet(current, baseline) {
  const next = {};
  for (const [key, allowed] of Object.entries(baseline)) {
    const value = current[key];
    if (value !== undefined && value > 0) next[key] = Math.min(value, allowed);
  }
  return sortKeys(next);
}

/**
 * Grandfather every current violation (used only when adopting a new check).
 * @param {Record<string, number>} current - Current violations
 * @returns {Record<string, number>} Full baseline
 */
export function grandfatherRatchet(current) {
  return sortKeys(current);
}

/**
 * Find entries added or raised between `before` and `after`.
 * @param {Record<string, number>} before - Baseline at remote base
 * @param {Record<string, number>} after - Baseline at pushed tip
 * @returns {{ key: string, before: number | undefined, after: number }[]}
 */
export function findRatchetLoosening(before, after) {
  return Object.entries(after)
    .filter(([key, value]) => before[key] === undefined || value > before[key])
    .map(([key, value]) => ({ key, before: before[key], after: value }));
}

/** Run git and return its output. */
export function git(args, options = {}) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options });
}

function exists(sha) {
  try {
    git(['cat-file', '-e', `${sha}^{commit}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function remoteDefaultSha(remote) {
  try {
    return git(['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/HEAD`], { stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

/**
 * The refs a push updates, from the lines git gives a pre-push hook (deleted refs are left out).
 * @param {string} remote - Remote name
 * @param {string} input - The hook's standard input
 * @returns {{ localRef: string, localSha: string, base: string, baselineBase: string }[]} `base` is the commit the remote
 *   has ('' for a new branch); `baselineBase` falls back to the remote's default branch, where a new one will be merged
 */
export function pushedRefs(remote, input) {
  const refs = [];
  for (const line of input.split('\n')) {
    const [localRef, localSha, , remoteSha] = line.trim().split(/\s+/);
    if (!localSha || ZERO_SHA.test(localSha)) continue;
    const base = remoteSha && !ZERO_SHA.test(remoteSha) && exists(remoteSha) ? remoteSha : '';
    refs.push({ localRef, localSha, base, baselineBase: base || remoteDefaultSha(remote) });
  }
  return refs;
}

/**
 * Read the source files a check covers.
 * @param {string[]} globs
 * @param {string[]} ignore
 * @returns {Promise<{ path: string, source: string }[]>} Sorted by path
 */
export async function readSources(globs, ignore) {
  const paths = (await glob(globs, { ignore })).sort();
  return paths.map(path => ({ path, source: readFileSync(path, 'utf8') }));
}

/** Read the `entries` map from a baseline JSON file (returns `{}` if missing). */
function readBaselineFile(baselinePath) {
  try {
    return JSON.parse(readFileSync(baselinePath, 'utf8')).entries || {};
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

/** Read a baseline file at a git commit SHA, or null if absent at that commit. */
function readBaselineAt(sha, baselinePath) {
  try {
    const text = git(['show', `${sha}:${baselinePath}`], { stdio: ['ignore', 'pipe', 'ignore'] });
    return JSON.parse(text).entries || {};
  } catch {
    return null;
  }
}

/** Write a baseline JSON file with sorted keys. */
function writeBaselineFile(baselinePath, comment, entries) {
  const document = { comment, entries: sortKeys(entries) };
  writeFileSync(baselinePath, `${JSON.stringify(document, null, 2)}\n`);
}

/**
 * Run a check's command line (`--update-baseline`, `--write-baseline`, `--pre-push`, or the default tree check)
 * when its script is the program, and set the exit code.
 * @param {string} moduleUrl - The check's `import.meta.url`
 * @param {object} config - Check configuration
 */
export async function runRatchet(moduleUrl, config) {
  if (isMain(moduleUrl)) process.exitCode = await runCli(process.argv.slice(2), config);
}

/** @returns {Promise<number>} Exit code (0 on pass, 1 on failure, 2 on bad CLI usage) */
async function runCli(argv, config) {
  const { baselinePath, comment, updateHint, collect, describeKey, label } = config;
  const [mode, ...rest] = argv;

  const runCheck = async () => {
    const { counts, details } = await collect();
    const baseline = readBaselineFile(baselinePath);
    const { added, grew, stale } = checkRatchet(counts, baseline);
    const problems = added.length + grew.length + stale.length;
    if (problems) {
      for (const item of added) {
        console.error(`✗ New ${label}: ${describeKey(item.key, details)} (count ${item.value}).`);
      }
      for (const item of grew) {
        console.error(`✗ ${label} grew: ${describeKey(item.key, details)} (${item.value} > baseline ${item.allowed}).`);
      }
      for (const item of stale) {
        const now = item.reason === 'fixed' ? 'is now fixed' : `shrank to ${item.value}`;
        console.error(`✗ ${label} ${item.key} ${now} (baseline ${item.allowed}). Lock in the improvement: ${updateHint}`);
      }
      return 1;
    }
    const ratcheted = Object.keys(baseline).length;
    console.log(`✓ ${label} check passed${ratcheted ? ` (${ratcheted} ratcheted in ${baselinePath})` : ''}.`);
    return 0;
  };

  if (mode === '--pre-push') {
    const remote = rest[0] || 'origin';
    let loosenedAny = false;
    for (const { localRef, localSha, baselineBase } of pushedRefs(remote, readFileSync(0, 'utf8'))) {
      const tipBaseline = readBaselineAt(localSha, baselinePath) || {};
      const baseBaseline = (baselineBase && readBaselineAt(baselineBase, baselinePath)) || tipBaseline;
      const loosened = findRatchetLoosening(baseBaseline, tipBaseline);
      for (const item of loosened) {
        const change = item.before === undefined ? `adds ${item.key}` : `raises ${item.key} from ${item.before} to ${item.after}`;
        console.error(`✗ ${localRef}: ${baselinePath} ${change}. The ratchet only moves down.`);
        loosenedAny = true;
      }
    }
    const treeCode = await runCheck();
    return loosenedAny || treeCode ? 1 : 0;
  }

  if (mode === '--update-baseline') {
    const before = readBaselineFile(baselinePath);
    const { counts } = await collect();
    const after = tightenRatchet(counts, before);
    writeBaselineFile(baselinePath, comment, after);
    console.log(`Baseline tightened: ${Object.keys(before).length} → ${Object.keys(after).length} ratcheted entries.`);
    return runCheck();
  }

  if (mode === '--write-baseline') {
    const { counts } = await collect();
    const entries = grandfatherRatchet(counts);
    writeBaselineFile(baselinePath, comment, entries);
    console.log(`Baseline written with ${Object.keys(entries).length} grandfathered entries in ${baselinePath}.`);
    return 0;
  }

  if (mode && mode !== '--all') {
    console.error(`Unknown option ${mode}. Use --update-baseline, --write-baseline, or --pre-push.`);
    return 2;
  }

  return runCheck();
}
