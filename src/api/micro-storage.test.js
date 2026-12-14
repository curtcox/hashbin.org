/**
 * ^micro-storage: retention is $0.03 per decimal GB-month, charged and recorded in whole µ$ with
 * a one-cent minimum (owner decision 2026-12-14), and refunds of µ$ charges are exact.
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

it('charges and records the exact µ$ for an upload above the one-cent minimum', async () => {
  const before = await t.balanceMicrodollars();
  // 3 MB for 120 months = 0.36 GB-months = 10,800 µ$ (1.08¢); whole cents would have charged 2¢.
  const response = await t.call(t.session('/api/content?retention_months=120', { method: 'POST', body: 'x'.repeat(3_000_000), headers: { 'content-type': 'text/plain' } }));
  expect(response.status).toBe(201);
  const body = await response.json();
  expect(body).toMatchObject({ cost_cents: 1.08, cost_microdollars: 10800 });
  expect(response.headers.get('X-Cost-Microdollars')).toBe('10800');
  expect(before - await t.balanceMicrodollars()).toBe(10800);
  const content = await (await t.env.CONTENT_METADATA.get(body.cid).fetch('https://internal/content')).json();
  expect(content.retention_payments[0]).toMatchObject({ amount_cents: 1.08, amount_microdollars: 10800 });
  const { transactions } = await (await t.env.PAYMENT_RECORDS.get('alice').fetch('https://internal/transactions')).json();
  expect(transactions.find(tx => tx.type === 'upload_payment')).toMatchObject({ amount_cents: -1.08, amount_microdollars: -10800 });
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
