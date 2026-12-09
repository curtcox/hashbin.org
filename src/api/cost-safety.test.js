import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { authenticate } = vi.hoisted(() => ({ authenticate: vi.fn() }));
vi.mock('../auth/middleware.js', () => ({ authenticate }));
import { handleMoneyMoved } from './retention-quote.js';
import { handleExtendContent } from './content.js';

const binding = fetch => ({ idFromName: name => name, get: () => ({ fetch }) });
const post = body => new Request('https://hashbin.org/api/test', { method: 'POST',
  headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  authenticate.mockResolvedValue({ authenticated: true, user: { userId: 'user', email: 'test@example.com' } });
});
afterEach(() => vi.useRealTimers());

describe('cost safety at API boundaries', () => {
  it('sends deposits and donations to tally: hashbin takes no card payments', async () => {
    const response = await handleMoneyMoved(post({ amount_cents: 2000 }), { TALLY_ORIGIN: 'https://tally.test' });
    expect(response.status).toBe(410);
    expect(await response.json()).toMatchObject({ error: 'deposits_moved', topup_url: 'https://tally.test/?service=hashbin' });
  });

  it('rejects an over-cap extension before debiting a balance', async () => {
    const profileFetch = vi.fn();
    const env = { USER_PROFILES: binding(profileFetch), CONTENT_METADATA: binding(async () => Response.json({
      size_bytes: 1000, expires_at: '2035-12-01T00:00:00Z'
    })) };
    expect((await handleExtendContent(post({ months_to_add: 2 }), env, 'file')).status).toBe(400);
    expect(profileFetch).not.toHaveBeenCalled();
  });

});
