import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { namespace, setupDba, ISSUER, DBA_ACCOUNT, now } from '../../test-utils/dba-fixture.js';
import { signCredential, signProvenance, signStatusList } from '../vendor/devicebasedauth/issuer.js';
import { decodeJws, jwkThumbprint } from '../vendor/devicebasedauth/jose.js';
import { ContentMetadata } from '../durable-objects/content-metadata.js';
import { ExpirationIndex } from '../durable-objects/expiration-index.js';
import { resetStepKeys } from '../services/step-keys.js';
import { validateImportSettings } from './imports.js';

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
    const statement = await signProvenance({ iss: ISSUER, aud: body.site, sub: DBA_ACCOUNT, jti: `prv_${String(++n).padStart(16, '0')}`, iat: now(),
      content: { sha256: hex(await crypto.subtle.digest('SHA-256', FILE)), size: FILE.length, media_type: 'text/html' },
      source: { kind: 'github.commit', asserted_by: 'proxy', repository: 'acme/site', repository_id: '101', sha: SHA, path: body.source.path, ref: 'main' } }, t.signer);
    return new Response(FILE, { headers: { 'content-type': 'text/html', 'dba-provenance': statement, 'dba-cost-microdollars': '50' } });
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
    expect((await t.call(t.session('/api/imports/dropbox', { method: 'PUT', body: '{}' }))).status).toBe(404);
    expect((await t.call(t.session('/api/imports/github', { method: 'DELETE' }))).status).toBe(200);
    expect(dba.revoked).toBe(1);
  });
});
