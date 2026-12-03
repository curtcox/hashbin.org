/**
 * The MCP tools beyond balance (STATUS B23; devicebasedauth.org B17 VX8): publish, list, get,
 * alias and delete, called by an AI client with a devicebasedauth.org connector token. Each runs
 * the ordinary API route in-process, so it needs that route's scope and keeps its price and caveats.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { namespace, setupDba, now } from '../../test-utils/dba-fixture.js';
import { signConnectorToken } from '../vendor/devicebasedauth/issuer.js';
import { ContentMetadata } from '../durable-objects/content-metadata.js';
import { ExpirationIndex } from '../durable-objects/expiration-index.js';
import { DeletionRecord } from '../durable-objects/deletion-record.js';
import { DisputeRecord } from '../durable-objects/dispute-record.js';
import { MCP_PUBLISH_MAX_BYTES } from './mcp.js';

let t;
const ALL = ['content:write', 'uploads:read', 'aliases:read', 'aliases:write', 'content:delete'].map(s => `hashbin:${s}`);

/** A connector token as DBA signs it (DBA src/services/connectors.js). */
function connectorToken(actions = ALL, limits) {
  const at = now();
  const payload = t.credentialPayload([{ actions, ...(limits ? { limits } : {}) }], {
    sub: 'dev_CONNECTOR01', cid: 'crd_CONNECT001', jti: `crd_CONNECT001.${at}`, iat: at, nbf: at, exp: at + 3600,
    svc: 'connector', client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', device: { name: 'Claude (connector)', kind: 'connector' }
  });
  delete payload.cnf;
  return signConnectorToken(payload, t.signer);
}

/** Call one tool; answers the HTTP response, the parsed tool result and whether it is an error. */
async function tool(token, name, args) {
  const response = await t.call(new Request('http://localhost:8787/mcp', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, ...(args ? { arguments: args } : {}) } })
  }));
  const body = await response.json();
  return { response, isError: body.result?.isError, value: body.result ? JSON.parse(body.result.content[0].text) : body };
}

beforeEach(async () => {
  t = await setupDba();
  t.env.CONTENT_METADATA = namespace(ContentMetadata, () => t.env);
  t.env.EXPIRATION_INDEX = namespace(ExpirationIndex, () => t.env);
  t.env.DELETION_RECORD = namespace(DeletionRecord, () => t.env);
  t.env.DISPUTE_RECORD = namespace(DisputeRecord, () => t.env);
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

describe('MCP tools', () => {
  it('publishes, lists, reads, points an alias and deletes as the linked user', async () => {
    const token = await connectorToken();
    const first = await tool(token, 'publish', { content: '# Notes\n\nfirst', content_type: 'text/markdown' });
    expect(first.isError).toBe(false);
    expect(first.value).toMatchObject({ cid: expect.any(String) });
    const second = await tool(token, 'publish', { content: 'second version' });
    expect(second.isError).toBe(false);

    const listed = await tool(token, 'list_uploads', { limit: 10 });
    expect(listed.isError).toBe(false);
    expect(JSON.stringify(listed.value)).toContain(first.value.cid);

    const details = await tool(token, 'get_content', { cid: first.value.cid });
    expect(details.isError).toBe(false);
    expect(details.value).toMatchObject({ url: expect.any(String) });

    // Buying an alias stays with the person (aliases:purchase); the tool only repoints it.
    const bought = await t.call(t.session('/api/user/aliases/personal', { method: 'POST', body: JSON.stringify({ name: 'notes', cid: first.value.cid, months: 1 }) }));
    expect(bought.status).toBe(201);
    const pointed = await tool(token, 'set_alias', { name: 'notes', cid: second.value.cid });
    expect(pointed.isError).toBe(false);
    const aliases = await tool(token, 'list_aliases');
    expect(aliases.value.personal.find(a => a.name === 'notes').cid).toBe(second.value.cid);

    const deleted = await tool(token, 'delete_content', { cid: first.value.cid });
    expect(deleted.isError).toBe(false);
    expect((await tool(token, 'get_content', { cid: first.value.cid })).value).toMatchObject({ deleted_by: 'uploader', deleted_at: expect.any(String) });
  });

  it('a dry run of publish quotes it through /mcp and publishes nothing', async () => {
    const token = await connectorToken(['hashbin:content:write', 'hashbin:uploads:read', 'hashbin:balance:read']);
    const response = await t.call(new Request('http://localhost:8787/mcp', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'publish', arguments: { content: 'y'.repeat(4096) }, _meta: { 'org.devicebasedauth/dry_run': true } } })
    }));
    const { result } = await response.json();
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toMatchObject({ dry_run: true, operation: 'publish', price_microdollars: expect.any(Number), balance_microdollars: expect.any(Number) });
    expect((await tool(token, 'list_uploads', { limit: 10 })).value.total_count).toBe(0);
    const noBalance = await connectorToken(['hashbin:content:write']);
    const quoted = await t.call(new Request('http://localhost:8787/mcp', {
      method: 'POST', headers: { Authorization: `Bearer ${noBalance}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'publish', arguments: { content: 'y'.repeat(4096) }, _meta: { 'org.devicebasedauth/dry_run': true } } })
    }));
    expect((await quoted.json()).result.structuredContent.balance_microdollars).toBeUndefined();
  });

  it('needs each route\'s own scope, and /mcp needs at least one tool scope', async () => {
    const writer = await connectorToken(['hashbin:content:write']);
    for (const [name, args] of [['balance'], ['list_uploads'], ['list_aliases'], ['delete_content', { cid: 'abc' }], ['set_alias', { name: 'notes', cid: 'abc' }]]) {
      const called = await tool(writer, name, args);
      expect(called.isError).toBe(true);
      expect(called.value.error).toBe('insufficient_scope');
    }
    const other = await tool(await connectorToken(['hashbin:suppliers:read']), 'get_content', { cid: 'abc' });
    expect(other.response.status).toBe(403);
  });

  it('checks arguments against the input schema before calling anything', async () => {
    const token = await connectorToken();
    for (const args of [{}, { content: 1 }, { content: 'x', content_type: 'image/png' }, { content: 'x', retention_months: 0 }, { content: 'x', extra: true }]) {
      const called = await tool(token, 'publish', args);
      expect(called.isError).toBe(true);
      expect(called.value.error).toBe('invalid_arguments');
    }
    expect((await tool(token, 'get_content', { cid: '../api/balance' })).value.error).toBe('invalid_arguments');
    expect((await tool(token, 'set_alias', { name: 'a/b', cid: 'abc' })).value.error).toBe('invalid_arguments');
    const big = await tool(token, 'publish', { content: 'x'.repeat(MCP_PUBLISH_MAX_BYTES + 1) });
    expect(big.value.error).toBe('content_too_large');
  });

  it('charges like an upload, passes the money headers on and keeps the grant\'s spend cap', async () => {
    const paid = await tool(await connectorToken(), 'publish', { content: 'x'.repeat(200 * 1024), retention_months: 120 });
    expect(paid.isError).toBe(false);
    expect(paid.value.cost_cents).toBeGreaterThan(0);
    expect(paid.response.headers.get('X-Cost-Microdollars')).toBe(String(paid.value.cost_cents * 10000));
    expect(paid.response.headers.get('X-Balance-Microdollars')).toBe(String(paid.value.new_balance_cents * 10000));
    const capped = await connectorToken(ALL, { spend_usd_per_month: 0 });
    const called = await tool(capped, 'publish', { content: 'y'.repeat(200 * 1024), retention_months: 120 });
    expect(called).toMatchObject({ isError: true, value: { error: 'spending_limit_exceeded' } });
  });
});
