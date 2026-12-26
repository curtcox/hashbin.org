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

it('sells an upload without downloads for less, new or extending, and refuses an unclear request', async () => {
  const upload = (query, body = 'y'.repeat(5000)) => t.call(t.session(`/api/content?retention_months=120${query}`, { method: 'POST', body, headers: { 'content-type': 'text/plain' } }));
  const payments = async cid => (await (await t.env.CONTENT_METADATA.get(cid).fetch('https://internal/content')).json()).retention_payments;
  const before = await t.balanceMicrodollars();
  // 76 µ$ + 5 KB for 120 months (0.0006 GB-months) at 28,500 µ$, rounded up to 18 µ$.
  const quoted = await t.call(t.session('/api/payments/calculate', { method: 'POST', body: JSON.stringify({ size_bytes: 5000, retention_months: 120, include_downloads: false }) }));
  expect(await quoted.json()).toMatchObject({ include_downloads: false, cost_microdollars: 94 });
  const saved = await upload('&include_downloads=false');
  expect(saved.status).toBe(201);
  const { cid, cost_microdollars } = await saved.json();
  expect(cost_microdollars).toBe(94);
  expect((await payments(cid))[0]).toMatchObject({ included_downloads: 1, without_flat_downloads: true });

  // The second is already stored, so it is extended; a month at a time stays inside the 10-year cap.
  const other = 'z'.repeat(5000), month = query => t.call(t.session(`/api/content?retention_months=1${query}`, { method: 'POST', body: other, headers: { 'content-type': 'text/plain' } }));
  const first = await (await month('')).json(), again = await month('&include_downloads=false');
  expect([first.cost_microdollars, again.status, (await again.json()).cost_microdollars]).toEqual([466, 200, 77]);
  const kept = await payments(first.cid);
  expect(kept.map(p => [p.included_downloads, p.without_flat_downloads])).toEqual([[100, undefined], [0, true]]);
  expect(before - await t.balanceMicrodollars()).toBe(94 + 466 + 77);

  for (const value of ['', '0', 'no', 'False']) expect((await upload(`&include_downloads=${value}`, 'w'.repeat(100))).status).toBe(400);
  expect((await t.call(t.session('/api/payments/calculate', { method: 'POST', body: JSON.stringify({ size_bytes: 5000, retention_months: 1, include_downloads: 'false' }) }))).status).toBe(400);
  expect(before - await t.balanceMicrodollars()).toBe(94 + 466 + 77);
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
