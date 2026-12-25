import { beforeEach, describe, expect, it, vi } from 'vitest';

// Small parts keep the test fast; the server's real part size is 50 MiB.
vi.mock('../utils/upload-limits.js', async original => ({ ...await original(), UPLOAD_PART_BYTES: 64 }));

const { default: worker } = await import('../index.js');
const { ContentMetadata } = await import('../durable-objects/content-metadata.js');
const { handleUploadSlots } = await import('../durable-objects/upload-slots.js');
const { memoryObjectStore } = await import('../providers/storage/memory.js');
const { generate256tHash } = await import('../utils/hash256t.js');

function memoryStorage() {
  const data = new Map();
  let alarm = null;
  return {
    data,
    get: async key => data.get(key),
    put: async (key, value) => { data.set(key, structuredClone(value)); },
    delete: async key => data.delete(key),
    list: async () => new Map(),
    getAlarm: async () => alarm,
    setAlarm: async at => { alarm = at; },
    alarmAt: () => alarm
  };
}

const bytes = new TextEncoder().encode('x'.repeat(150));
let env, bucket, profiles, metadatas, charges;

function profileFor(userId) {
  if (profiles.has(userId)) return profiles.get(userId);
  const state = { storage: memoryStorage() };
  const profile = {
    balance: 100,
    fetch: async request => {
      const path = new URL(request.url).pathname;
      if (path === '/balance') return Response.json({ balance_cents: profile.balance });
      if (path === '/balance/debit') {
        const { amount_microdollars: micro } = await request.json();
        const amount = micro / 10000;
        charges.push(amount);
        profile.balance -= amount;
        return Response.json({ balance_before_cents: profile.balance + amount, balance_after_cents: profile.balance });
      }
      if (path.startsWith('/upload-slots')) return handleUploadSlots({ state }, request);
      if (path === '/profile') return Response.json({ user_id: userId });
      if (path === '/circle') return Response.json({ account_id: userId, binding: null });
      if (path === '/circle/admit') return Response.json({ admitted: true });
      return Response.json({ ok: true });
    }
  };
  profiles.set(userId, profile);
  return profile;
}

function metadataFor(cid) {
  if (!metadatas.has(cid)) {
    const storage = memoryStorage();
    metadatas.set(cid, { storage, object: new ContentMetadata({ storage, blockConcurrencyWhile: fn => fn() }, env) });
  }
  return metadatas.get(cid).object;
}

const ok = { idFromName: id => id, get: () => ({ fetch: async () => Response.json({ ok: true }) }) };
function req(path, body, user = 'alice', headers = {}) {
  const raw = body instanceof Uint8Array;
  return new Request(`https://hashbin.org${path}`, { method: 'POST',
    headers: { Authorization: `LocalDev ${user}`, ...(raw ? { 'Content-Length': String(body.byteLength) } : { 'Content-Type': 'application/json' }), ...headers },
    body: raw ? body : JSON.stringify(body) });
}
const call = async (...args) => { const response = await worker.fetch(req(...args), env, {}); return { status: response.status, body: await response.json() }; };

async function sendParts(cid, upload, data = bytes) {
  const parts = [];
  for (let n = 1; n <= upload.part_count; n++) {
    const slice = data.slice((n - 1) * upload.part_size, n * upload.part_size);
    const sent = await call(`/api/uploads/${cid}/parts/${n}?upload_id=${upload.upload_id}`, slice);
    expect(sent.status).toBe(200);
    parts.push(sent.body);
  }
  return parts;
}

describe('uploads in parts (B6)', () => {
  let cid;
  beforeEach(async () => {
    cid = await generate256tHash(bytes);
    bucket = memoryObjectStore();
    profiles = new Map();
    metadatas = new Map();
    charges = [];
    env = { ENVIRONMENT: 'local', CONTENT_BUCKET: bucket,
      USER_PROFILES: { idFromName: id => id, get: profileFor },
      CONTENT_METADATA: { idFromName: id => id, get: metadataFor },
      PAYMENT_RECORDS: ok, EXPIRATION_INDEX: ok, PLATFORM_STATS: ok };
  });

  it('stores and charges a file only once its parts hash to the CID', async () => {
    const opened = await call('/api/uploads', { cid, retention_months: 1, content_type: 'text/plain' });
    expect(opened.status).toBe(201);
    expect(opened.body).toMatchObject({ cid, part_size: 64, part_count: 3, size_bytes: 150 });
    const parts = await sendParts(cid, opened.body);
    expect(await bucket.head(cid)).toBeNull();
    expect(charges).toEqual([]);
    const done = await call(`/api/uploads/${cid}/complete`, { upload_id: opened.body.upload_id, parts });
    expect(done.status).toBe(201);
    expect(done.body).toMatchObject({ cid, size_bytes: 150, cost_cents: 1, cost_microdollars: opened.body.cost_microdollars });
    expect(opened.body.cost_cents).toBe(1); // the quote in whole cents, rounded up
    expect(charges).toEqual([opened.body.cost_microdollars / 10000]);
    expect(await (await bucket.get(cid)).text()).toBe('x'.repeat(150));
    expect(metadatas.get(cid).storage.data.get('upload-session')).toBeUndefined();
    expect((await call('/api/uploads', { cid })).body.error).toBe('content_exists');
  });

  it('deletes substituted bytes without charging', async () => {
    const opened = (await call('/api/uploads', { cid })).body;
    const parts = await sendParts(cid, opened, new TextEncoder().encode('y'.repeat(150)));
    const done = await call(`/api/uploads/${cid}/complete`, { upload_id: opened.upload_id, parts });
    expect([done.status, done.body.error]).toEqual([400, 'cid_mismatch']);
    expect(await bucket.head(cid)).toBeNull();
    expect(charges).toEqual([]);
    expect((await call('/api/uploads', { cid })).status).toBe(201);
  });

  it('refuses wrong part sizes, other accounts and a second upload of the same CID', async () => {
    const opened = (await call('/api/uploads', { cid })).body;
    expect((await call(`/api/uploads/${cid}/parts/1?upload_id=${opened.upload_id}`, bytes.slice(0, 10))).body.error).toBe('part_size_mismatch');
    expect((await call(`/api/uploads/${cid}/parts/4?upload_id=${opened.upload_id}`, bytes.slice(0, 64))).body.error).toBe('invalid_part');
    expect((await call(`/api/uploads/${cid}/parts/1?upload_id=${opened.upload_id}`, bytes.slice(0, 64), 'mallory')).status).toBe(404);
    expect((await call('/api/uploads', { cid }, 'bob')).body.error).toBe('upload_in_progress');
    expect((await call(`/api/uploads/${cid}/complete`, { upload_id: opened.upload_id, parts: [] })).body.error).toBe('invalid_parts');
  });

  it('keeps a verified file until the account can pay, then charges it', async () => {
    const opened = (await call('/api/uploads', { cid })).body;
    const parts = await sendParts(cid, opened);
    profileFor('alice').balance = 0;
    const refused = await call(`/api/uploads/${cid}/complete`, { upload_id: opened.upload_id, parts });
    expect([refused.status, refused.body.error]).toEqual([402, 'insufficient_balance']);
    expect(await bucket.head(cid)).not.toBeNull();
    profileFor('alice').balance = 100;
    expect((await call(`/api/uploads/${cid}/complete`, { upload_id: opened.upload_id, parts })).status).toBe(201);
  });

  it('caps open uploads per account and frees the slot on abort', async () => {
    const cids = await Promise.all([1, 2, 3, 4].map(i => generate256tHash(new TextEncoder().encode(String(i).repeat(100)))));
    const opened = [];
    for (const c of cids.slice(0, 3)) opened.push((await call('/api/uploads', { cid: c })).body);
    expect((await call('/api/uploads', { cid: cids[3] })).body.error).toBe('too_many_uploads');
    expect((await call(`/api/uploads/${cids[0]}/abort`, { upload_id: opened[0].upload_id })).body).toEqual({ aborted: true });
    expect((await call('/api/uploads', { cid: cids[3] })).status).toBe(201);
  });

  it('discards an abandoned upload when its session expires', async () => {
    vi.useFakeTimers();
    try {
      const opened = (await call('/api/uploads', { cid })).body;
      const parts = await sendParts(cid, opened);
      profileFor('alice').balance = 0;
      await call(`/api/uploads/${cid}/complete`, { upload_id: opened.upload_id, parts });
      const { storage, object } = metadatas.get(cid);
      expect(storage.alarmAt()).toBe(Date.parse(opened.expires_at));
      await object.alarm();
      expect(await bucket.head(cid)).not.toBeNull();
      vi.setSystemTime(Date.parse(opened.expires_at) + 1);
      await object.alarm();
      expect(await bucket.head(cid)).toBeNull();
      expect(storage.data.get('upload-session')).toBeUndefined();
    } finally { vi.useRealTimers(); }
  });

  it('refuses inline CIDs, files over 5 GiB, and unauthenticated callers', async () => {
    expect((await call('/api/uploads', { cid: await generate256tHash(new Uint8Array(10)) })).body.error).toBe('invalid_upload');
    const huge = 'AAFAAAAB' + cid.slice(8);
    expect((await call('/api/uploads', { cid: huge })).body.error).toBe('invalid_upload');
    expect((await call('/api/uploads', { cid: cid.slice(0, 90) })).body.error).toBe('invalid_upload');
    const anonymous = await worker.fetch(new Request('https://hashbin.org/api/uploads', { method: 'POST', body: '{}' }), env, {});
    expect(anonymous.status).toBe(401);
  });
});
