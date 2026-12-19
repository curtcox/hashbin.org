/**
 * The MCP tools for the account routes docs/mcp-coverage.md had marked as gaps (^mcp-gaps). Each
 * runs its ordinary API route through /mcp with a devicebasedauth.org connector token.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { namespace, setupDba, now } from '../../test-utils/dba-fixture.js';
import { signConnectorToken } from '../vendor/devicebasedauth/issuer.js';
import { ContentMetadata } from '../durable-objects/content-metadata.js';
import { ExpirationIndex } from '../durable-objects/expiration-index.js';
import { DeletionRecord } from '../durable-objects/deletion-record.js';
import { DisputeRecord } from '../durable-objects/dispute-record.js';
import { AliasRecord } from '../durable-objects/alias-record.js';
import { calculateRetentionMicrodollars } from '../utils/pricing.js';

let t;
const scopes = list => list.map(scope => `hashbin:${scope}`);

function connectorToken(actions) {
  const at = now();
  const payload = t.credentialPayload([{ actions }], {
    sub: 'dev_CONNECTOR01', cid: 'crd_CONNECT001', jti: `crd_CONNECT001.${at}`, iat: at, nbf: at, exp: at + 3600,
    svc: 'connector', client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', device: { name: 'Claude (connector)', kind: 'connector' }
  });
  delete payload.cnf;
  return signConnectorToken(payload, t.signer);
}

async function tool(token, name, args = {}, meta) {
  const response = await t.call(new Request('http://localhost:8787/mcp', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, ...(meta ? { _meta: meta } : {}) } })
  }));
  const body = await response.json();
  return { response, result: body.result, isError: body.result?.isError, value: body.result ? JSON.parse(body.result.content[0].text) : body };
}
const dryRun = (token, name, args) => tool(token, name, args, { 'org.devicebasedauth/dry_run': true });

beforeEach(async () => {
  t = await setupDba();
  for (const [binding, Class] of [['CONTENT_METADATA', ContentMetadata], ['EXPIRATION_INDEX', ExpirationIndex], ['DELETION_RECORD', DeletionRecord], ['DISPUTE_RECORD', DisputeRecord], ['ALIAS_RECORDS', AliasRecord]]) {
    t.env[binding] = namespace(Class, () => t.env);
  }
  const objects = new Map();
  t.env.CONTENT_BUCKET = {
    put: async (key, value) => { objects.set(key, value instanceof Uint8Array ? value : new Uint8Array(await new Response(value).arrayBuffer())); return { key }; },
    get: async key => objects.has(key) ? { arrayBuffer: async () => objects.get(key) } : null,
    head: async key => objects.has(key) ? { key } : null,
    delete: async key => { objects.delete(key); }
  };
  expect((await t.link('alice')).status).toBe(200);
});
afterEach(() => vi.unstubAllGlobals());

/** Publish `bytes` of text through the publish tool; answers its cid. */
async function published(size = 4096) {
  const answer = await tool(await connectorToken(scopes(['content:write'])), 'publish', { content: 'z'.repeat(size), retention_months: 1 });
  expect(answer.isError).toBe(false);
  return answer.value.cid;
}

describe('extend_content', () => {
  it('quotes the route\'s price without spending, then extends', async () => {
    const cid = await published(200 * 1024);
    const token = await connectorToken(scopes(['content:extend', 'balance:read', 'transactions:read']));
    const before = await t.balanceMicrodollars();
    const quote = await dryRun(token, 'extend_content', { cid, months: 12 });
    expect(quote.result.structuredContent).toMatchObject({ dry_run: true, operation: 'extend_content', price_microdollars: calculateRetentionMicrodollars(200 * 1024, 12) });
    expect(await t.balanceMicrodollars()).toBe(before);
    const refused = await tool(token, 'extend_content', { cid, months: 12, max_cost_cents: 0 });
    expect(refused).toMatchObject({ isError: true, value: { error: 'max_cost_exceeded' } });
    const extended = await tool(token, 'extend_content', { cid, months: 12 });
    expect(extended.isError).toBe(false);
    expect(extended.response.headers.get('X-Cost-Microdollars')).toBe(String(quote.result.structuredContent.price_microdollars));
    const history = await tool(token, 'balance_history', { limit: 5 });
    expect(history.isError).toBe(false);
    expect(history.value.transactions.length).toBeGreaterThan(0);
  });

  it('quotes an unknown cid as an error', async () => {
    const token = await connectorToken(scopes(['content:extend']));
    expect((await dryRun(token, 'extend_content', { cid: 'AAAAAAAAunknown', months: 1 })).isError).toBe(true);
  });
});

describe('buy_download_allowance', () => {
  it('quotes the price from the requests it buys, then buys', async () => {
    const cid = await published(200 * 1024);
    const token = await connectorToken(scopes(['ratelimit:purchase']));
    const args = { cid, min_time_between_requests_ms: 60000, duration_seconds: 3600 };
    const quote = await dryRun(token, 'buy_download_allowance', args);
    expect(quote.result.structuredContent).toMatchObject({ operation: 'buy_download_allowance', max_requests: 60, price_microdollars: expect.any(Number) });
    const bought = await tool(token, 'buy_download_allowance', args);
    expect(bought.isError).toBe(false);
    expect(Number(bought.response.headers.get('X-Cost-Microdollars'))).toBe(quote.result.structuredContent.price_microdollars);
    expect((await dryRun(token, 'buy_download_allowance', { ...args, min_time_between_requests_ms: 7200000 })).value.error).toBe('invalid_arguments');
    expect((await tool(token, 'buy_download_allowance', { ...args, min_time_between_requests_ms: 50 })).value.error).toBe('invalid_arguments');
  });

  it('refuses inline content in a quote', async () => {
    const cid = await published(10);
    const quote = await dryRun(await connectorToken(scopes(['ratelimit:purchase'])), 'buy_download_allowance', { cid, min_time_between_requests_ms: 1000, duration_seconds: 60 });
    expect(quote.value.error).toBe('inline_content');
  });
});

describe('aliases', () => {
  it('reads one personal alias and points a global one', async () => {
    const first = await published();
    const second = await published(5000);
    expect((await t.call(t.session('/api/user/aliases/personal', { method: 'POST', body: JSON.stringify({ name: 'notes', cid: first, months: 1 }) }))).status).toBe(201);
    expect((await t.call(t.session('/api/aliases/mysite/claim', { method: 'POST', body: JSON.stringify({ cid: first }) }))).status).toBe(201);
    const token = await connectorToken(scopes(['aliases:read', 'aliases:write']));
    const got = await tool(token, 'get_alias', { name: 'notes' });
    expect(got).toMatchObject({ isError: false, value: { alias: { cid: first } } });
    const pointed = await tool(token, 'set_global_alias', { name: 'mysite', cid: second });
    expect(pointed.isError).toBe(false);
    expect((await t.env.ALIAS_RECORDS.get('alias:mysite').state.storage.get('alias')).cid).toBe(second);
    expect((await tool(token, 'get_alias', { name: 'missing' })).isError).toBe(true);
  });
});

describe('reads', () => {
  it('list availability and suppliers, and check arguments', async () => {
    await published(200 * 1024);
    const token = await connectorToken(scopes(['availability:read', 'suppliers:read']));
    const availability = await tool(token, 'list_availability', { limited_only: false, limit: 10 });
    expect(availability.isError).toBe(false);
    expect(availability.value).toMatchObject({ items: expect.any(Array), lower_bound: true });
    expect((await tool(token, 'list_availability', { limited_only: 'yes' })).value.error).toBe('invalid_arguments');
    expect((await tool(token, 'list_availability', { sort: 'size' })).value.error).toBe('invalid_arguments');
    const suppliers = await tool(token, 'list_suppliers');
    expect(suppliers.isError).toBe(false);
  });

  it('need each route\'s own scope', async () => {
    const token = await connectorToken(scopes(['uploads:read']));
    for (const [name, args] of [['balance_history'], ['list_availability'], ['list_suppliers'], ['get_alias', { name: 'notes' }], ['set_global_alias', { name: 'x', cid: 'abc' }], ['extend_content', { cid: 'abc', months: 1 }], ['buy_download_allowance', { cid: 'abc', min_time_between_requests_ms: 1000, duration_seconds: 60 }]]) {
      expect((await tool(token, name, args)).value.error, name).toBe('insufficient_scope');
    }
    expect((await dryRun(token, 'extend_content', { cid: 'abc', months: 1 })).value.error).toBe('insufficient_scope');
  });
});
