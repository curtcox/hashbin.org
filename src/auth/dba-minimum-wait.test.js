import { afterEach, expect, it, vi } from 'vitest';
import { setupDba } from '../../test-utils/dba-fixture.js';
import { authenticate } from './middleware.js';
import { evaluateGrants } from '../vendor/devicebasedauth/grants.js';

afterEach(() => vi.unstubAllGlobals());

it('accepts signed per-grant minimum waits and delegates them to online authorization', async () => {
  const t = await setupDba(); await t.link('alice'); t.env.DBA_API_KEY = 'test_operator';
  const grants = [{ actions: ['hashbin:balance:read'], require: {
    gates: [{ any: ['gate_CIRCLE001'], min_wait_s: 15, timeout_s: 240, on_timeout: 'deny' }], gates_reuse_s: 0
  } }];
  const credential = await t.issue(grants);
  const auth = await authenticate(await t.dbaRequest(credential), t.env);
  expect(auth.authenticated).toBe(true);
  expect(auth.user.scopes).toEqual([]);
  expect(auth.user.dba.onlineScopes).toEqual(['balance:read']);
  const evaluated = evaluateGrants(grants, { action: 'hashbin:balance:read', now: Math.floor(Date.now() / 1000), online: false });
  expect(evaluated.results[0].online.gates[0].min_wait_s).toBe(15);
  t.online.answer = { allow: false, code: 'gate_pending', gate_request: { id: 'req_practice', entries: [{ min_wait_s: 15, wait_remaining_s: 12 }] } };
  const held = await t.call(await t.dbaRequest(credential));
  expect(held.status).toBe(403);
  expect((await held.json()).code).toBe('gate_pending');
  expect(t.online.calls[0].credential).toBe(credential);
  t.online.answer = { allow: true };
  expect((await t.call(await t.dbaRequest(credential))).status).toBe(200);
});
