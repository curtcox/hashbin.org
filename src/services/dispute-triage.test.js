import { afterEach, describe, expect, it, vi } from 'vitest';
import { MODERATION_PATH, moderationBody, triageDispute } from './dispute-triage.js';
import { handleCreateDispute, handleGetContentDisputes } from '../api/disputes.js';
import { DisputeRecord } from '../durable-objects/dispute-record.js';

afterEach(() => vi.unstubAllGlobals());

function memoryState() {
  const storage = new Map();
  return { storage: { get: async k => storage.get(k), put: async (k, v) => storage.set(k, v), delete: async k => storage.delete(k) } };
}

/** A disputable text upload, a real DisputeRecord, and captured alerts. */
function setup({ text = 'some disputed words', contentType = 'text/plain', key = 'dba_test_key' } = {}) {
  const record = new DisputeRecord(memoryState(), {});
  const alerts = [];
  const env = {
    DBA_MODERATION_KEY: key,
    DISPUTE_AUTOMATION: 'off', // the decision tiers have their own tests (dispute-tiers.test.js)
    DBA_ISSUER: 'https://dba.test',
    DISPUTE_INDEX: { idFromName: n => n, get: () => ({ fetch: async request => Response.json(new URL(request.url).pathname === '/rate-limit' ? { allowed: true } : { ok: true }) }) },
    DISPUTE_RECORD: { idFromName: n => n, get: () => ({ fetch: request => record.fetch(request) }) },
    CONTENT_METADATA: { idFromName: n => n, get: () => ({ fetch: async request => new URL(request.url).pathname === '/content' ? Response.json({ content_type: contentType, size_bytes: text.length }) : Response.json({ ok: true }) }) },
    CONTENT_BUCKET: {
      put: async () => {},
      get: async (_cid, options) => ({ arrayBuffer: async () => new TextEncoder().encode(text).slice(0, options?.range?.length).buffer })
    },
    ALERT_STORE: { idFromName: n => n, get: () => ({ fetch: async request => { alerts.push(await request.json()); return Response.json({ ok: true }); } }) }
  };
  return { env, record, alerts };
}

function stubDba(answer) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return answer();
  }));
  return calls;
}

const verdict = refused => Response.json({ model: 'omni-moderation-latest', flagged: refused.length > 0, refused, threshold: 0.8, results: [], cost_microdollars: 10 });

async function dispute(env, cid = 'text-cid-0001') {
  const pending = [];
  const request = new Request('https://hashbin.test/api/disputes', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' },
    body: JSON.stringify({ cid, claim_type: 'other', evidence: 'This page harasses me by name and should come down.', contact: { type: 'email', value: 'r@example.com' } })
  });
  request.waitUntil = p => pending.push(p);
  const response = await handleCreateDispute(request, env);
  await Promise.all(pending);
  return response;
}

describe('dispute triage with DBA moderation', () => {
  it('screens disputed text through DBA, keeps the verdict for admins only, and alerts on child safety', async () => {
    const { env, record, alerts } = setup();
    let refused = ['harassment'];
    const calls = stubDba(() => verdict(refused));
    expect((await dispute(env)).status).toBe(201);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://dba.test${MODERATION_PATH}`);
    expect(calls[0].headers.Authorization).toBe('Bearer dba_test_key');
    expect(calls[0].body).toEqual({ input: ['some disputed words'] });
    const active = await (await record.fetch(new Request('http://internal/dispute'))).json();
    expect(active.triage).toMatchObject({ screened: true, flagged: true, refused: ['harassment'], model: 'omni-moderation-latest' });
    expect(alerts).toHaveLength(0);

    const shown = await (await handleGetContentDisputes(new Request('https://hashbin.test/x'), env, 'text-cid-0001', null)).json();
    expect(shown.disputes[0].triage).toBeUndefined();

    refused = ['sexual/minors'];
    const triage = await triageDispute(env, 'text-cid-0001', 'text/plain', active);
    expect(triage.refused).toEqual(['sexual/minors']);
    expect(alerts).toEqual([expect.objectContaining({ type: 'dispute_triage', severity: 'critical', metadata: expect.objectContaining({ dispute_id: active.dispute_id }) })]);
    expect(JSON.stringify(alerts)).not.toContain('some disputed words');
  });

  it('records why a screen failed and never fails the dispute', async () => {
    const { env, record } = setup();
    stubDba(() => Response.json({ error: 'x', code: 'payer_not_available' }, { status: 409 }));
    expect((await dispute(env)).status).toBe(201);
    const active = await (await record.fetch(new Request('http://internal/dispute'))).json();
    expect(active.triage).toMatchObject({ screened: false, reason: 'payer_not_available' });

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    expect(await triageDispute(env, 'text-cid-0001', 'text/plain', active)).toMatchObject({ screened: false, reason: 'moderation_unavailable' });
  });

  it('skips binary content, alias disputes, and sites without the key', async () => {
    const calls = stubDba(() => verdict([]));
    expect(await triageDispute(setup({ contentType: 'image/png' }).env, 'image-cid-001', 'image/png', { dispute_id: 'd' })).toBeNull();
    expect(await triageDispute(setup().env, '@somename', 'text/plain', { dispute_id: 'd' })).toBeNull();
    const { env, record } = setup({ key: null });
    expect((await dispute(env)).status).toBe(201);
    expect((await (await record.fetch(new Request('http://internal/dispute'))).json()).triage).toBeUndefined();
    expect(calls).toHaveLength(0);
  });

  it('keeps a verdict only for the dispute it was made for', async () => {
    const { env, record } = setup({ key: null });
    await dispute(env);
    const answer = await (await record.fetch(new Request('http://internal/triage', { method: 'POST', body: JSON.stringify({ dispute_id: 'other', triage: { screened: true } }) }))).json();
    expect(answer.recorded).toBe(false);
  });

  it('cuts long text into DBA-sized items under its body limit', () => {
    const body = JSON.parse(moderationBody('a'.repeat(100_000)));
    expect(body.input.map(s => s.length)).toEqual([32_768, 32_768, 32_768, 1_696]);
    const wide = moderationBody('\u0001'.repeat(96 * 1024));
    expect(new TextEncoder().encode(wide).length).toBeLessThanOrEqual(240 * 1024);
  });
});
