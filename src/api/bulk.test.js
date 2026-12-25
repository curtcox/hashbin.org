/**
 * POST /api/bulk (B4): each operation runs its own route, so scopes, caveats and charges are the
 * single-item API's.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { namespace, setupDba } from '../../test-utils/dba-fixture.js';
import { ContentMetadata } from '../durable-objects/content-metadata.js';
import { ExpirationIndex } from '../durable-objects/expiration-index.js';
import { DeletionRecord } from '../durable-objects/deletion-record.js';
import { DisputeRecord } from '../durable-objects/dispute-record.js';
import { handleBulk, MAX_BULK_OPERATIONS } from './bulk.js';

const bulkRequest = body => new Request('https://hashbin.org/api/bulk', { method: 'POST', body: JSON.stringify(body) });

describe('handleBulk', () => {
  it('validates every operation before running any', async () => {
    const invoke = vi.fn();
    for (const body of [{}, { operations: [] }, { operations: Array(MAX_BULK_OPERATIONS + 1).fill({ op: 'info', cid: 'a' }) },
      { operations: [{ op: 'info', cid: 'a' }, { op: 'upload', cid: 'b' }] }, { operations: [{ op: 'info', cid: '../balance' }] },
      { operations: [{ op: 'extend', cid: 'a', max_cost_cents: -1 }] }, { operations: [{ op: 'info', cid: 'a' }], max_total_cost_cents: 1.5 }]) {
      expect((await handleBulk(bulkRequest(body), invoke)).status).toBe(400);
    }
    expect(invoke).not.toHaveBeenCalled();
  });

  it('runs in order, totals charges and passes the remaining budget to each extension', async () => {
    const calls = [];
    const invoke = async (method, path, init) => {
      calls.push({ method, path, body: init?.body && JSON.parse(init.body) });
      if (method !== 'POST') return Response.json({ deleted: true });
      const max = JSON.parse(init.body).max_cost_cents;
      return max < 4 ? Response.json({ error: 'max_cost_exceeded' }, { status: 409 }) : Response.json({ cost_cents: 4, new_balance_cents: 96 - 4 * calls.length });
    };
    const response = await handleBulk(bulkRequest({ max_total_cost_cents: 10, operations: [
      { op: 'extend', cid: 'a', months_to_add: 1 }, { op: 'extend', cid: 'b', months_to_add: 1, max_cost_cents: 7 },
      { op: 'extend', cid: 'c', months_to_add: 1 }, { op: 'delete', cid: 'd' }] }), invoke);
    const body = await response.json();
    expect(calls.map(c => `${c.method} ${c.path} ${c.body?.max_cost_cents ?? ''}`)).toEqual([
      'POST /api/content/a/extend 10', 'POST /api/content/b/extend 6', 'POST /api/content/c/extend 2', 'DELETE /api/content/d ']);
    expect(body.results.map(r => r.status)).toEqual([200, 200, 409, 200]);
    expect(body).toMatchObject({ succeeded: 3, failed: 1, skipped: 0, cost_cents: 8, new_balance_cents: 88 });
  });

  it('stops at the first failure when asked, and reports the rest as skipped', async () => {
    const invoke = vi.fn(async () => Response.json({ error: 'NOT_FOUND' }, { status: 404 }));
    const body = await (await handleBulk(bulkRequest({ stop_on_error: true, operations: [{ op: 'delete', cid: 'a' }, { op: 'delete', cid: 'b' }] }), invoke)).json();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(body).toMatchObject({ succeeded: 0, failed: 1, skipped: 1, cost_cents: 0 });
  });
});

describe('handleBulk budgets', () => {
  it('spends a budget to the µ$, not a cent per file', async () => {
    const invoke = async (_method, _path, init) => {
      const caps = JSON.parse(init.body);
      return caps.max_cost_microdollars < 466 ? Response.json({ error: 'max_cost_exceeded' }, { status: 409 }) : Response.json({ cost_cents: 1, cost_microdollars: 466 });
    };
    const operations = Array.from({ length: 25 }, () => ({ op: 'extend', cid: 'a', months_to_add: 1 }));
    const body = await (await handleBulk(bulkRequest({ max_total_cost_cents: 1, operations }), invoke)).json();
    expect(body).toMatchObject({ succeeded: 21, failed: 4, cost_cents: 1, cost_microdollars: 21 * 466 });
  });
});

describe('POST /api/bulk', () => {
  let t;
  const session = (path, init) => t.call(t.session(path, init));
  async function upload(text) {
    const response = await session('/api/content?retention_months=1', { method: 'POST', body: text, headers: { 'content-type': 'text/plain' } });
    expect(response.status).toBeLessThan(300);
    return (await response.json()).cid;
  }
  /** A devicebasedauth.org device credential holding only `actions`, calling /api/bulk. */
  const scoped = async (actions, operations) => t.call(await t.dbaRequest(await t.issue([{ actions: actions.map(a => `hashbin:${a}`) }]), { method: 'POST', path: '/api/bulk', body: { operations }, headers: { 'content-type': 'application/json' } }));

  beforeEach(async () => {
    t = await setupDba();
    t.env.CONTENT_METADATA = namespace(ContentMetadata, () => t.env);
    t.env.EXPIRATION_INDEX = namespace(ExpirationIndex, () => t.env);
    t.env.DELETION_RECORD = namespace(DeletionRecord, () => t.env);
    t.env.DISPUTE_RECORD = namespace(DisputeRecord, () => t.env);
    const objects = new Map();
    t.env.CONTENT_BUCKET = {
      put: async (key, value) => { objects.set(key, value instanceof Uint8Array ? value : new Uint8Array(await new Response(value).arrayBuffer())); return { key }; },
      get: async key => objects.has(key) ? { arrayBuffer: async () => objects.get(key) } : null,
      head: async key => objects.has(key) ? { key } : null,
      delete: async key => { objects.delete(key); }
    };
    expect((await t.link('alice')).status).toBe(200);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('extends, reads and deletes several files, with the money headers for the total', async () => {
    const [a, b] = [await upload('x'.repeat(300 * 1024)), await upload('y'.repeat(300 * 1024))];
    const response = await session('/api/bulk', { method: 'POST', body: JSON.stringify({ operations: [
      { op: 'extend', cid: a, months_to_add: 24 }, { op: 'extend', cid: b, months_to_add: 24 }, { op: 'info', cid: a }, { op: 'delete', cid: b }] }) });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.results.map(r => r.status)).toEqual([200, 200, 200, 200]);
    expect(body.cost_microdollars).toBe(body.results[0].body.cost_microdollars + body.results[1].body.cost_microdollars);
    expect(body.cost_cents).toBe(Math.ceil(body.cost_microdollars / 10000));
    expect(body.cost_microdollars).toBeGreaterThan(0);
    expect(response.headers.get('X-Cost-Microdollars')).toBe(String(body.cost_microdollars));
    expect(body.results[2].body.expires_at).toBe(body.results[0].body.expires_at);
    const info = await session(`/api/content/${b}`);
    expect(await info.json()).toMatchObject({ deleted_by: 'uploader' });
  });

  it('checks each operation against its own route\'s scope', async () => {
    const cid = await upload('z'.repeat(300 * 1024));
    expect((await scoped(['content:write'], [{ op: 'info', cid }])).status).toBe(403);
    const body = await (await scoped(['content:extend'], [{ op: 'extend', cid, months_to_add: 1 }, { op: 'delete', cid }])).json();
    expect(body.results.map(r => r.status)).toEqual([200, 403]);
    expect(body.results[1].body.error).toBe('insufficient_scope');
  });
});
