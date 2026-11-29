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
