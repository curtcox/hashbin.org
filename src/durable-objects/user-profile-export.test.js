import { describe, it, expect } from 'vitest';
import { exportProfile, redactSecrets, EXPORT_FORMAT, REDACTED } from './user-profile-export.js';
import { handleAccountExport } from '../api/account-export.js';

function storageOf(entries) {
  const map = new Map(Object.entries(entries));
  return {
    get: async (key) => map.get(key),
    list: async ({ prefix = '' } = {}) => new Map([...map].filter(([key]) => key.startsWith(prefix))),
  };
}

const PROFILE = {
  user_id: 'user_1', created_at: '2026-01-01T00:00:00.000Z',
  uploads: [{ content_hash: 'B0abc', size_bytes: 5 }],
  api_keys: [{ key_id: 'k1', key_hash: 'secret-hash', scopes: ['uploads:read'] }],
  oauth_refresh_tokens: [{ token_id: 't1', token_hash: 'secret-hash' }],
  oauth_used_codes: ['code1'],
};

describe('account export', () => {
  it('returns null without a profile', async () => {
    expect(await exportProfile(storageOf({}))).toBeNull();
  });

  it('exports every record, redacting credential material', async () => {
    const exported = await exportProfile(storageOf({
      profile: PROFILE,
      'provenance:B0abc': [{ statement: 'mine' }],
      'imports-config:github': { settings: { repo: 'a/b' }, sealed: 'ciphertext', poll_token: 'p' },
      'dba-oidc-state': { verifier: 'v' },
      'inline-upload-window': { hour: 1, count: 2 },
      __backup_registered: true,
    }));
    expect(exported.format).toBe(EXPORT_FORMAT);
    expect(exported.account).toEqual({ id: 'user_1', created_at: PROFILE.created_at, deleted_at: null });
    expect(exported.profile.uploads[0].content_hash).toBe('B0abc');
    expect(exported.profile.api_keys[0]).toEqual({ key_id: 'k1', key_hash: REDACTED, scopes: ['uploads:read'] });
    expect(exported.profile.oauth_refresh_tokens[0].token_hash).toBe(REDACTED);
    expect(exported.profile).not.toHaveProperty('oauth_used_codes');
    expect(exported.records['provenance:B0abc']).toEqual([{ statement: 'mine' }]);
    expect(exported.records['imports-config:github']).toEqual({ settings: { repo: 'a/b' }, sealed: REDACTED, poll_token: REDACTED });
    expect(Object.keys(exported.records)).not.toContain('dba-oidc-state');
    expect(Object.keys(exported.records)).not.toContain('inline-upload-window');
    expect(Object.keys(exported.records)).not.toContain('__backup_registered');
    expect(JSON.stringify(exported)).not.toContain('secret-hash');
    expect(exported.ledger.statement).toBe('tally');
  });

  it('leaves null secret fields and plain values alone', () => {
    expect(redactSecrets({ key_hash: null, n: 1, list: ['x'] })).toEqual({ key_hash: null, n: 1, list: ['x'] });
  });

  it('serves the export with apps and transactions from GET /api/account/export', async () => {
    const seen = [];
    const namespace = (respond) => ({ idFromName: (name) => name, get: () => ({ fetch: async (request) => { seen.push(request.url); return Response.json(respond(request.url)); } }) });
    const env = {
      USER_PROFILES: namespace(() => ({ format: EXPORT_FORMAT, account: { id: 'user_1' } })),
      APPLICATION_REGISTRY: namespace(() => ({ apps: [{ app_id: 'app_1' }] })),
      PAYMENT_RECORDS: namespace(() => ({ transactions: [{ id: 'tx1' }], total: 150 })),
    };
    const request = new Request('https://hashbin.org/api/account/export');
    request.user = { userId: 'user_1' };
    const response = await handleAccountExport(request, env);
    expect(response.headers.get('content-disposition')).toContain('hashbin-account-export.json');
    const body = await response.json();
    expect(body.apps).toEqual([{ app_id: 'app_1' }]);
    expect(body.transactions).toEqual({ items: [{ id: 'tx1' }], total: 150, more: '/api/balance/history?offset=100' });
    expect(seen).toContain('https://internal/apps?owner_user_id=user_1');
  });
});
