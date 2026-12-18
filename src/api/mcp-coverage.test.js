import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { apiRoutes } from '../api-routes.js';
import { ADMIN_SESSION, PUBLIC } from '../auth/scopes.js';
import { MCP_TOOLS } from './mcp.js';

// B25 Phase 4: every route an account holder can use has an MCP tool or a written reason not to.

const REASONS = ['credential', 'browser', 'account', 'rest', 'market', 'dispute', 'gap'];
const DOC_URL = new URL('../../docs/mcp-coverage.md', import.meta.url);
// eslint-disable-next-line security/detect-non-literal-fs-filename -- a fixed file in this repository
const doc = readFileSync(DOC_URL, 'utf8');
const samplePath = route => typeof route.path === 'string' ? route.path : route.path.source.replace(/\\\//g, '/').replace(/^\^|\$$/g, '');
const keyOf = route => `${[route.method].flat().join(',')} ${samplePath(route)}`;

/** The table rows: "METHOD path" → what covers it. Pipes inside a pattern are written \|. */
function coverage() {
  const rows = new Map();
  for (const line of doc.split('\n')) {
    const cells = line.split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|', '|'));
    if (cells.length !== 5 || !/^[A-Z,]+$/.test(cells[1])) continue;
    rows.set(`${cells[1]} ${cells[2]}`, cells[3]);
  }
  return rows;
}

const accountRoutes = apiRoutes().filter(route => route.access !== PUBLIC && route.access !== ADMIN_SESSION &&
  !samplePath(route).startsWith('/api/admin/') && samplePath(route) !== '/mcp');

describe('docs/mcp-coverage.md', () => {
  const rows = coverage();

  it('lists every route an account holder can use, and no others', () => {
    const expected = accountRoutes.map(keyOf);
    expect(expected.filter(key => !rows.has(key)), 'routes missing from docs/mcp-coverage.md').toEqual([]);
    expect([...rows.keys()].filter(key => !expected.includes(key)), 'rows for routes that are gone').toEqual([]);
  });

  it('names a real tool or a known reason for each', () => {
    const tools = new Set(MCP_TOOLS.map(tool => tool.name));
    for (const [key, covered] of rows) {
      const tool = /^tool: (\S+)$/.exec(covered)?.[1];
      expect(tool ? tools.has(tool) : REASONS.includes(covered), `${key}: ${covered}`).toBe(true);
    }
  });

  it('covers every tool that runs an account route', () => {
    const named = new Set([...rows.values()].map(covered => /^tool: (\S+)$/.exec(covered)?.[1]).filter(Boolean));
    for (const tool of MCP_TOOLS.filter(t => t.scope)) expect(named.has(tool.name), tool.name).toBe(true);
  });
});
