import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupDba, ORIGIN, DBA_ACCOUNT, ISSUER } from '../../test-utils/dba-fixture.js';
import { siteEventJwks } from './site-events.js';
import { SITE_EVENT_PRICE_MICRODOLLARS, SITE_EVENT_ATTEMPTS, subethaOrigin } from './site-event-producer.js';
import { verifySiteEvent } from '../vendor/devicebasedauth/site-events.js';
import { generateKeyPair } from '../vendor/devicebasedauth/jose.js';

let t, dbaCalls, posts, tokenAnswer;
const profile = () => t.env.USER_PROFILES.get('alice');
const internal = (path, body) => profile().fetch(new Request(`https://internal${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
const consent = async (types, version = 1, account = DBA_ACCOUNT) => t.call(new Request(`${ORIGIN}/api/dba/events`, { method: 'POST', body: await t.signEvent({ type: 'events.consent', account, types, version }) }));
const upload = (id, extra = {}) => internal('/uploads', { content_hash: `cid_${id}`, size_bytes: 1234, payment_id: `pay-${id}`, ...extra });
// In µ$: the event's generated price (src/pricing/) is a fraction of a cent.
const balance = async () => (await (await internal('/balance')).json()).balance_microdollars;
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

describe('HashBin site events (DBA B11 J7)', () => {
  it('applies the newest signed consent for the linked account only', async () => {
    expect((await consent(['content.published', 'run.failed'], 5)).status).toBe(204);
    expect(await (await internal('/site-events/consent')).json()).toEqual({ types: ['content.published'] });
    expect((await consent([], 4)).status).toBe(204);
    expect((await consent([], 9, 'someone_else')).status).toBe(204);
    expect(await (await internal('/site-events/consent')).json()).toEqual({ types: ['content.published'] });
    expect(await (await t.call(t.session('/api/auth/dba/link'))).json()).toMatchObject({ linked: true, site_events: ['content.published'] });
    expect((await t.call(new Request(`${ORIGIN}/api/dba/events`, { method: 'POST', body: 'eyJhbGciOiJub25lIn0.e30.' }))).status).toBe(400);
  });

  it('charges its generated price and stages an event when a consented upload is recorded, never twice', async () => {
    const before = await balance();
    await upload('a');
    expect(await staged()).toHaveLength(0);
    expect(await balance()).toBe(before);
    await consent(['content.published']);
    await upload('b');
    expect(await balance()).toBe(before - SITE_EVENT_PRICE_MICRODOLLARS);
    const [message] = await staged();
    expect(message).toMatchObject({ dba_account: DBA_ACCOUNT, type: 'content.published', jti: 'upload_payb', data: { cid: 'cid_b', size_bytes: 1234, charged_microdollars: SITE_EVENT_PRICE_MICRODOLLARS } });
    // The same event id never charges twice.
    await profile().state.storage.delete('evout:upload_payb');
    await upload('b');
    expect(await balance()).toBe(before - SITE_EVENT_PRICE_MICRODOLLARS);
    // A sync or living document's upload names the alias it publishes for (DBA B17 VX12).
    await upload('c', { alias: 'weekly' });
    expect((await staged()).find(m => m.jti === 'upload_payc').data).toMatchObject({ cid: 'cid_c', alias: 'weekly' });
  });

  it('delivers from the alarm with a DBA token and records the fee in balance history', async () => {
    await consent(['content.published']);
    await upload('c');
    await profile().alarm();
    expect(dbaCalls[0].url).toBe(`${ISSUER}/api/v1/joined/event-token`);
    expect(dbaCalls[0].init.headers.Authorization).toBe('ApiKey dbak_events');
    expect(JSON.parse(dbaCalls[0].init.body)).toEqual({ account: DBA_ACCOUNT, source: 'hashbin.org' });
    expect(posts[0].url).toBe('https://subetha.us/@alice/events');
    expect(posts[0].init.headers.Authorization).toBe('Bearer tok_publish');
    const { payload } = await verifySiteEvent(posts[0].init.body, { jwks: siteEventJwks(t.env), issuer: 'https://hashbin.org', account: DBA_ACCOUNT });
    expect(payload).toMatchObject({ type: 'content.published', data: { cid: 'cid_c' } });
    expect(await staged()).toHaveLength(0);
    const history = await t.env.PAYMENT_RECORDS.get('alice').fetch(new Request('https://internal/transactions?type=site_event'));
    expect(JSON.stringify(await history.json())).toContain('site-event:upload_payc');
  });

  it('withdraws consent on a refusal and retries a failed delivery once', async () => {
    await consent(['content.published']);
    tokenAnswer = () => Response.json({ code: 'source_not_allowed' }, { status: 403 });
    await upload('d'); await profile().alarm();
    expect(posts).toHaveLength(0);
    expect(await (await internal('/site-events/consent')).json()).toEqual({ types: [] });
    await consent(['content.published'], 2);
    tokenAnswer = () => new Response('down', { status: 503 });
    await upload('e'); await profile().alarm();
    expect((await staged())[0]).toMatchObject({ attempts: 1 });
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + 61000);
    await profile().alarm();
    vi.useRealTimers();
    expect(SITE_EVENT_ATTEMPTS).toBe(2);
    expect(await staged()).toHaveLength(0);
  });

  it('stages nothing without signing keys, the events key or a cent of balance', async () => {
    await consent(['content.published']);
    for (const change of [{ SITE_EVENT_KEYS: undefined }, { DBA_EVENTS_KEY: undefined }]) {
      const saved = { ...t.env }; Object.assign(t.env, change);
      await upload(`m${Object.keys(change)[0].length}`);
      Object.assign(t.env, saved);
    }
    expect(await staged()).toHaveLength(0);
  });
});

describe('subethaOrigin', () => {
  it('is subetha.us except for a loopback origin in local development', () => {
    expect(subethaOrigin({})).toBe('https://subetha.us');
    expect(subethaOrigin({ LOCAL_SUBETHA_ORIGIN: 'http://localhost:8790' })).toBe('https://subetha.us');
    expect(subethaOrigin({ ENVIRONMENT: 'local', LOCAL_SUBETHA_ORIGIN: 'http://localhost:8790/' })).toBe('http://localhost:8790');
    for (const bad of ['https://evil.example', 'http://localhost:8790/x', 'http://user@localhost:8790']) expect(() => subethaOrigin({ ENVIRONMENT: 'local', LOCAL_SUBETHA_ORIGIN: bad })).toThrow();
  });
});
