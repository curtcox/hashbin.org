import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const metadata = vi.hoisted(() => ({ value: {} }));
vi.mock('./content-deletion.js', async original => ({ ...(await original()), getContentMetadata: async (_env, cid) => metadata.value[cid] ?? null }));
import { setupDba, ORIGIN, DBA_ACCOUNT, ISSUER } from '../../test-utils/dba-fixture.js';
import { SITE_EVENT_PRICE_CENTS, LOW_BALANCE_CENTS, EXPIRING_BEFORE_MS } from './site-event-producer.js';
import { generateKeyPair } from '../vendor/devicebasedauth/jose.js';

let t, dbaCalls, posts, tokenAnswer;
const profile = () => t.env.USER_PROFILES.get('alice');
const internal = (path, body) => profile().fetch(new Request(`https://internal${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
const consent = async (types, version = 1, account = DBA_ACCOUNT) => t.call(new Request(`${ORIGIN}/api/dba/events`, { method: 'POST', body: await t.signEvent({ type: 'events.consent', account, types, version }) }));
const send = (path, body, method = 'POST') => profile().fetch(new Request(`https://internal${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
const upload = id => internal('/uploads', { content_hash: `cid_${id}`, size_bytes: 1234, payment_id: `pay-${id}` });
const balance = async () => (await (await internal('/balance')).json()).balance_cents;
const staged = async () => [...(await profile().state.storage.list({ prefix: 'evout:' })).values()];

beforeEach(async () => {
  const key = await generateKeyPair(true);
  dbaCalls = []; posts = [];
  tokenAnswer = () => Response.json({ token: 'tok_publish', topic: '@alice/events', types: ['content.published'], expires_at: 1 });
  t = await setupDba({ env: {
    SITE_EVENT_KEYS: JSON.stringify([{ kid: 'hashbin-events-1', jwk: await crypto.subtle.exportKey('jwk', key.privateKey) }]),
    DBA_EVENTS_KEY: 'dbak_events',
    DBA_FETCH: async (url, init) => { dbaCalls.push({ url, init }); return tokenAnswer(); },
    SUBETHA_FETCH: async (url, init) => { posts.push({ url, init }); return new Response('{}'); }
  } });
  expect((await t.link('alice')).status).toBe(200);
  expect((await t.call(t.session('/api/balance/dev-deposit', { method: 'POST', body: JSON.stringify({ amount_cents: 100 }) }))).status).toBeLessThan(300);
});
afterEach(() => vi.unstubAllGlobals());

describe('HashBin account and expiry events (DBA B11 J7)', () => {
  it('stages balance.deposited for real deposits only, once each', async () => {
    await consent(['balance.deposited']);
    await internal('/balance/deposit', { amount_cents: 500, deposit_id: 'cs_test_1' });
    await internal('/balance/deposit', { amount_cents: 500, deposit_id: 'cs_test_1', request_id: 'r' });
    await internal('/balance/deposit', { amount_cents: 50 }); // a refund or rollback
    const items = await staged();
    expect(items.map(m => m.type)).toEqual(['balance.deposited']);
    expect(items[0]).toMatchObject({ receipt: true, jti: 'deposit_cstest1', data: { amount_microdollars: 5_000_000, charged_microdollars: 10000 } });
  });

  it('stages balance.low once when a debit crosses below $1, never for its own fee', async () => {
    await consent(['balance.low']);
    await internal('/balance/deposit', { amount_cents: 200 });
    const spend = (cents, id) => internal('/balance/debit', { amount_cents: cents, request_id: id, request_created_at: Date.now() });
    await spend(50, 'a');
    expect(await staged()).toHaveLength(0);
    await spend((await balance()) - LOW_BALANCE_CENTS + 1, 'b');
    expect((await staged()).map(m => m.type)).toEqual(['balance.low']);
    expect((await staged())[0].data.threshold_microdollars).toBe(1_000_000);
    await spend(1, 'c');
    expect(await staged()).toHaveLength(1);
  });

  it('tells the DBA account an unlink leaves', async () => {
    await consent(['account.link_removed']);
    expect((await send('/dba/link', {}, 'DELETE')).status).toBe(200);
    expect((await staged()).map(m => [m.type, m.dba_account])).toEqual([['account.link_removed', DBA_ACCOUNT]]);
  });

  it('warns about content expiring within seven days of uploads recorded while consented', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); const now = Date.UTC(2026, 11, 1); vi.setSystemTime(now);
    try {
      metadata.value = { cid_x: { expires_at: new Date(now + 30 * 86400000).toISOString() } };
      await consent(['content.expiring']);
      await upload('x');
      const [reminder] = [...(await profile().state.storage.list({ prefix: 'evexp:' })).values()];
      expect(reminder.due).toBe(now + 30 * 86400000 - EXPIRING_BEFORE_MS);
      await profile().alarm();
      expect(await staged()).toHaveLength(0);
      // Extended meanwhile: rescheduled, not warned.
      vi.setSystemTime(reminder.due);
      metadata.value.cid_x.expires_at = new Date(now + 60 * 86400000).toISOString();
      await profile().alarm();
      expect(await staged()).toHaveLength(0);
      vi.setSystemTime(now + 60 * 86400000 - EXPIRING_BEFORE_MS);
      tokenAnswer = () => new Response('down', { status: 503 });
      await profile().alarm();
      const items = (await staged()).filter(m => m.type === 'content.expiring');
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ receipt: false, data: { cid: 'cid_x' } });
      expect(await profile().state.storage.list({ prefix: 'evexp:' })).toHaveProperty('size', 0);
    } finally { vi.useRealTimers(); }
  });

  it('warns once per paid period about a personal or global alias the owner may lose', async () => {
    await consent(['alias.expiring']);
    const paid = new Date(Date.now() + 3 * 86400000).toISOString();
    const got = await internal('/site-events/alias-expiring', { name: 'docs', paid_through: paid });
    expect(await got.json()).toEqual({ staged: true });
    await internal('/site-events/alias-expiring', { name: 'docs', paid_through: paid });
    expect((await staged()).map(m => [m.type, m.data.alias])).toEqual([['alias.expiring', 'docs']]);
  });

  it('shows DBA published account events as receipts, best effort', async () => {
    await consent(['balance.deposited']);
    tokenAnswer = () => Response.json({ token: 'tok_publish', topic: '@alice/events', types: ['balance.deposited'], expires_at: 1 });
    await internal('/balance/deposit', { amount_cents: 500, deposit_id: 'cs_r' });
    await profile().alarm();
    expect(dbaCalls.map(c => c.url)).toEqual([`${ISSUER}/api/v1/joined/event-token`, `${ISSUER}/api/v1/joined/event-receipt`]);
    expect(JSON.parse(dbaCalls[1].init.body)).toEqual({ event: posts[0].init.body });
    expect(await staged()).toHaveLength(0);
    expect(SITE_EVENT_PRICE_CENTS).toBe(1);
  });
});
