import { describe, expect, it, vi } from 'vitest';
import { readVectors, runVector, substitute } from './run-vectors.mjs';

// The vectors run against a live server in CI (scripts/check-conformance.mjs). These tests keep
// the suites well formed and prove the runner fails when a server answers wrongly.

const STEP_FIELDS = new Set(['as', 'method', 'path', 'json', 'text', 'repeat', 'type', 'headers', 'expect', 'capture']);

describe('conformance vectors', () => {
  const vectors = readVectors();

  it('cover the four areas of the protocol', () => {
    expect(new Set(vectors.map(v => v.suite))).toEqual(new Set(['aliases.json', 'publish.json', 'retention.json', 'upload.json']));
  });

  it('say what they test and use only known step fields', () => {
    for (const vector of vectors) {
      expect(vector.id).toMatch(/^[a-z0-9-]+$/);
      expect(vector.says, vector.id).toMatch(/\.$/);
      expect(vector.steps.length, vector.id).toBeGreaterThan(0);
      for (const step of vector.steps) {
        for (const key of Object.keys(step)) expect(STEP_FIELDS.has(key), `${vector.id}: ${key}`).toBe(true);
        expect(step.path, vector.id).toMatch(/^\//);
        expect(Number.isInteger(step.expect?.status), vector.id).toBe(true);
      }
    }
  });

  it('use only variables a run defines or an earlier step captures', () => {
    for (const vector of vectors) {
      const known = new Set(['run']);
      for (const step of vector.steps) {
        for (const [, name] of JSON.stringify(step).matchAll(/\{\{([\w-]+)\}\}/g)) expect(known.has(name), `${vector.id}: ${name}`).toBe(true);
        for (const name of Object.keys(step.capture ?? {})) known.add(name);
      }
    }
  });
});

describe('runner', () => {
  const answer = (status, body) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const adapter = (fetch) => ({ origin: 'http://server.test', headers: id => ({ Authorization: `Test ${id}` }), cid: async bytes => `cid-${bytes.length}`, fetch });

  it('keeps a whole-variable substitution typed', () => {
    const vars = new Map([['n', 5], ['s', 'x']]);
    expect(substitute({ a: '{{n}}', b: 'v{{n}}{{s}}' }, vars)).toEqual({ a: 5, b: 'v5x' });
  });

  it('passes a matching answer and signs in a fresh identity per run', async () => {
    const seen = [];
    const fetch = async (url, init) => { seen.push(init.headers.Authorization); return answer(201, { cid: 'cid-3', n: 2 })(); };
    const vector = { id: 'v', steps: [{ as: 'alice', method: 'POST', path: '/x', text: 'abc', expect: { status: 201, body: { cid: { $cid_of_request: true }, n: { $min: 2 } } } }] };
    expect(await runVector(vector, adapter(fetch))).toEqual([]);
    expect(await runVector(vector, adapter(fetch))).toEqual([]);
    expect(seen[0]).toMatch(/^Test c[0-9a-f]{12}-alice$/);
    expect(seen[0]).not.toBe(seen[1]);
  });

  it('reports a wrong status, a wrong field, a wrong CID and a bare error', async () => {
    const step = { path: '/x', text: 'abc', expect: { status: 201, body: { cid: { $cid_of_request: true } } } };
    expect(await runVector({ id: 'v', steps: [step] }, adapter(answer(200, { cid: 'cid-3' })))).toEqual(['v step 1.status: expected 201, got 200']);
    expect((await runVector({ id: 'v', steps: [step] }, adapter(answer(201, { cid: 'other' }))))[0]).toMatch(/CID of the request bytes/);
    const errorStep = { path: '/x', expect: { status: 400 } };
    expect(await runVector({ id: 'v', steps: [errorStep] }, adapter(answer(400, { message: 'no code' })))).toEqual(['v step 1: errors are JSON with an error string']);
  });

  it('checks calendar months and captured values', async () => {
    const start = '2027-01-31T00:00:00.000Z';
    const fetch = async (url) => (url.pathname === '/a' ? answer(200, { t: start }) : answer(200, { t: '2027-03-03T00:00:00.000Z' }))();
    const ok = { id: 'v', steps: [{ path: '/a', expect: { status: 200 }, capture: { t: 'body.t' } }, { path: '/b', expect: { status: 200, body: { t: { $months_after: { from: '{{t}}', months: 1 } } } } }] };
    expect(await runVector(ok, adapter(fetch))).toEqual([]);
    ok.steps[1].expect.body.t.$months_after.months = 3;
    expect((await runVector(ok, adapter(fetch)))[0]).toMatch(/expected about 2027-04-30/);
  });

  it('accepts a server that stops at the month\'s last day, counting from now', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T16:22:55.946Z'), toFake: ['Date'] });
    try {
      const vector = { id: 'v', steps: [{ path: '/a', expect: { status: 200, body: { t: { $months_after: { from: 'now', months: 2 } } } } }] };
      expect(await runVector(vector, adapter(answer(200, { t: '2027-02-28T16:22:55.923Z' })))).toEqual([]);
      expect((await runVector(vector, adapter(answer(200, { t: '2027-01-31T16:22:55.923Z' }))))[0]).toMatch(/expected about 2027-02-28/);
    } finally {
      vi.useRealTimers();
    }
  });
});
