import { expect, it } from 'vitest';
import worker from '../index.js';
import { DBA_CATALOG } from './audience-setup.js';
import { USER_SCOPES } from '../auth/scopes.js';

const PATH = '/.well-known/dba-audience.json';
const env = { ENVIRONMENT: 'production', DBA_DOMAIN_PROOF_ORIGIN: 'https://hashbin.org', DBA_AUDIENCE_ACCOUNTS: 'acct_a, acct_b' };
const read = (origin, vars = {}) => worker.fetch(new Request(origin + PATH), { ...env, ...vars }, { waitUntil() {} });

it('publishes the audience devicebasedauth.org registers hashbin.org from', async () => {
  const response = await read('https://hashbin.org');
  expect(response.status).toBe(200);
  const file = await response.json();
  expect(file).toMatchObject({ format: 'dba-audience/1', hostname: 'hashbin.org', accounts: ['acct_a', 'acct_b'], audience: { namespace: 'hashbin', revocation_webhook: 'https://hashbin.org/api/dba/events' } });
  expect(file.audience.redirect_uris).toContain('https://hashbin.org/auth/dba/callback');
  expect(file.audience.catalog).toContainEqual({ action: 'hashbin:session', description: 'Sign in to hashbin.org.' });
  expect((await (await read('https://hashbin.org', { DBA_AUDIENCE_ACCOUNTS: undefined })).json()).accounts).toEqual([]);
});

it('offers only the host whose credentials it accepts', async () => {
  expect((await read('https://staging.hashbin.org')).status).toBe(404);
  expect((await read('https://staging.hashbin.org', { DBA_DOMAIN_PROOF_ORIGIN: 'https://staging.hashbin.org' })).status).toBe(404);
  expect((await (await read('http://localhost:8787', { ENVIRONMENT: 'local', DBA_DOMAIN_PROOF_ORIGIN: 'http://localhost:8787' })).json()).hostname).toBe('localhost:8787');
});

it('names only actions this site knows', () => {
  const known = Object.keys(USER_SCOPES);
  expect(Object.keys(DBA_CATALOG).filter(action => action !== 'session' && !known.includes(action))).toEqual([]);
});
