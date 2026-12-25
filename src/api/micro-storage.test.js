/**
 * ^micro-storage, ^upload-price: uploads cost a flat part plus storage by GB-month, charged and
 * recorded in whole µ$ with no minimum (owner decision 2026-12-25); refunds of µ$ charges are exact.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { namespace, setupDba } from '../../test-utils/dba-fixture.js';
import { ContentMetadata } from '../durable-objects/content-metadata.js';
import { ExpirationIndex } from '../durable-objects/expiration-index.js';

let t;
beforeEach(async () => {
  t = await setupDba();
  t.env.CONTENT_METADATA = namespace(ContentMetadata, () => t.env);
  t.env.EXPIRATION_INDEX = namespace(ExpirationIndex, () => t.env);
  t.env.CONTENT_BUCKET = { put: async key => ({ key }), get: async () => null, head: async () => null, delete: async () => {} };
  expect((await t.link('alice')).status).toBe(200);
});
afterEach(() => vi.unstubAllGlobals());

it('charges and records the exact µ$ for an upload, and answers whole cents rounded up', async () => {
  const before = await t.balanceMicrodollars();
  // 465 µ$ + 3 MB for 120 months (0.36 GB-months) at 28,500 µ$ = 10,725 µ$ (1.0725¢).
  const response = await t.call(t.session('/api/content?retention_months=120', { method: 'POST', body: 'x'.repeat(3_000_000), headers: { 'content-type': 'text/plain' } }));
  expect(response.status).toBe(201);
  const body = await response.json();
  expect(body).toMatchObject({ cost_cents: 2, cost_microdollars: 10725, balance_microdollars: before - 10725 });
  expect(response.headers.get('X-Cost-Microdollars')).toBe('10725');
  expect(before - await t.balanceMicrodollars()).toBe(10725);
  const content = await (await t.env.CONTENT_METADATA.get(body.cid).fetch('https://internal/content')).json();
  expect(content.retention_payments[0]).toMatchObject({ amount_cents: 1.0725, amount_microdollars: 10725, included_downloads: 100 + 720 });
  const { transactions } = await (await t.env.PAYMENT_RECORDS.get('alice').fetch('https://internal/transactions')).json();
  expect(transactions.find(tx => tx.type === 'upload_payment')).toMatchObject({ amount_cents: -1.0725, amount_microdollars: -10725 });
});

it('refunds a µ$ amount exactly', async () => {
  const before = await t.balanceMicrodollars();
  const profile = t.env.USER_PROFILES.get('alice');
  const charged = await profile.fetch(new Request('https://internal/balance/debit', { method: 'POST', body: JSON.stringify({ amount_microdollars: 10800 }) }));
  expect(charged.ok).toBe(true);
  const refunded = await profile.fetch(new Request('https://internal/balance/deposit', { method: 'POST', body: JSON.stringify({ amount_microdollars: 10800 }) }));
  expect(refunded.ok).toBe(true);
  expect(await t.balanceMicrodollars()).toBe(before);
  for (const amount_microdollars of [0, 1.5, -3]) {
    expect((await profile.fetch(new Request('https://internal/balance/deposit', { method: 'POST', body: JSON.stringify({ amount_microdollars }) }))).status).toBe(400);
  }
});
