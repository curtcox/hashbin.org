import { it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { handleMcp, toolCatalog } from './mcp.js';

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
  expect(Object.keys(hints)).toEqual(['balance', 'publish', 'list_uploads', 'get_content', 'list_aliases', 'set_alias', 'delete_content']);
  for (const name of ['balance', 'list_uploads', 'get_content', 'list_aliases']) expect(hints[name]).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  expect(hints.publish).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
  for (const name of ['set_alias', 'delete_content']) expect(hints[name]).toMatchObject({ readOnlyHint: false, destructiveHint: true });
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
  expect(quote.price_microdollars % 10000).toBe(0);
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
  expect(toolCatalog().tools.filter(t => t.dry_run).map(t => t.name)).toEqual(['publish']);
});
