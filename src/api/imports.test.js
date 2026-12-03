import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { namespace, setupDba, ISSUER, DBA_ACCOUNT, now } from '../../test-utils/dba-fixture.js';
import { signCredential, signProvenance, signStatusList } from '../vendor/devicebasedauth/issuer.js';
import { signSiteEvent } from '../vendor/devicebasedauth/site-events.js';
import { decodeJws, jwkThumbprint } from '../vendor/devicebasedauth/jose.js';
import { ContentMetadata } from '../durable-objects/content-metadata.js';
import { ExpirationIndex } from '../durable-objects/expiration-index.js';
import { resetStepKeys } from '../services/step-keys.js';
import { validateImportSettings } from './imports.js';
import { syncPlan, validateSyncSource } from './import-syncs.js';

// DBA STATUS B17 VX12 (its GH5, MS13, GO12): a file imported through devicebasedauth.org, stored
// as an upload, with DBA's proxy-asserted statement kept on the content.

const FILE = new TextEncoder().encode('<h1>release notes</h1>\n');
const SHA = 'a94a8fe5ccb19ba61c4c0873d391e987982fbbd3';
const source = { repository_id: '101', path: 'dist/notes.html', ref: 'main' };
let t; let dba; let n = 0;

const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

/** The import half of a fake devicebasedauth.org, in front of the fixture's issuer. */
function fakeDba(t) {
  const d = { enrollments: [], calls: [], revoked: 0, statusUri: `${ISSUER}/status/imports`, statusBytes: new Uint8Array(16), answer: null };
  const issue = async () => {
    const { header, payload } = d.enrollments.at(-1);
    const at = now();
    return signCredential({ iss: ISSUER, sub: 'dev_IMPORT0001', acct: payload.requested_account, aud: payload.aud, cid: 'crd_IMPORT0001', jti: 'crd_IMPORT0001.1', iat: at, nbf: at, exp: at + payload.lifetime_seconds - 10,
      cnf: { jkt: await jwkThumbprint(header.jwk) }, device: payload.device, grants: d.grants ?? payload.grants, status: { status_list: { idx: 0, uri: d.statusUri } }, ver: 1 }, t.signer);
  };
  const base = t.fetch;
  vi.stubGlobal('fetch', async (input, init = {}) => {
    const url = new URL(String(input));
    const headers = new Headers(init.headers);
    if (url.href === d.statusUri) return new Response(await signStatusList({ uri: d.statusUri, bytes: d.statusBytes, issuer: ISSUER }, t.signer));
    if (url.origin !== ISSUER || !url.pathname.startsWith('/api/v1/') || url.pathname === '/api/v1/audiences/hashbin.org') return base(input, init);
    if (url.pathname === '/api/v1/enrollments') {
      d.enrollments.push(decodeJws(JSON.parse(init.body).request));
      return Response.json({ enrollment_id: 'enr_import0001', approval_url: `${ISSUER}/approve.html#enr_ticket`, poll_url: `${ISSUER}/api/v1/enrollments/enr_import0001?poll_token=secret-poll`, expires_in: 900, interval: 3 });
    }
    if (url.pathname === '/api/v1/enrollments/enr_import0001') return Response.json({ status: 'approved', credential: await issue() });
    if (url.pathname === '/api/v1/self/revoke') { d.revoked++; return Response.json({ revoked: ['x'] }); }
    const body = JSON.parse(init.body);
    d.calls.push({ path: url.pathname, body, authorization: headers.get('authorization'), proof: decodeJws(headers.get('dpop')).payload });
    if (d.answer) return d.answer(body);
    const file = d.file ?? FILE;
    const statement = await signProvenance({ iss: ISSUER, aud: body.site, sub: DBA_ACCOUNT, jti: `prv_${String(++n).padStart(16, '0')}`, iat: now(),
      content: { sha256: hex(await crypto.subtle.digest('SHA-256', file)), size: file.length, media_type: 'text/html' },
      source: body.source.gist_id ? { kind: 'github.gist', asserted_by: 'proxy', gist_id: body.source.gist_id, revision: SHA, path: body.source.file }
        : body.source.media_item_id ? { kind: 'google.photos', asserted_by: 'proxy', media_item_id: body.source.media_item_id }
        : { kind: 'github.commit', asserted_by: 'proxy', repository: 'acme/site', repository_id: '101', sha: SHA, path: body.source.path, ref: 'main' } }, t.signer);
    return new Response(file, { headers: { 'content-type': 'text/html', 'dba-provenance': statement, 'dba-cost-microdollars': '50' } });
  });
  return d;
}

const put = (vendor, body) => t.call(t.session(`/api/imports/${vendor}`, { method: 'PUT', body: JSON.stringify(body) }));
const finish = vendor => t.call(t.session(`/api/imports/${vendor}/finish`, { method: 'POST' }));
const run = (vendor, body) => t.call(t.session(`/api/imports/${vendor}/run`, { method: 'POST', body: JSON.stringify(body) }));
const balance = async () => (await (await t.call(t.session('/api/balance'))).json()).balance_cents;

beforeEach(async () => {
  resetStepKeys();
  t = await setupDba();
  t.env.CONTENT_METADATA = namespace(ContentMetadata, () => t.env);
  t.env.EXPIRATION_INDEX = namespace(ExpirationIndex, () => t.env);
  const objects = new Map();
  t.env.CONTENT_BUCKET = {
    put: async (key, value) => { objects.set(key, value); return { key }; },
    get: async key => objects.has(key) ? { arrayBuffer: async () => objects.get(key) } : null,
    head: async key => objects.has(key) ? { key } : null,
    delete: async key => { objects.delete(key); }
  };
  dba = fakeDba(t);
  expect((await t.link()).status).toBe(200);
  expect((await t.call(t.session('/api/balance/dev-deposit', { method: 'POST', body: JSON.stringify({ amount_cents: 500 }) }))).status).toBeLessThan(300);
});
afterEach(() => vi.unstubAllGlobals());

describe('import sources (DBA B17 VX12)', () => {
  it('enrolls a read credential for the chosen repository, imports a file and keeps DBA’s statement', async () => {
    const started = await put('github', { resources: ['repo:101', 'path:dist/*'] });
    expect(started.status).toBe(202);
    const view = await started.json();
    expect(view).toMatchObject({ vendor: 'github', state: 'pending', resources: ['path:dist/*', 'repo:101'], approval_url: `${ISSUER}/approve.html#enr_ticket`, cost_cents: 1 });
    expect(JSON.stringify(view)).not.toContain('secret-poll');
    const { header, payload } = dba.enrollments[0];
    expect(header.jwk.d).toBeUndefined();
    expect(payload).toMatchObject({ aud: ['github.com'], requested_by: 'https://hashbin.org', requested_account: DBA_ACCOUNT, lifetime_seconds: 30 * 86400,
      device: { name: 'hashbin.org imports (github)' }, grants: [{ actions: ['github:contents:read'], resources: ['path:dist/*', 'repo:101'] }] });
    expect(await (await finish('github')).json()).toMatchObject({ state: 'active', credential: { id: 'crd_IMPORT0001' } });

    const before = await balance();
    const imported = await run('github', { source });
    expect(imported.status, await imported.clone().text()).toBe(201);
    const body = await imported.json();
    expect(body).toMatchObject({ size_bytes: FILE.length, import_cost_cents: 1, dba_cost_microdollars: 50,
      provenance: { kind: 'github.commit', asserted_by: 'proxy', source_verified: true, publisher: DBA_ACCOUNT, source: { repository: 'acme/site', sha: SHA, path: 'dist/notes.html' } } });
    expect(before - await balance()).toBe(body.cost_cents);
    expect(dba.calls[0]).toMatchObject({ path: '/api/v1/github/import', body: { site: 'hashbin.org', source }, authorization: expect.stringMatching(/^DBA ey/), proof: { htm: 'POST', htu: `${ISSUER}/api/v1/github/import` } });
    // Shown publicly, like an attached statement.
    const shown = await (await t.call(new Request(`http://localhost:8787/api/content/${body.cid}/provenance`))).json();
    expect(shown.statements).toHaveLength(1);
    expect(shown.statements[0]).toMatchObject({ kind: 'github.commit', asserted_by: 'proxy' });
    expect((await (await t.call(t.session('/api/imports'))).json()).sources.map(s => s.state)).toEqual(['active', 'none', 'none']);
  });

  it('passes DBA refusals on, refuses runs before approval, wider credentials and bad settings', async () => {
    expect((await run('github', { source })).status).toBe(409);
    await put('github', { resources: ['repo:101'] }); await finish('github');
    dba.answer = () => Response.json({ error: 'The file changed while it was read; try again', code: 'import_source_changed' }, { status: 409 });
    const changed = await run('github', { source });
    expect(changed.status).toBe(409);
    expect((await changed.json()).error).toBe('import_source_changed');
    dba.answer = () => Response.json({ error: 'Not granted', code: 'forbidden' }, { status: 403 });
    expect((await run('github', { source })).status).toBe(400);

    // An approval for more than was asked is refused.
    dba.grants = [{ actions: ['github:contents:read', 'github:contents:write'], resources: ['repo:101'] }];
    await put('microsoft', { resources: ['drive:b!abc'] });
    expect((await finish('microsoft')).status).toBe(403);

    for (const [vendor, body] of [['github', { resources: ['path:x'] }], ['google', { resources: ['drive:x'] }], ['microsoft', { resources: ['drive:a', 'drive:a'] }], ['google', { resources: ['file:1AbCdEfGhIjK'], lifetime_days: 31 }]]) {
      expect(() => validateImportSettings(vendor, body)).toThrow();
    }
    expect(() => validateImportSettings('google', { resources: [], gists: true })).toThrow();
    expect(validateImportSettings('github', { gists: true })).toEqual({ resources: [], gists: true, lifetime_days: 30 });
    expect(validateImportSettings('google', { photos: true })).toEqual({ resources: [], photos: true, lifetime_days: 30 });
    expect(() => validateImportSettings('github', { resources: ['repo:1'], photos: true })).toThrow();
    expect(() => validateImportSettings('google', { photos: 'yes' })).toThrow();
    expect((await t.call(t.session('/api/imports/dropbox', { method: 'PUT', body: '{}' }))).status).toBe(404);
    expect((await t.call(t.session('/api/imports/github', { method: 'DELETE' }))).status).toBe(200);
    expect(dba.revoked).toBe(1);
  });
});

describe('Gist and release imports', () => {
  it('asks DBA to read Gists only when chosen, and refuses Gist grants otherwise', async () => {
    await put('github', { resources: ['repo:101'], gists: true });
    expect(dba.enrollments[0].payload.grants).toEqual([{ actions: ['github:contents:read'], resources: ['repo:101'] }, { actions: ['github:gists:read'], resources: ['*'] }]);
    expect((await finish('github')).status).toBe(200);
    const gist = { gist_id: 'abc123', file: 'notes.md' };
    const imported = await run('github', { source: gist });
    expect(imported.status, await imported.clone().text()).toBe(201);
    expect((await imported.json()).provenance).toMatchObject({ kind: 'github.gist', source_verified: true, source: { gist_id: 'abc123', path: 'notes.md' } });
    expect(dba.calls.at(-1).body.source).toEqual(gist);

    dba.grants = [{ actions: ['github:gists:read'], resources: ['*'] }];
    await put('github', { resources: ['repo:101'] });
    expect((await finish('github')).status).toBe(403);
  });
});

describe('Google Photos imports', () => {
  it('asks DBA to read picked photos only when chosen, and cannot sync them', async () => {
    await put('google', { photos: true });
    expect(dba.enrollments[0].payload.grants).toEqual([{ actions: ['google:photos:read'], resources: ['*'] }]);
    expect((await finish('google')).status).toBe(200);
    const photo = { picker_session_id: 'ses1', media_item_id: 'p2' };
    const imported = await run('google', { source: photo });
    expect(imported.status, await imported.clone().text()).toBe(201);
    expect((await imported.json()).provenance).toMatchObject({ kind: 'google.photos', source_verified: true, source: { media_item_id: 'p2' } });
    expect(dba.calls.at(-1).body.source).toEqual(photo);
    const sync = await t.call(t.session('/api/imports/google/syncs', { method: 'POST', body: JSON.stringify({ source: photo, alias: 'pics' }) }));
    expect(sync.status).toBe(400);
    expect((await sync.json()).message).toMatch(/file_id/);

    dba.grants = [{ actions: ['google:photos:read'], resources: ['*'] }];
    await put('google', { resources: ['file:1AbCdEfGhIjK'] });
    expect((await finish('google')).status).toBe(403);
  });
});

describe('import syncs (DBA B17 VX12 sync)', () => {
  const event = async (data, type = 'github.event', acct = DBA_ACCOUNT, jti = `evt_${++n}`) => signSiteEvent({ iss: ISSUER, acct, jti, iat: now(), type, data }, t.signer);
  const deliver = (id, jws) => t.call(new Request(`http://localhost:8787/api/imports/sync/${id}`, { method: 'POST', headers: { 'content-type': 'application/jwt' }, body: jws }));
  const resolve = async name => (await (await t.call(t.session(`/api/aliases/${name}/resolve`))).json()).cid;

  it('re-imports at the pushed commit, repoints the alias once per event and skips other refs', async () => {
    await put('github', { resources: ['repo:101'] }); await finish('github');
    const first = await (await run('github', { source })).json();
    expect((await t.call(t.session('/api/user/aliases/personal', { method: 'POST', body: JSON.stringify({ name: 'notes', cid: first.cid, months: 1 }) }))).status).toBe(201);
    const created = await t.call(t.session('/api/imports/github/syncs', { method: 'POST', body: JSON.stringify({ source, alias: 'notes' }) }));
    expect(created.status, await created.clone().text()).toBe(201);
    const sync = await created.json();
    expect(sync).toMatchObject({ vendor: 'github', alias: 'notes', source, cost_cents: 1, route_destination: { kind: 'hashbin', sync_id: sync.id } });

    dba.file = new TextEncoder().encode('<h1>release notes v2</h1>\n');
    const pushed = 'b'.repeat(40);
    const jws = await event({ provider: 'github', event: 'push', repository_id: '101', ref: 'refs/heads/main', sha: pushed });
    const before = await balance();
    const synced = await deliver(sync.id, jws);
    expect(synced.status, await synced.clone().text()).toBe(200);
    const result = await synced.json();
    expect(result).toMatchObject({ synced: true, alias: 'notes', provenance: { asserted_by: 'proxy' } });
    expect(result.cid).not.toBe(first.cid);
    expect(before - await balance()).toBe(result.cost_cents);
    expect(dba.calls.at(-1).body.source).toEqual({ ...source, sha: pushed });
    expect(await resolve('notes')).toBe(result.cid);

    // DBA's retry of the same event, another branch, a forged or misaddressed event: no import.
    const calls = dba.calls.length;
    expect(await (await deliver(sync.id, jws)).json()).toEqual({ duplicate: true });
    expect(await (await deliver(sync.id, await event({ repository_id: '101', ref: 'refs/heads/dev', sha: pushed }))).json()).toEqual({ skipped: 'other_ref' });
    expect((await deliver(sync.id, await event({ ref: 'refs/heads/main' }, 'microsoft.event'))).status).toBe(400);
    expect((await deliver(sync.id, await event({ ref: 'refs/heads/main' }, 'github.event', 'acct_someone_else'))).status).toBe(404);
    expect((await deliver(sync.id, (([h, p, sig]) => `${h}.${p}.${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`)(jws.split('.')))).status).toBe(401);
    expect((await deliver('syn_0000000000000000', jws)).status).toBe(404);
    expect(dba.calls.length).toBe(calls);

    const listed = (await (await t.call(t.session('/api/imports/syncs'))).json()).syncs;
    expect(listed).toMatchObject([{ id: sync.id, runs: 1, last_cid: result.cid, last_error: null }]);
    expect(listed[0].seen).toBeUndefined();
    expect((await t.call(t.session(`/api/imports/syncs/${sync.id}`, { method: 'DELETE' }))).status).toBe(200);
    expect((await deliver(sync.id, await event({ ref: 'refs/heads/main' }))).status).toBe(404);
  });

  it('refuses syncs without an active source or an owned alias, and reads events strictly', async () => {
    const create = body => t.call(t.session('/api/imports/github/syncs', { method: 'POST', body: JSON.stringify(body) }));
    expect((await create({ source, alias: 'notes' })).status).toBe(409);
    await put('github', { resources: ['repo:101'] }); await finish('github');
    expect((await create({ source, alias: 'notes' })).status).toBe(404);
    for (const [vendor, src] of [['github', { ...source, sha: SHA }], ['github', { repository_id: '101', path: 'a' }], ['microsoft', { drive_id: 'b!x' }], ['google', { file_id: 'short' }]]) {
      expect(() => validateSyncSource(vendor, src)).toThrow();
    }
    const sync = { vendor: 'github', source };
    expect(syncPlan(sync, { repository_id: '102', ref: 'refs/heads/main' })).toEqual({ skip: 'other_repository' });
    expect(syncPlan(sync, { repository_id: '101', ref: 'refs/heads/main', sha: '0'.repeat(40) })).toEqual({ skip: 'deleted' });
    expect(syncPlan(sync, { repository_id: '101', ref: 'refs/tags/main', sha: 'nope' })).toEqual({ source });
    const ms = { vendor: 'microsoft', source: { drive_id: 'b!x', item_id: '01ABC' } };
    expect(syncPlan(ms, { event: 'updated', item: { id: '01XYZ' } })).toEqual({ skip: 'other_item' });
    expect(syncPlan(ms, { event: 'updated', item: { id: '01ABC', deleted: true } })).toEqual({ skip: 'deleted' });
    expect(syncPlan(ms, { event: 'updated', item: { id: '01ABC' } })).toEqual({ source: ms.source });
    const rel = { vendor: 'github', source: validateSyncSource('github', { repository_id: '101', asset: 'site.zip' }) };
    expect(rel.source).toEqual({ repository_id: '101', asset: 'site.zip' });
    expect(() => validateSyncSource('github', { repository_id: '101', asset: 'site.zip', ref: 'main' })).toThrow();
    expect(syncPlan(rel, { event: 'push', repository_id: '101', ref: 'refs/heads/main' })).toEqual({ skip: 'not_release' });
    expect(syncPlan(rel, { event: 'release', action: 'deleted', repository_id: '101', tag_name: 'v2' })).toEqual({ skip: 'other_action' });
    expect(syncPlan(rel, { event: 'release', action: 'published', repository_id: '102', tag_name: 'v2' })).toEqual({ skip: 'other_repository' });
    expect(syncPlan(rel, { event: 'release', action: 'published', repository_id: '101', tag_name: 'v2' })).toEqual({ source: { repository_id: '101', asset: 'site.zip', tag: 'v2' } });
  });
});
