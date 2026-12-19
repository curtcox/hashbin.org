import { describe, expect, it, vi } from 'vitest';

const { authenticateMock } = vi.hoisted(() => ({ authenticateMock: vi.fn() }));
vi.mock('../auth/middleware.js', async () => ({ ...(await vi.importActual('../auth/middleware.js')), authenticate: authenticateMock }));
import { handleUploadContent } from './content-upload.js';

authenticateMock.mockResolvedValue({ authenticated: true, user: { userId: 'user_1', authMethod: 'clerk', profile: { user_id: 'user_1' } } });
const FAULT = 'internal error; reference = abc123';

/** A stand-in account with $100. `faults[path]` lists what goes wrong on each call to it. */
function world(faults = {}) {
  const state = { balance: 10000, receipts: new Map(), stored: 0, recorded: 0, debits: 0 };
  const fault = name => faults[name]?.shift();
  const answer = async (name, work) => {
    const kind = fault(name);
    if (kind === 'before') throw new Error(FAULT);
    if (kind === '500') return Response.json({ error: FAULT }, { status: 500 });
    const reply = work();
    if (kind === 'after') throw new Error(FAULT);
    return Response.json(reply);
  };
  const profile = { fetch: async request => {
    const { pathname } = new URL(request.url);
    const data = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
    return answer(pathname, () => {
      if (pathname === '/circle') return { account_id: 'user_1', binding: null };
      if (pathname === '/circle/admit') return { admitted: true };
      if (pathname === '/balance/debit') {
        expect(data.request_id).toMatch(/^upload:/);
        if (!state.receipts.has(data.request_id)) { state.receipts.set(data.request_id, {}); state.debits++; state.balance -= data.amount_microdollars / 10000; }
        return { balance_before_cents: 10000, balance_after_cents: state.balance };
      }
      if (pathname === '/balance/receipt') return state.receipts.get(data.request_id) || { cancelled: true };
      if (pathname === '/balance/deposit') { state.balance += data.amount_microdollars / 10000; return {}; }
      return { balance_cents: state.balance };
    });
  } };
  let row = null;
  const content = { fetch: async request => {
    const { pathname } = new URL(request.url);
    if (pathname === '/content') {
      const data = await request.json();
      if (row) return Response.json({ error: 'Content already exists', content: row }, { status: 409 });
      const kind = fault(pathname);
      if (kind !== 'before') { row = { expires_at: '2027-01-19T00:00:00Z', retention_payments: [{ payment_id: data.payment_id }] }; state.recorded++; }
      if (kind) throw new Error(FAULT);
      return Response.json(row, { status: 201 });
    }
    return answer(pathname, () => pathname === '/exists' ? { exists: false } : { expires_at: '2027-01-19T00:00:00Z' });
  } };
  const other = { idFromName: n => n, get: () => ({ fetch: async () => Response.json({}) }) };
  const env = {
    USER_PROFILES: { idFromName: n => n, get: () => profile }, CONTENT_METADATA: { idFromName: n => n, get: () => content },
    PAYMENT_RECORDS: other, EXPIRATION_INDEX: other, PLATFORM_STATS: other,
    CONTENT_BUCKET: { put: async () => { if (fault('put')) throw new Error(FAULT); state.stored++; } }
  };
  const upload = () => handleUploadContent(new Request('https://hashbin.test/api/content', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: new Uint8Array(5000)
  }), env);
  return { state, upload };
}

describe('uploads during a Cloudflare fault', () => {
  it.each([['/balance', 'before'], ['/exists', 'before'], ['/exists', '500'], ['/balance/debit', 'before'], ['/balance/debit', 'after'], ['/balance/debit', '500'], ['put', 'before'], ['/content', 'before'], ['/content', 'after'], ['/uploads', 'before']])(
    'saves and charges once when %s fails once (%s)', async (path, kind) => {
      const { state, upload } = world({ [path]: [kind] });
      expect((await upload()).status).toBe(201);
      expect(state).toMatchObject({ debits: 1, stored: 1, recorded: 1 });
      expect(state.balance).toBeLessThan(10000);
    });

  it.each([['/balance/debit', 'before'], ['/balance/debit', 'after'], ['/balance/debit', '500'], ['put', 'before']])(
    'charges nothing when %s keeps failing (%s)', async (path, kind) => {
      const { state, upload } = world({ [path]: [kind, kind, kind] });
      const response = await upload();
      expect(response.status).toBe(500);
      expect((await response.json()).message).toContain('not charged');
      expect(state).toMatchObject({ balance: 10000, stored: 0, recorded: 0 });
    });

  it('does not claim a refund it could not make', async () => {
    const down = ['before', 'before', 'before'];
    const response = await world({ put: [...down], '/balance/deposit': [...down] }).upload();
    expect((await response.json()).message).toContain('may not have been returned');
  });
});
