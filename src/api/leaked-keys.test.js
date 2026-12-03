import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { namespace, setupDba, ISSUER, now } from '../../test-utils/dba-fixture.js';
import { signLeakedKeys } from '../vendor/devicebasedauth/leaked-keys.js';
import { AlertStore } from '../durable-objects/alert-store.js';
import { generateApiKey } from '../auth/download-tokens.js';

// DBA STATUS B12 GH8: leaked HashBin keys forwarded by devicebasedauth.org (DBA spec/leaked-keys.md).

let t; let n = 0;
const SECRET = 'test-download-token-secret-0123456789';

beforeEach(async () => {
  t = await setupDba({ env: { DOWNLOAD_TOKEN_SECRET: SECRET } });
  t.env.ALERT_STORE = namespace(AlertStore, () => t.env);
});
afterEach(() => vi.unstubAllGlobals());

const notice = (keys, overrides = {}) => signLeakedKeys({ iss: ISSUER, aud: 'hashbin.org', jti: `leak_${++n}`, iat: now(), keys: keys.map(token => ({ token, type: 'hashbin_api_key', url: 'https://github.com/o/r/blob/main/.env', source: 'content' })), ...overrides }, t.signer);
const deliver = async jws => t.call(new Request('http://localhost:8787/api/dba/leaked-keys', { method: 'POST', headers: { 'content-type': 'application/jwt' }, body: jws }));
const storedKeys = async () => (await t.env.USER_PROFILES.get('alice').state.storage.get('profile')).api_keys;
const createKey = async () => (await (await t.call(t.session('/api/auth/apikeys', { method: 'POST', body: JSON.stringify({ name: 'deploy', scopes: ['content:write'] }) }))).json());

describe('leaked keys from devicebasedauth.org (GH8)', () => {
  it('revokes a live key whose digest matches and labels look-alikes', async () => {
    const created = await createKey();
    expect(created.api_key).toMatch(/^hbk_/);
    const stranger = await generateApiKey('alice', 'key_unknown', SECRET);
    const answer = await deliver(await notice([created.api_key, stranger, 'hbk_forged.x.y', 'crk_not_ours']));
    expect(answer.status).toBe(200);
    expect((await answer.json()).results.map(r => r.label)).toEqual(['true_positive', 'false_positive', 'false_positive', 'false_positive']);
    const key = (await storedKeys()).find(k => k.key_id === created.key_id);
    expect(key).toMatchObject({ revoked_reason: 'leaked', leaked_url: 'https://github.com/o/r/blob/main/.env' });
    expect(key.revoked_at).toBeTruthy();
    // The revoked key no longer authenticates; a second notice still calls it real.
    expect((await t.call(new Request('http://localhost:8787/api/balance', { headers: { Authorization: `Bearer ${created.api_key}` } }))).status).toBe(401);
    expect((await (await deliver(await notice([created.api_key]))).json()).results).toEqual([{ label: 'true_positive' }]);
  });

  it('raises a critical alert for a leaked admin key', async () => {
    const profile = t.env.USER_PROFILES.get('alice');
    const admin = await generateApiKey('alice', 'adm_1', SECRET, 'hba');
    const { hashApiKey } = await import('../auth/utils.js');
    await profile.state.storage.put('profile', { user_id: 'alice', api_keys: [], admin_keys: [{ key_id: 'adm_1', key_hash: await hashApiKey(admin), scopes: ['admin:read'], expires_at: new Date(Date.now() + 86400000).toISOString() }] });
    expect((await (await deliver(await notice([admin]))).json()).results).toEqual([{ label: 'true_positive' }]);
    expect((await profile.state.storage.get('profile')).admin_keys[0]).toMatchObject({ revoked_reason: 'leaked', leaked_url: 'https://github.com/o/r/blob/main/.env' });
    expect((await t.env.ALERT_STORE.get('global').state.storage.list({ prefix: 'alert_' })).size).toBe(1);
  });

  it('refuses notices for another site, stale ones and unsigned bodies', async () => {
    const created = await createKey();
    expect((await deliver(await notice([created.api_key], { aud: 'cronly.org' }))).status).toBe(401);
    expect((await deliver(await notice([created.api_key], { iat: now() - 3600 }))).status).toBe(401);
    expect((await deliver('not a jws')).status).toBe(401);
    expect((await storedKeys()).find(k => k.key_id === created.key_id).revoked_at).toBeFalsy();
  });
});
