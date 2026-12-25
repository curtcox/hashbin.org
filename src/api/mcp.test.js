import { it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { handleMcp, toolCatalog } from './mcp.js';
import { resetDocsCache } from '../services/docs-mcp.js';

// devicebasedauth.org STATUS B17 VX8: titles, explicit annotation hints and the tool catalog.
it('lists tools with all four hints and matches frontend/mcp/tools.json (npm run docs:generate)', async () => {
  const response = await handleMcp(new Request('https://hashbin.org/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }), {});
  const { tools } = (await response.json()).result;
  expect(tools[0].annotations).toEqual({ title: 'Balance', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  const catalog = toolCatalog();
  expect(JSON.parse(await readFile(new URL('../../frontend/mcp/tools.json', import.meta.url), 'utf8'))).toEqual(catalog);
  expect(catalog.tools.map(t => t.name)).toEqual(tools.map(t => t.name));
});

it('marks only reads as read-only and the replacing or deleting tools as destructive', () => {
  const hints = Object.fromEntries(toolCatalog().tools.map(t => [t.name, t.annotations]));
  expect(Object.keys(hints)).toEqual(['balance', 'publish', 'list_uploads', 'get_content', 'list_aliases', 'set_alias', 'delete_content', 'list_apps', 'register_app',
    'balance_history', 'list_availability', 'extend_content', 'buy_download_allowance', 'get_alias', 'set_global_alias', 'list_suppliers', 'docs_search']);
  for (const name of ['balance', 'list_uploads', 'get_content', 'list_aliases', 'list_apps', 'balance_history', 'list_availability', 'get_alias', 'list_suppliers', 'docs_search']) expect(hints[name]).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  expect(hints.publish).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
  for (const name of ['extend_content', 'buy_download_allowance']) expect(hints[name]).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
  for (const name of ['set_alias', 'delete_content', 'set_global_alias']) expect(hints[name]).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  expect(hints.register_app).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
});

// devicebasedauth.org's J8 dry run over MCP, for its gateway's quote_plan.
const dryCall = (name, args) => new Request('https://hashbin.org/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: { 'org.devicebasedauth/dry_run': true } } }) });

it('quotes publish without running anything, with the balance when the caller may read it', async () => {
  const routes = [];
  const invoke = async (method, path) => { routes.push(`${method} ${path}`); return Response.json({ balance_cents: 3 }); };
  const content = 'x'.repeat(200 * 1024);
  const all = await (await handleMcp(dryCall('publish', { content, retention_months: 12 }), {}, invoke, () => true)).json();
  expect(routes).toEqual(['GET /api/balance']);
  const quote = all.result.structuredContent;
  expect(quote).toMatchObject({ dry_run: true, operation: 'publish' });
  expect(quote.price_microdollars).toBeGreaterThan(0);
  expect(quote.price_microdollars).toBeGreaterThanOrEqual(465);
  expect(quote).toMatchObject({ balance_microdollars: 30000, sufficient: quote.price_microdollars <= 30000 });
  const tiny = await (await handleMcp(dryCall('publish', { content: 'hi' }), {}, invoke, scope => scope === 'content:write')).json();
  expect(tiny.result.structuredContent).toEqual({ dry_run: true, operation: 'publish', price_microdollars: 0 });
  expect(routes).toHaveLength(1);
});

it('refuses a dry run of a tool that cannot be quoted, or without the tool\'s scope', async () => {
  const invoke = async () => { throw new Error('nothing may run'); };
  const del = await (await handleMcp(dryCall('delete_content', { cid: 'abc' }), {}, invoke, () => true)).json();
  expect(del.result.isError).toBe(true);
  expect(JSON.parse(del.result.content[0].text).error).toBe('dry_run_unsupported');
  const noScope = await (await handleMcp(dryCall('publish', { content: 'hi' }), {}, invoke, () => false)).json();
  expect(JSON.parse(noScope.result.content[0].text).error).toBe('insufficient_scope');
  expect(toolCatalog().tools.filter(t => t.dry_run).map(t => t.name)).toEqual(['publish', 'extend_content', 'buy_download_allowance']);
});

// devicebasedauth.org DX10 (^docs-second): docs_search answers from the published search index.
const call = (name, args) => new Request('https://hashbin.org/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
/** An assets binding serving the committed frontend/ files, as the Worker's ASSETS does. */
const ASSETS = {
  fetch: async request => {
    try { return new Response(await readFile(new URL(`../../frontend${new URL(request.url).pathname}`, import.meta.url))); } catch { return new Response('Not found', { status: 404 }); }
  }
};

it('searches the published docs with docs_search, free and without running a route', async () => {
  resetDocsCache();
  const invoke = async () => { throw new Error('docs_search runs no route'); };
  const body = await (await handleMcp(call('docs_search', { query: 'GET /api/dba/summary' }), { ASSETS }, invoke)).json();
  expect(body.result.isError).toBe(false);
  const { results } = JSON.parse(body.result.content[0].text);
  expect(results[0]).toMatchObject({ id: 'hashbin:op/get_api_dba_summary', kind: 'operation', url: expect.stringMatching(/^https:\/\/hashbin\.org\/docs\/api\/operations/) });
  const concepts = JSON.parse((await (await handleMcp(call('docs_search', { query: 'retention', kind: 'concept', limit: 3 }), { ASSETS }, invoke)).json()).result.content[0].text);
  expect(concepts.results.length).toBeGreaterThan(0);
  expect(concepts.results.length).toBeLessThanOrEqual(3);
  expect(concepts.results.every(result => result.kind === 'concept')).toBe(true);
});

it('refuses bad docs_search arguments and says when the docs files are missing', async () => {
  resetDocsCache();
  const blank = await (await handleMcp(call('docs_search', { query: '   ' }), { ASSETS }, async () => {})).json();
  expect(blank.result.isError).toBe(true);
  expect(JSON.parse(blank.result.content[0].text).error).toBe('invalid_arguments');
  const unknown = await (await handleMcp(call('docs_search', { query: 'x', page: 2 }), { ASSETS }, async () => {})).json();
  expect(JSON.parse(unknown.result.content[0].text).error).toBe('invalid_arguments');
  resetDocsCache();
  const missing = await (await handleMcp(call('docs_search', { query: 'alias' }), {}, async () => {})).json();
  expect(missing.result.isError).toBe(true);
  expect(JSON.parse(missing.result.content[0].text).error).toBe('docs_unavailable');
});
