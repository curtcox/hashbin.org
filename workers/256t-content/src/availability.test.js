import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setTimeout as realTimeout } from 'node:timers/promises';

function cidFor(size = 100) {
  const prefix = Buffer.alloc(6);
  prefix.writeUIntBE(size, 0, 6);
  return prefix.toString('base64url') + Buffer.alloc(64, 42).toString('base64url');
}

const cid = cidFor();
function request(ip = '192.0.2.1') {
  return new Request(`https://256t.us/${cid}`, { headers: { 'CF-Connecting-IP': ip } });
}

describe('content worker availability counts (S23)', () => {
  let worker, env, calls, replies;

  beforeEach(async () => {
    vi.stubGlobal('scheduler', { wait: realTimeout });
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-17T00:00:00Z'));
    worker = (await import('./index.js')).default;
    calls = [];
    replies = [];
    env = {
      ENVIRONMENT: 'local',
      CONTENT_METADATA: { idFromName: name => name, get: () => ({ fetch: async req => {
        const body = req.method === 'POST' ? await req.text() : '';
        const parsed = body ? JSON.parse(body) : {};
        calls.push({ path: new URL(req.url).pathname, report: parsed.report });
        const next = req.url.endsWith('/availability/report') ? {} : replies.shift() || { count: 0, status: 429 };
        const { status = 200, ...rest } = next;
        return Response.json({ ...rest, ...(parsed.report && next.accept !== false ? { report_accepted: true } : {}) }, { status });
      } }) },
      CONTENT_BUCKET: {
        head: vi.fn(async () => null),
        get: vi.fn(async key => key.endsWith('.meta') ? { json: async () => ({ version: 2, expires_at: '2036-10-17T00:00:00Z' }) }
          : key === cid ? { body: 'a'.repeat(100), size: 100 } : null)
      }
    };
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('says why a 429 happened and links to the numbers', async () => {
    replies.push({ count: 0, status: 429, reason: 'brake' });
    const response = await worker.fetch(request(), env);
    expect(response.status).toBe(429);
    expect(response.headers.get('x-hashbin-limit-reason')).toBe('brake');
    expect(response.headers.get('link')).toBe(`<https://hashbin.org/info.html?cid=${cid}&limited=brake#availability>; rel="help"`);
    expect(await response.text()).toContain(`See availability for this file: https://hashbin.org/info.html?cid=${cid}`);
  });

  it('counts each outcome once and sends the counts with the next reservation', async () => {
    replies.push({ count: 1, expires_at: Date.now() + 60000, source: 'purchased' });
    expect((await worker.fetch(request(), env)).status).toBe(200);
    expect((await worker.fetch(request(), env)).status).toBe(429); // lease used up: allowance
    for (let i = 0; i < 30; i++) await worker.fetch(request('192.0.2.9'), env); // fills the per-IP window
    const perIp = await worker.fetch(request('192.0.2.9'), env);
    expect(perIp.headers.get('x-hashbin-limit-reason')).toBe('requester');
    expect(calls).toHaveLength(2);
    expect(calls[0].report).toBeUndefined();
    expect(calls[1].report).toMatchObject({ served: { purchased: 1, included: 0 } });
    vi.advanceTimersByTime(60000);
    replies.push({ count: 0, status: 451 });
    expect((await worker.fetch(request('192.0.2.3'), env)).status).toBe(451);
    const report = calls[2].report;
    expect(report.served).toMatchObject({ purchased: 0 });
    // The second request and 30 more reached the empty lease (allowance); the next was refused per IP.
    expect(report.limited).toEqual({ allowance: 31, brake: 0, requester: 1, budget: 0 });
  });

  it('keeps a rejected report and sends it again with the same id', async () => {
    replies.push({ count: 0, status: 404 });
    expect((await worker.fetch(request(), env)).status).toBe(404);
    vi.advanceTimersByTime(60000);
    replies.push({ count: 0, status: 404, accept: false });
    await worker.fetch(request(), env);
    const first = calls[1].report;
    expect(first.unavailable.gone).toBe(1);
    vi.advanceTimersByTime(60000);
    replies.push({ count: 0, status: 404 });
    await worker.fetch(request(), env);
    expect(calls[2].report).toEqual(first);
    vi.advanceTimersByTime(60000);
    await worker.fetch(request(), env);
    expect(calls[3].report.unavailable.gone).toBe(2);
  });

  it('flushes an idle file once, 25 seconds after its first unreported count', async () => {
    const waits = [];
    const ctx = { waitUntil: promise => waits.push(promise) };
    replies.push({ count: 0, status: 429 });
    await worker.fetch(request(), env, ctx);
    await worker.fetch(request(), env, ctx);
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(25000);
    await Promise.all(waits);
    expect(calls[1]).toMatchObject({ path: '/availability/report', report: { limited: { allowance: 2 } } });
    // A report went less than a minute ago, so the next idle flush waits for later traffic.
    await worker.fetch(request(), env, ctx);
    vi.advanceTimersByTime(25000);
    await Promise.all(waits);
    expect(calls).toHaveLength(2);
    vi.advanceTimersByTime(15000);
    replies.push({ count: 0, status: 429 });
    await worker.fetch(request(), env, ctx); // the empty lease expired: the reservation carries the later count
    expect(calls[2]).toMatchObject({ path: '/download/reserve', report: { limited: { allowance: 1 } } });
  });
});
