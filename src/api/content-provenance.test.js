import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupDba, ISSUER, DBA_ACCOUNT, now, newIssuerKey } from '../../test-utils/dba-fixture.js';
import { issuerSigner, signProvenance } from '../vendor/devicebasedauth/issuer.js';
import { resetDbaAuth } from '../auth/dba.js';
import { MAX_STATEMENTS_PER_CID } from '../durable-objects/user-profile-provenance.js';
import { PRICE_MICRODOLLARS } from '../pricing/skus.js';

// DBA STATUS B17 VX12: devicebasedauth.org provenance statements attached to published content.

const CID = 'report-cid-0001';
const BYTES = new TextEncoder().encode('build report: all 212 tests passed\n');
let t; let sha256;

const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
let n = 0;
const jti = () => `prv_${String(++n).padStart(16, '0')}`;
const actions = { kind: 'github.actions', asserted_by: 'workload', repository: 'alice/site', repository_id: '123456', sha: 'a'.repeat(40), ref: 'refs/heads/main', workflow_ref: 'alice/site/.github/workflows/ci.yml@refs/heads/main', run_id: '42' };
const statement = (over = {}, signer = t.signer) => signProvenance({ iss: ISSUER, aud: 'hashbin.org', sub: DBA_ACCOUNT, jti: jti(), iat: now(), content: { sha256, size: BYTES.length, media_type: 'text/plain' }, source: actions, ...over }, signer);
const attach = (body, user = 'alice', cid = CID) => t.call(t.session(`/api/content/${cid}/provenance`, { method: 'POST', body: JSON.stringify(body) }, user));
const read = async (cid = CID) => (await t.call(new Request(`http://localhost:8787/api/content/${cid}/provenance`))).json();
// In µ$: prices (src/pricing/) are fractions of a cent.
const balance = async () => (await (await t.call(t.session('/api/balance'))).json()).balance_microdollars;

beforeEach(async () => {
  resetDbaAuth();
  t = await setupDba();
  sha256 = hex(await crypto.subtle.digest('SHA-256', BYTES));
  const items = { [CID]: { uploader_id: 'alice', content_type: 'text/plain', size_bytes: BYTES.length } };
  t.env.CONTENT_METADATA = { idFromName: x => x, get: cid => ({ fetch: async () => items[cid] ? Response.json({ hash_256t: cid, ...items[cid] }) : Response.json({ error: 'not found' }, { status: 404 }) }) };
  t.env.CONTENT_BUCKET = { get: async cid => items[cid] ? { arrayBuffer: async () => BYTES.slice().buffer } : null };
});
afterEach(() => vi.unstubAllGlobals());

describe('provenance statements (DBA B17 VX12)', () => {
  it('verifies a workload statement once, charges its price and shows it publicly', async () => {
    await t.link();
    const before = await balance();
    const jws = await statement();
    const response = await attach({ statement: jws });
    expect(response.status).toBe(201);
    expect(response.headers.get('X-Cost-Microdollars')).toBe(String(PRICE_MICRODOLLARS.provenance));
    const body = await response.json();
    expect(body).toMatchObject({ cid: CID, kind: 'github.actions', asserted_by: 'workload', source_verified: true, publisher: DBA_ACCOUNT, source: { repository: 'alice/site', run_id: '42' }, cost_cents: 1, cost_microdollars: PRICE_MICRODOLLARS.provenance, added: true });
    expect(await balance()).toBe(before - PRICE_MICRODOLLARS.provenance);

    // The same statement again is answered from what is kept, without reading the content.
    const bucket = t.env.CONTENT_BUCKET;
    t.env.CONTENT_BUCKET = { get: vi.fn(bucket.get) };
    const again = await attach({ statement: jws });
    expect(again.status).toBe(200);
    expect(t.env.CONTENT_BUCKET.get).not.toHaveBeenCalled();
    t.env.CONTENT_BUCKET = bucket;
    expect(await balance()).toBe(before - PRICE_MICRODOLLARS.provenance); // the same statement is not charged twice

    const shown = await read();
    expect(shown.issuer).toBe(ISSUER);
    expect(shown.statements).toHaveLength(1);
    expect(shown.statements[0]).toMatchObject({ kind: 'github.actions', statement: jws, made_with: null, content: { sha256 } });
  });

  it('marks publisher-asserted sources as claims and names what made them', async () => {
    await t.link();
    expect((await attach({ statement: await statement({ source: { kind: 'claude.artifact', asserted_by: 'publisher', url: 'https://claude.ai/public/artifacts/abc' } }) })).status).toBe(201);
    const [shown] = (await read()).statements;
    expect(shown).toMatchObject({ kind: 'claude.artifact', source_verified: false, made_with: 'Claude' });
  });

  it('refuses statements for other content, other sites, other accounts or other signers', async () => {
    await t.link();
    const cases = [
      [{ content: { sha256: '0'.repeat(64) } }, 409, 'provenance_wrong_content'],
      [{ aud: 'cronly.org' }, 400, 'provenance_wrong_audience'],
      [{ sub: 'mallory_dba' }, 403, 'wrong_publisher']
    ];
    for (const [over, status, code] of cases) {
      const response = await attach({ statement: await statement(over) });
      expect(response.status, code).toBe(status);
      expect((await response.json()).error).toBe(code);
    }
    const stranger = await issuerSigner({ ...(await newIssuerKey()), kid: 'other-1' });
    const forged = await attach({ statement: await statement({}, stranger) });
    expect((await forged.json()).error).toBe('provenance_unknown_kid');
    expect((await attach({ statement: 'not-a-jws' })).status).toBe(400);
    expect((await read()).statements).toHaveLength(0);
  });

  it('lets only the linked publisher attach and remove', async () => {
    const jws = await statement();
    expect((await (await attach({ statement: jws })).json()).error).toBe('dba_not_linked');
    expect((await (await attach({ statement: jws }, 'bob')).json()).error).toBe('not_publisher');
    expect((await attach({ statement: jws }, 'alice', 'missing-cid-01')).status).toBe(404);
    await t.link();
    const { jti: id } = await (await attach({ statement: jws })).json();
    expect((await t.call(t.session(`/api/content/${CID}/provenance/${id}`, { method: 'DELETE' }, 'bob'))).status).toBe(403);
    expect((await t.call(t.session(`/api/content/${CID}/provenance/${id}`, { method: 'DELETE' }))).status).toBe(200);
    expect((await read()).statements).toHaveLength(0);
    expect((await t.call(t.session(`/api/content/${CID}/provenance/${id}`, { method: 'DELETE' }))).status).toBe(404);
  });

  it(`keeps the newest ${MAX_STATEMENTS_PER_CID} statements per content`, async () => {
    await t.link();
    const ids = [];
    for (let i = 0; i < MAX_STATEMENTS_PER_CID + 2; i++) ids.push((await (await attach({ statement: await statement() })).json()).jti);
    expect((await read()).statements.map(s => s.jti)).toEqual(ids.slice(2));
  });
});
