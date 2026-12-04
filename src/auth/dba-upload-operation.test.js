import { afterEach, expect, it, vi } from 'vitest';
import { setupDba } from '../../test-utils/dba-fixture.js';
import { generate256tHash } from '../utils/hash256t.js';
import { uploadOperationResource } from '../utils/upload-operation.js';

afterEach(() => vi.unstubAllGlobals());

it('binds gates to all operation semantics while the exact read grant survives write refusal', async () => {
  const t = await setupDba(); await t.link(); t.env.DBA_API_KEY = 'test_operator';
  const descriptor = { id: crypto.randomUUID(), cid: await generate256tHash(new TextEncoder().encode('invented practice '.repeat(8))),
    retention_months: 1, max_cost_cents: 1, content_type: 'text/plain' };
  const resource = uploadOperationResource(descriptor);
  const credential = await t.issue([{ actions: ['hashbin:content:write'], resources: [resource], limits: { uses: { count: 1, per: 'total' } },
    require: { gates: [{ any: ['gate_CIRCLE001'], min_wait_s: 15, timeout_s: 240, on_timeout: 'deny' }], gates_reuse_s: 0 } },
  { actions: ['hashbin:uploads:read'], resources: [resource] }]);
  t.online.answer = { allow: false, code: 'gate_pending', gate_request: { id: 'req_bound' } };
  const held = await t.call(await t.dbaRequest(credential, { method: 'POST', path: `${resource}&expected_account=alice` }));
  expect(held.status).toBe(403); expect(t.online.calls).toHaveLength(1);
  expect(t.online.calls[0]).toMatchObject({ action: 'hashbin:content:write', resource });
  for (const change of [{ id: crypto.randomUUID() }, { retention_months: 2 }, { max_cost_cents: 2 }, { content_type: 'application/json' }]) {
    const path = uploadOperationResource({ ...descriptor, ...change });
    for (const method of ['POST', 'GET']) expect((await t.call(await t.dbaRequest(credential, { method, path }))).status).toBe(403);
  }
  expect((await t.call(await t.dbaRequest(credential, { path: '/api/user/uploads' }))).status).toBe(403);
  expect((await t.call(await t.dbaRequest(credential, { method: 'POST', path: `/api/content/${descriptor.cid}/upload` }))).status).toBe(403);
  expect(t.online.calls).toHaveLength(1);
  t.online.answer = { allow: false, code: 'uses_exhausted' };
  const read = await t.call(await t.dbaRequest(credential, { path: resource }));
  expect(read.status).toBe(200); expect(await read.json()).toEqual({ account_id: 'alice', operation: null });
  expect(t.online.calls).toHaveLength(1); // No extra authorization, claim, write use or upload.
});
