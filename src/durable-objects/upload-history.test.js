import { describe, it, expect, vi } from 'vitest';
import { memoryState } from '../../test-utils/alias-fixture.js';
import { UserProfile } from './user-profile.js';
import { handleGetUserUploads } from '../api/user.js';
import { UPLOAD_PREFIX } from './upload-history.js';

// A 256t CID for a 1 KiB file whose hash bytes are all `i`.
const cid = i => { const p = Buffer.alloc(6); p.writeUIntBE(1024, 0, 6); return p.toString('base64url') + Buffer.alloc(64, i % 256).toString('base64url'); };
const upload = i => ({ content_hash: cid(i), size_bytes: i, grant_id: i % 2 ? 'g1' : null,
  uploaded_at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString() });

function profileWith(extra = {}) {
  const state = memoryState({ profile: { user_id: 'u', balance_cents: 0, api_keys: [], oauth_grants: [], ...extra } });
  return { state, object: new UserProfile(state, { ENVIRONMENT: 'local' }) };
}
const get = async (object, query = '') => (await object.fetch(new Request(`https://internal/uploads${query}`))).json();

describe('upload history rows', () => {
  it('moves a legacy profile.uploads array into rows, keeping order and count', async () => {
    const { state, object } = profileWith({ uploads: Array.from({ length: 300 }, (_, i) => upload(i)) });
    const first = await get(object, '?limit=100');
    expect(first.total_count).toBe(300);
    expect(first.uploads.map(u => u.size_bytes).slice(0, 3)).toEqual([299, 298, 297]);
    expect(state.values.get('profile').uploads).toBeUndefined();
    expect([...state.values.keys()].filter(key => key.startsWith(UPLOAD_PREFIX))).toHaveLength(300);
    const seen = [...first.uploads];
    for (let cursor = first.cursor; cursor;) {
      const page = await get(object, `?limit=100&cursor=${encodeURIComponent(cursor)}`);
      seen.push(...page.uploads); cursor = page.cursor;
    }
    expect(seen.map(u => u.size_bytes)).toEqual(Array.from({ length: 300 }, (_, i) => 299 - i));
    const oldest = await get(object, '?limit=2&order=oldest');
    expect(oldest.uploads.map(u => u.size_bytes)).toEqual([0, 1]);
    const next = await get(object, `?limit=2&order=oldest&cursor=${encodeURIComponent(oldest.cursor)}`);
    expect(next.uploads.map(u => u.size_bytes)).toEqual([2, 3]);
  });

  it('keeps the profile row small however many uploads there are', async () => {
    const { state, object } = profileWith();
    for (let i = 0; i < 1200; i++) {
      const response = await object.fetch(new Request('https://internal/uploads', { method: 'POST', body: JSON.stringify(upload(i)) }));
      expect(response.status).toBe(201);
    }
    expect(JSON.stringify(state.values.get('profile')).length).toBeLessThan(2000);
    expect((await get(object, '?limit=1')).total_count).toBe(1200);
  });

  it('shows each grant its 20 most recent uploads, oldest first', async () => {
    const { object } = profileWith({ uploads: Array.from({ length: 60 }, (_, i) => upload(i)),
      oauth_grants: [{ grant_id: 'g1', app_id: 'a', scopes: ['content:write'] }] });
    const response = await object.fetch(new Request('https://internal/oauth/grants'));
    const { authorizations } = await response.json();
    expect(authorizations[0].uploads.map(u => u.size_bytes)).toEqual(Array.from({ length: 20 }, (_, i) => 21 + 2 * i));
  });

  it('looks up metadata only for the page it returns', async () => {
    const { object } = profileWith({ uploads: Array.from({ length: 500 }, (_, i) => upload(i)) });
    const content = vi.fn(async request => new URL(request.url).pathname === '/content'
      ? Response.json({ size_bytes: 1, expires_at: '2099-01-01T00:00:00Z' }) : Response.json({}));
    const env = { ENVIRONMENT: 'local', USER_PROFILES: { idFromName: n => n, get: () => object },
      CONTENT_METADATA: { idFromName: n => n, get: () => ({ fetch: content }) } };
    const request = query => new Request(`https://hashbin.org/api/user/uploads${query}`, { headers: { Authorization: 'LocalDev u' } });
    const page = await (await handleGetUserUploads(request('?limit=10'), env)).json();
    expect(page.uploads).toHaveLength(10);
    expect(page.total_count).toBe(500);
    expect(page.has_more).toBe(true);
    expect(content.mock.calls.length).toBeLessThanOrEqual(20);
    content.mockClear();
    const bySize = await (await handleGetUserUploads(request('?limit=10&sort=size_desc'), env)).json();
    expect(bySize.sorted_over).toBe(200);
    expect(content.mock.calls.length).toBeLessThanOrEqual(400);
  });
});
