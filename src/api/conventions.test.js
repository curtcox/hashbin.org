// Cross-site conventions (devicebasedauth.org spec/conventions.md, B11 J8): account:read and cursors.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { namespace, setupDba } from '../../test-utils/dba-fixture.js';
import { ContentMetadata } from '../durable-objects/content-metadata.js';
import { ExpirationIndex } from '../durable-objects/expiration-index.js';
import { jsonError, jsonNoStore, jsonPrivate, jsonResponse, withConventions } from './conventions.js';

let t;
beforeEach(async () => {
  t = await setupDba();
  // Uploads also need content metadata, the expiry index and a bucket.
  t.env.CONTENT_METADATA = namespace(ContentMetadata, () => t.env);
  t.env.EXPIRATION_INDEX = namespace(ExpirationIndex, () => t.env);
  const objects = new Map();
  t.env.CONTENT_BUCKET = {
    put: async (key, value) => { objects.set(key, value); return { key }; },
    get: async key => objects.has(key) ? { body: objects.get(key), arrayBuffer: async () => objects.get(key) } : null,
    head: async key => objects.has(key) ? { key } : null,
    delete: async key => { objects.delete(key); },
  };
  expect((await t.link('alice')).status).toBe(200);
  for (let i = 0; i < 3; i++) expect((await t.call(t.session('/api/balance/dev-deposit', { method: 'POST', body: JSON.stringify({ amount_cents: 100 + i }) }))).status).toBeLessThan(300);
});
afterEach(() => vi.unstubAllGlobals());

describe('J8 conventions', () => {
  it('accepts hashbin:account:read for balances and summaries, never history', async () => {
    const credential = await t.issue([{ actions: ['hashbin:account:read'] }]);
    expect((await t.call(await t.dbaRequest(credential))).status).toBe(200);
    expect((await t.call(await t.dbaRequest(credential, { path: '/api/balance/history' }))).status).toBe(403);
  });

  it('pages balance history with cursor and next_cursor, keeping offset as an alias', async () => {
    const page = async q => (await t.call(t.session(`/api/balance/history?${q}`))).json();
    const first = await page('limit=1');
    expect(first.transactions).toHaveLength(1);
    expect(first.next_cursor).toBe('1');
    const second = await page(`limit=1&cursor=${first.next_cursor}`);
    expect(second.transactions[0]).not.toEqual(first.transactions[0]);
    expect((await page('limit=1&offset=1')).transactions).toEqual(second.transactions);
    expect((await page('limit=100')).next_cursor).toBeNull();
  });

  it('puts the charge and balance in µ$ headers and fields on a paid upload', async () => {
    const before = (await (await t.call(t.session('/api/balance'))).json()).balance_cents;
    const response = await t.call(t.session('/api/content?retention_months=1', { method: 'POST', body: 'x'.repeat(4096), headers: { 'content-type': 'application/octet-stream', Origin: 'http://localhost:8787' } }));
    expect(response.status, await response.clone().text()).toBeLessThan(300);
    const body = await response.json();
    // 465 µ$ and a fraction for storage: clients see one whole cent and the exact µ$.
    expect(body).toMatchObject({ cost_cents: 1, cost_microdollars: 466, balance_microdollars: before * 10000 - 466, new_balance_cents: before - 1 });
    expect(response.headers.get('X-Cost-Microdollars')).toBe(String(body.cost_microdollars));
    expect(response.headers.get('X-Balance-Microdollars')).toBe(String(body.balance_microdollars));
  });

  it('turns a balance refusal into 402 with required_microdollars and the deposit link', async () => {
    // The body content-upload.js, content.js and rate-limit.js send for an unaffordable charge.
    const refusal = Response.json({ error: 'insufficient_balance', message: 'Insufficient balance', required_cents: 7, balance_cents: 2, deposit_url: '/balance/deposit' }, { status: 400 });
    const response = await withConventions(refusal);
    expect(response.status).toBe(402);
    const body = await response.json();
    expect(body).toMatchObject({ error: 'insufficient_balance', code: 'insufficient_balance', required_cents: 7, required_microdollars: 70000, balance_microdollars: 20000, deposit_url: '/balance/deposit', links: { deposit: 'https://hashbin.org/deposit.html' } });
    expect(response.headers.get('X-Cost-Microdollars')).toBeNull();
    const fractional = await (await withConventions(Response.json({ error: 'insufficient_balance', required_cents: 0.0466, balance_cents: 0.01, shortfall_cents: 0.0366 }, { status: 400 }))).json();
    expect(fractional).toMatchObject({ required_cents: 1, required_microdollars: 466, balance_cents: 0, balance_microdollars: 100, shortfall_cents: 1 });
    const other = Response.json({ error: 'Invalid retention' }, { status: 400 });
    expect(await withConventions(other, true)).toBe(other);
  });

  it('reads charges only on billable routes and never from dry runs', async () => {
    const quote = Response.json({ cost_cents: 5, balance_cents: 9 });
    expect((await withConventions(quote)).headers.get('X-Cost-Microdollars')).toBeNull();
    expect((await withConventions(Response.json({ dry_run: true, cost_cents: 5 }), true)).headers.get('X-Cost-Microdollars')).toBeNull();
    const paid = await withConventions(Response.json({ charged_cents: 3 }, { status: 201 }), true);
    expect(paid.status).toBe(201);
    expect(paid.headers.get('X-Cost-Microdollars')).toBe('30000');
    expect(paid.headers.get('X-Balance-Microdollars')).toBeNull();
    const html = new Response('<p>cost_cents</p>', { headers: { 'content-type': 'text/html' } });
    expect(await withConventions(html, true)).toBe(html);
  });

  it('provides shared JSON response helpers', async () => {
    const plain = jsonResponse({ ok: true }, 201, { 'X-Test': '1' });
    expect(plain.status).toBe(201);
    expect(plain.headers.get('content-type')).toBe('application/json');
    expect(plain.headers.get('x-test')).toBe('1');
    expect(await plain.json()).toEqual({ ok: true });

    const noStore = jsonNoStore({ secret: true });
    expect(noStore.status).toBe(200);
    expect(noStore.headers.get('cache-control')).toBe('no-store');

    const priv = jsonPrivate({ own: true }, 202, { 'Retry-After': '10' });
    expect(priv.status).toBe(202);
    expect(priv.headers.get('cache-control')).toBe('private, no-store');
    expect(priv.headers.get('retry-after')).toBe('10');

    const err = jsonError(403, 'forbidden', 'Denied', { code: 'nope' });
    expect(err.status).toBe(403);
    expect(await err.json()).toEqual({ error: 'forbidden', message: 'Denied', code: 'nope' });
  });
});
