import { describe, expect, it } from 'vitest';
import { aliasFixture, memoryState } from '../../test-utils/alias-fixture.js';
import { ContentMetadata } from '../durable-objects/content-metadata.js';
import { ExpirationIndex } from '../durable-objects/expiration-index.js';
import { platformStats } from '../durable-objects/clients/platform-stats.js';
import { generate256tHash } from '../utils/hash256t.js';
import { handleUploadContent } from './content-upload.js';
import { handleExtendContent } from './content.js';
import { handlePurchaseRateLimit } from './rate-limit.js';

const USER = 'payer';

/** An account with money, the real ledgers, and one uploaded 5,000-byte file. */
async function world() {
  const { env } = aliasFixture();
  for (const [name, Class] of [['CONTENT_METADATA', ContentMetadata], ['EXPIRATION_INDEX', ExpirationIndex]]) {
    const object = new Class(memoryState(), env);
    env[name] = { idFromName: id => id, get: () => object };
  }
  env.CONTENT_BUCKET = { put: async () => {}, head: async () => null };
  const bytes = new Uint8Array(5000);
  const cid = await generate256tHash(bytes);
  const post = (path, body) => new Request(`https://hashbin.test${path}`, { method: 'POST',
    headers: { authorization: `LocalDev ${USER}`, 'content-type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json' },
    body: body instanceof Uint8Array ? body : JSON.stringify(body) });
  const upload = () => handleUploadContent(post('/api/content', bytes), env);
  expect((await upload()).status).toBe(201);
  const revenue = async () => {
    const { summary, breakdown_by_type: types } = await (await platformStats(env).getStats({ type: 'financial' })).json();
    return { total: summary.total_revenue_cents, ...types };
  };
  return { env, cid, post, upload, revenue };
}

const PRICE = 0.0466; // 466 µ$: the flat part plus a rounded-up µ$ of storage

describe('revenue reaches the platform statistics', () => {
  it('for an upload, and for uploading the same bytes again', async () => {
    const { upload, revenue } = await world();
    expect(await revenue()).toMatchObject({ total: PRICE, upload_payment: { count: 1, total_cents: PRICE }, cid_extension: { count: 0 } });
    expect((await upload()).status).toBe(200);
    expect(await revenue()).toMatchObject({ total: 2 * PRICE, upload_payment: { count: 1 }, cid_extension: { count: 1, total_cents: PRICE } });
  });

  it('for a retention extension', async () => {
    const { env, cid, post, revenue } = await world();
    const response = await handleExtendContent(post(`/api/content/${cid}/extend`, { additional_months: 2 }), env, cid);
    expect(response.status).toBe(200);
    expect(await revenue()).toMatchObject({ total: 2 * PRICE, cid_extension: { count: 1, total_cents: PRICE } });
  });

  it('for a bandwidth purchase, but not a refused one', async () => {
    const { env, cid, post, revenue } = await world();
    const buy = duration => handlePurchaseRateLimit(post('/api/content/rate-limit/purchase', { cid, mtbr_ms: 1000, duration_seconds: duration }), env);
    const bought = await buy(86400);
    expect(bought.status).toBe(200);
    const { price_cents: price } = await bought.json();
    expect(price).toBeGreaterThan(0);
    expect((await buy(10 * 365 * 86400)).status).toBe(400);
    expect(await revenue()).toMatchObject({ total: PRICE + price, rate_limit_purchase: { count: 1, total_cents: price } });
  });
});
