// Cross-site conventions (devicebasedauth.org spec/conventions.md, B11 J8): account:read and cursors.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupDba } from '../../test-utils/dba-fixture.js';

let t;
beforeEach(async () => {
  t = await setupDba();
  expect((await t.link('alice')).status).toBe(200);
  for (let i = 0; i < 3; i++) expect((await t.call(t.session('/api/balance/dev-deposit', { method: 'POST', body: JSON.stringify({ amount_cents: 100 + i }) }))).status).toBeLessThan(300);
});
afterEach(() => vi.unstubAllGlobals());

describe('J8 conventions', () => {
  it('accepts hashbin:account:read for balances and summaries, never history', async () => {
    const credential = await t.issue([{ actions: ['hashbin:account:read'] }]);
    expect((await t.call(await t.dbaRequest(credential))).status).toBe(200);
    expect((await t.call(await t.dbaRequest(credential, { path: '/api/balance/history' }))).status).toBe(403);
  });

  it('pages balance history with cursor and next_cursor, keeping offset as an alias', async () => {
    const page = async q => (await t.call(t.session(`/api/balance/history?${q}`))).json();
    const first = await page('limit=1');
    expect(first.transactions).toHaveLength(1);
    expect(first.next_cursor).toBe('1');
    const second = await page(`limit=1&cursor=${first.next_cursor}`);
    expect(second.transactions[0]).not.toEqual(first.transactions[0]);
    expect((await page('limit=1&offset=1')).transactions).toEqual(second.transactions);
    expect((await page('limit=100')).next_cursor).toBeNull();
  });
});
