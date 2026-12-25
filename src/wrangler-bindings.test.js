import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as worker from './index.js';

function boundClasses(config) {
  const toml = readFileSync(new URL(`../${config}`, import.meta.url), 'utf8');
  return [...toml.matchAll(/^class_name = "(\w+)"/gm)].map(match => match[1]).sort();
}

/** Classes that exist once every migration has run. */
function migratedClasses(config) {
  const toml = readFileSync(new URL(`../${config}`, import.meta.url), 'utf8');
  const classes = new Set();
  for (const [, kind, names] of toml.matchAll(/^(new_sqlite_classes|deleted_classes) = (\[.*\])/gm)) {
    for (const name of JSON.parse(names)) kind === 'deleted_classes' ? classes.delete(name) : classes.add(name);
  }
  return [...classes].sort();
}

// Durable Object classes are the exported classes; the default export is the fetch/scheduled handler.
const exportedClasses = Object.entries(worker)
  .filter(([name, value]) => name !== 'default' && typeof value === 'function' && /^class\b/.test(value.toString()))
  .map(([name]) => name)
  .sort();

describe('Durable Object bindings', () => {
  it('binds every exported Durable Object class in wrangler.toml', () => {
    expect(boundClasses('wrangler.toml')).toEqual(exportedClasses);
  });

  it.each(['wrangler.toml', 'wrangler.local.toml'])('%s migrations create exactly the exported classes, less those deleted', config => {
    expect(migratedClasses(config)).toEqual(exportedClasses);
  });

  it('binds the same classes locally as in production', () => {
    expect(boundClasses('wrangler.local.toml')).toEqual(boundClasses('wrangler.toml'));
  });
});

describe('Workers runtime', () => {
  const runtimeOf = config => readFileSync(new URL(`../${config}`, import.meta.url), 'utf8').match(/^compatibility_(date|flags) = .*$/gm);

  it.each(['', 'workers/256t-content/', 'workers/run-origin/'])('%swrangler.local.toml runs the behaviour production does', dir => {
    expect(runtimeOf(`${dir}wrangler.local.toml`)).toEqual(runtimeOf(`${dir}wrangler.toml`));
  });
});
