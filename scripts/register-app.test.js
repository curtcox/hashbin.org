import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupDba } from '../test-utils/dba-fixture.js';
import { parseArgs, registerApp } from './register-app.mjs';

// B25 Phase 3: register an app from the command line with an apps:register key.

describe('register-app arguments', () => {
  it('builds the registration body', () => {
    expect(parseArgs(['--name', 'Todo', '--redirect', 'https://you.github.io/todo/', '--redirect', 'https://you.github.io/todo/cb', '--website', 'https://you.github.io/todo/']).body)
      .toEqual({ app_name: 'Todo', redirect_uris: ['https://you.github.io/todo/', 'https://you.github.io/todo/cb'], website_url: 'https://you.github.io/todo/' });
  });

  it.each([[[]], [['--name', 'Todo']], [['--redirect', 'https://x.example/']], [['--name']], [['--name', 'Todo', '--bogus', 'x']]])('refuses %j', argv => {
    expect(parseArgs(argv).error).toMatch(/Usage/);
  });
});

describe('registerApp against the API', () => {
  let t;
  beforeEach(async () => { t = await setupDba({ env: { DOWNLOAD_TOKEN_SECRET: 'test-download-token-secret-0123456789' } }); });
  afterEach(() => vi.unstubAllGlobals());

  it('prints the same client ID twice and explains a refused origin', async () => {
    const key = await (await t.call(t.session('/api/auth/apikeys', { method: 'POST', body: JSON.stringify({ scopes: ['apps:register'], caveats: { app_origins: ['https://todo.example'] } }) }))).json();
    const fetchImpl = (url, init) => t.call(new Request(url, init));
    const options = { apiKey: key.api_key, baseUrl: 'http://localhost:8787', fetchImpl };
    const first = await registerApp({ ...options, body: { app_name: 'Todo', redirect_uris: ['https://todo.example/'] } });
    expect(first.clientId).toMatch(/^app_/);
    expect(await registerApp({ ...options, body: { app_name: 'Todo', redirect_uris: ['https://todo.example/'] } })).toEqual({ clientId: first.clientId, existing: true });
    const refused = await registerApp({ ...options, body: { app_name: 'Evil', redirect_uris: ['https://evil.example/'] } });
    expect(refused.error).toMatch(/403 app_origin_not_allowed.*allowed origins: https:\/\/todo\.example/);
  });
});
