import { afterEach, expect, it, vi } from 'vitest';
import { setupDba } from '../../test-utils/dba-fixture.js';
import { generate256tHash } from '../utils/hash256t.js';
import { authenticate } from './middleware.js';

afterEach(() => vi.unstubAllGlobals());

it('matches a CID-only writing grant offline only on its exact raw upload route', async () => {
  const t = await setupDba(); await t.link();
  const cid = await generate256tHash(new TextEncoder().encode('PRACTICE '.repeat(10)));
  const other = await generate256tHash(new TextEncoder().encode('DIFFERENT '.repeat(10)));
  const credential = await t.issue([{ actions: ['hashbin:content:write'], resources: [cid] }]);
  for (const [path, allowed] of [[`/api/content/${cid}/upload`, true], [`/api/content/${other}/upload`, false],
    ['/api/content', false], [`/api/content/${cid}/steps`, false], [`/api/content/${cid}/provenance`, false]]) {
    const auth = await authenticate(await t.dbaRequest(credential, { method: 'POST', path }), t.env);
    expect(auth.authenticated).toBe(true);
    expect(auth.user.scopes.includes('content:write'), path).toBe(allowed);
  }
});

it('sends the exact CID to DBA gates and refuses another CID or the legacy route before authorization', async () => {
  const t = await setupDba(); await t.link(); t.env.DBA_API_KEY = 'test_operator';
  const body = { practice: 'invented bytes only' }, wire = JSON.stringify(body);
  const cid = await generate256tHash(new TextEncoder().encode(wire));
  const other = await generate256tHash(new TextEncoder().encode('another file'));
  const credential = await t.issue([{ actions: ['hashbin:content:write'], resources: [cid], require: {
    gates: [{ any: ['gate_CIRCLE001'], min_wait_s: 15, timeout_s: 240, on_timeout: 'deny' }], gates_reuse_s: 0
  } }]);
  t.online.answer = { allow: false, code: 'gate_pending', gate_request: { id: 'req_bound' } };
  const path = `/api/content/${cid}/upload`;
  const held = await t.call(await t.dbaRequest(credential, { method: 'POST', path, body }));
  expect(held.status).toBe(403); expect((await held.json()).code).toBe('gate_pending');
  expect(t.online.calls).toHaveLength(1);
  expect(t.online.calls[0]).toMatchObject({ action: 'hashbin:content:write', resource: cid });
  for (const wrong of [`/api/content/${other}/upload`, '/api/content']) {
    expect((await t.call(await t.dbaRequest(credential, { method: 'POST', path: wrong, body }))).status).toBe(403);
  }
  expect(t.online.calls).toHaveLength(1);
  t.online.answer = { allow: true };
  const substituted = await t.call(await t.dbaRequest(credential, { method: 'POST', path, body: { practice: 'substituted bytes' } }));
  expect(substituted.status).toBe(400); expect((await substituted.json()).error).toBe('cid_mismatch');
  expect(t.online.calls[1].resource).toBe(cid);
  expect((await (await t.call(t.session('/api/balance'))).json()).balance_cents).toBe(1000);
});
