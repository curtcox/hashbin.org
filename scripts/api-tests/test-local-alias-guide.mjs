// Runs the walkthroughs printed in frontend/docs/aliases.html against the local Worker, so the
// requests and answers the guide shows are ones the server really gives.
//
// A walkthrough is a <pre data-walkthrough="…"> block of steps:
//
//   # a comment
//   ana: PUT /api/aliases/corner-cafe/listing
//   { "price_cents": 300 }
//   → 200 { "listing_price_cents": 300 }
//
// The answer shown must be part of the real one. A value in capitals (OFFER_ID) is remembered from
// the answer that first shows it and filled in wherever it is used later. "anyone" sends no
// credentials. Global names get a suffix, so the script can run again on the same database.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { generate256tHash } from '../../src/utils/hash256t.js';

const base = process.env.BASE_URL || 'http://127.0.0.1:8787';
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname), 'The guide runs against a local Worker only');
const stamp = `${Date.now().toString(36)}${crypto.randomUUID().slice(0, 4)}`;
const GLOBAL_NAMES = /\b(corner-cafe|example-home)\b/g;
const VARIABLE = /\b[A-Z][A-Z]*_[A-Z_]+\b/g;
const ONLY_VARIABLE = /^[A-Z][A-Z]*_[A-Z_]+$/;

const unescape = text => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&');

/** The steps of one block: who asks, what for, and the answer shown. */
function parseSteps(block) {
  const steps = [];
  for (const line of block.split('\n')) {
    const start = /^(\w+): (GET|POST|PUT|PATCH|DELETE) (\S+)$/.exec(line);
    if (start) steps.push({ who: start[1], method: start[2], path: start[3], body: '', status: null, answer: '' });
    else if (line.startsWith('→ ')) {
      const [, status, answer] = /^→ (\d{3})\s*(.*)$/.exec(line);
      Object.assign(steps.at(-1), { status: Number(status), answer });
    } else if (line.trim() && !line.startsWith('#')) steps.at(-1)[steps.at(-1).status ? 'answer' : 'body'] += line;
  }
  return steps;
}

async function send({ who, method, path }, body) {
  const response = await fetch(base + path, { method, signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json',
    ...(who === 'anyone' ? {} : { Authorization: `LocalDev guide-${who}-${stamp}` }) }, ...(body ? { body } : {}) });
  return { status: response.status, data: await response.json() };
}

/** `shown` must be part of `real`; names in capitals are remembered. */
function compare(shown, real, variables, where) {
  if (typeof shown === 'string' && ONLY_VARIABLE.test(shown) && !variables.has(shown)) {
    assert.ok(typeof real === 'string' && real, `${where}: no value for ${shown}`);
    variables.set(shown, real);
  } else if (shown && typeof shown === 'object') {
    assert.ok(real && typeof real === 'object', `${where}: expected an object, got ${JSON.stringify(real)}`);
    if (Array.isArray(shown)) assert.equal(real.length, shown.length, `${where}: length`);
    for (const key of Object.keys(shown)) compare(shown[key], real[key], variables, `${where}.${key}`);
  } else assert.equal(real, variables.get(shown) ?? shown, where);
}

const page = await readFile(new URL('../../frontend/docs/aliases.html', import.meta.url), 'utf8');
const blocks = [...page.matchAll(/<pre data-walkthrough="([\w-]+)"><code>([\s\S]*?)<\/code><\/pre>/g)];
assert.ok(blocks.length > 0, 'The guide has no walkthroughs');

const homeCid = await generate256tHash(await readFile(new URL('../../examples/aliases/home.html', import.meta.url)));
const setup = await send({ who: 'alex', method: 'POST', path: `/api/aliases/example-home-${stamp}/claim` },
  JSON.stringify({ cid: homeCid, years: 1, request_id: 'setup' }));
assert.equal(setup.status, 201, JSON.stringify(setup.data));

let count = 0;
for (const [, title, block] of blocks) {
  const variables = new Map([['HOME_CID', homeCid]]);
  const fill = text => text.replace(GLOBAL_NAMES, `$1-${stamp}`).replace(VARIABLE, name => variables.get(name) ?? name);
  for (const step of parseSteps(unescape(block))) {
    const where = `${title}: ${step.who} ${step.method} ${step.path}`;
    assert.ok(step.status, `${where} shows no answer`);
    const real = await send({ ...step, path: fill(step.path) }, fill(step.body));
    assert.equal(real.status, step.status, `${where}: ${JSON.stringify(real.data)}`);
    if (step.answer) compare(JSON.parse(step.answer.replace(GLOBAL_NAMES, `$1-${stamp}`)), real.data, variables, where);
    count++;
  }
}
console.log(`Alias guide: ${count} requests in ${blocks.length} walkthroughs answered as shown.`);
