import { describe, expect, it } from 'vitest';
import { ALIAS_SCOPES, aliasRequest, runAlias } from './publish-aliases.mjs';
import { buildAuthorizeUrl } from './publish.mjs';

describe('publish script alias commands', () => {
  it('asks for alias scopes only when told to', () => {
    const scope = aliases => new URL(buildAuthorizeUrl({ baseUrl: 'https://hashbin.org', clientId: 'a', challenge: 'c', state: 's', spendingLimit: 5, aliases })).searchParams.get('scope');
    expect(scope(false)).toBe('content:write balance:read');
    expect(scope(true)).toBe(`content:write balance:read ${ALIAS_SCOPES}`);
  });

  it('gives a repeated claim the same request ID, and a different claim another', () => {
    const id = (cid, years) => aliasRequest({ action: 'claim', name: 'my-name', cid, options: { years } }).body.request_id;
    expect(id('AAAAAAABAQ', '1')).toBe(id('AAAAAAABAQ', '1'));
    expect(id('AAAAAAABAQ', '1')).not.toBe(id('AAAAAAABAQ', '2'));
    expect(id('AAAAAAABAQ', '1')).toMatch(/^[A-Za-z0-9_-]{1,100}$/);
  });

  it('refuses incomplete commands before anything is sent', () => {
    for (const command of [{ action: 'claim', name: 'x' }, { action: 'point', name: 'x' }, { action: 'sell', name: 'x' }, { action: 'claim' }, { action: 'other', name: 'x', cid: 'y' }]) {
      expect(() => aliasRequest(command)).toThrow();
    }
  });

  it('sends the command with the grant and reports a refusal', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push({ url, init }); return Response.json({ error: 'not_owner' }, { status: 403 }); };
    await expect(runAlias({ action: 'sell', name: 'x', options: { price: '1000' }, baseUrl: 'https://hashbin.org', getToken: async () => 'at', fetchImpl }))
      .rejects.toThrow('alias sell x failed (403): not_owner');
    expect(calls[0].url).toBe('https://hashbin.org/api/aliases/x/listing');
    expect(calls[0].init.headers.authorization).toBe('Bearer at');
    expect(JSON.parse(calls[0].init.body)).toEqual({ price_cents: 100000 });
  });
});
