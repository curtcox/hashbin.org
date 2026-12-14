import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { memoryObjectStore } from './storage/memory.js';
import { contentStore, backupStore } from './storage/index.js';
import { SIGN_IN_PROVIDERS, sessionProvider } from './sign-in/index.js';

// PRINCIPLES.md §3.3.2: Clerk and R2 are reached only through src/providers/.

const tracked = pattern => execFileSync('git', ['grep', '-nE', pattern, '--', 'src', 'workers', ':!*.test.js', ':!*.toml', ':!src/providers/**'], { encoding: 'utf8' }).trim().split('\n');
const nowhere = pattern => {
  try { return tracked(pattern); } catch (error) { if (error.status === 1) return []; throw error; }
};

describe('provider boundaries', () => {
  it('keeps Clerk inside src/providers/sign-in', () => {
    expect(nowhere("@clerk/backend|CLERK_(SECRET|PUBLISHABLE)_KEY|CLERK_WEBHOOK_SECRET")).toEqual([]);
  });

  it('keeps storage bindings inside src/providers/storage', () => {
    expect(nowhere('env\\.[A-Z_]*BUCKET')).toEqual([]);
  });

  it('selects the configured bindings', () => {
    const env = { CONTENT_BUCKET: { name: 'content' }, BACKUP_BUCKET: { name: 'backup' } };
    expect(contentStore(env)).toBe(env.CONTENT_BUCKET);
    expect(backupStore(env)).toBe(env.BACKUP_BUCKET);
  });

  it('offers Clerk as the session provider', () => {
    expect(sessionProvider()).toBe(SIGN_IN_PROVIDERS.clerk);
    expect(sessionProvider().configured({})).toBe(false);
    expect(sessionProvider().configured({ CLERK_SECRET_KEY: 'sk_live_x' })).toBe(true);
    expect(sessionProvider().testKeys({ CLERK_PUBLISHABLE_KEY: 'pk_test_x' })).toBe(true);
    expect(sessionProvider().publishableKey({})).toBe(null);
  });
});

describe('memory object store', () => {
  it('stores, reads ranges, reports heads and deletes', async () => {
    const store = memoryObjectStore();
    await store.put('cid', new TextEncoder().encode('hello world'), { httpMetadata: { contentType: 'text/plain' } });
    expect(await (await store.get('cid')).text()).toBe('hello world');
    const part = await store.get('cid', { range: { offset: 6, length: 5 } });
    expect([part.size, part.range, await new Response(part.body).text()]).toEqual([11, { offset: 6, length: 5 }, 'world']);
    expect(await store.head('cid')).toMatchObject({ size: 11, httpMetadata: { contentType: 'text/plain' } });
    await store.put('cid.meta', JSON.stringify({ a: 1 }));
    expect(await (await store.get('cid.meta')).json()).toEqual({ a: 1 });
    await store.delete(['cid', 'cid.meta']);
    expect([await store.get('cid'), await store.head('cid.meta')]).toEqual([null, null]);
  });

  it('joins multipart parts only on complete, and checks their etags', async () => {
    const store = memoryObjectStore();
    const upload = await store.createMultipartUpload('big', { httpMetadata: { contentType: 'text/plain' } });
    const second = await store.resumeMultipartUpload('big', upload.uploadId).uploadPart(2, 'world');
    const first = await upload.uploadPart(1, new TextEncoder().encode('hello '));
    expect(await store.head('big')).toBeNull();
    await expect(upload.complete([first, { partNumber: 2, etag: 'wrong' }])).rejects.toThrow();
    expect(await upload.complete([first, second])).toEqual({ key: 'big', size: 11 });
    expect(await (await store.get('big')).text()).toBe('hello world');
    await expect(upload.uploadPart(3, 'x')).rejects.toThrow();
    const dropped = await store.createMultipartUpload('gone');
    await dropped.uploadPart(1, 'x');
    await dropped.abort();
    await expect(dropped.complete([])).rejects.toThrow();
    expect(await store.head('gone')).toBeNull();
  });

  it('lists by prefix, page and delimiter', async () => {
    const store = memoryObjectStore();
    for (const key of ['snapshots/a/1', 'snapshots/a/2', 'snapshots/b/1', 'other']) await store.put(key, 'x');
    expect((await store.list({ prefix: 'snapshots/', delimiter: '/' })).delimitedPrefixes).toEqual(['snapshots/a/', 'snapshots/b/']);
    const first = await store.list({ prefix: 'snapshots/', limit: 2 });
    expect([first.objects.map(o => o.key), first.truncated]).toEqual([['snapshots/a/1', 'snapshots/a/2'], true]);
    const rest = await store.list({ prefix: 'snapshots/', limit: 2, cursor: first.cursor });
    expect([rest.objects.map(o => o.key), rest.truncated]).toEqual([['snapshots/b/1'], false]);
  });
});
