import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildDocs, driftProblems, ROOT } from './build-docs.mjs';
import { collectErrorCodes } from './docs-site.mjs';
import { operationId } from './route-templates.mjs';
import { manifestProblems } from '../../frontend/docs-kit/manifest.js';

describe('docs manifest and search index (DBA B18 DX6)', () => {
  it('builds without problems and matches the committed files (node scripts/docs/build-docs.mjs)', async () => {
    const { files, problems } = await buildDocs();
    expect(problems).toEqual([]);
    expect(driftProblems(files)).toEqual([]);
  });
  it('publishes a valid dba-docs/1 manifest covering every route, price and tool', async () => {
    const { files } = await buildDocs();
    const head = JSON.parse(files.get('frontend/docs/manifest.json'));
    const parts = head.shards ? head.shards.map(path => JSON.parse(files.get(`frontend${path}`))) : [head];
    const entries = parts.flatMap(part => { expect(manifestProblems(part)).toEqual([]); return part.entries; });
    const ids = new Set(entries.map(entry => entry.id));
    const spec = JSON.parse(readFileSync(join(ROOT, 'frontend/openapi.json'), 'utf8'));
    for (const methods of Object.values(spec.paths)) for (const op of Object.values(methods)) expect(ids.has(`hashbin:op/${op.operationId}`), op.operationId).toBe(true);
    // Regex routes too, by their path templates (^docs-second).
    for (const route of spec['x-route-patterns']) for (const path of route.templates) for (const method of [].concat(route.methods)) expect(ids.has(`hashbin:op/${operationId(method, path)}`), `${method} ${path}`).toBe(true);
    expect(entries.find(entry => entry.id === 'hashbin:op/post_api_imports_vendor_run')).toMatchObject({ path: '/api/imports/{vendor}/run', billable: 'hashbin:price/import_run' });
    for (const tool of JSON.parse(readFileSync(join(ROOT, 'frontend/mcp/tools.json'), 'utf8')).tools) expect(ids.has(`hashbin:tool/${tool.name}`)).toBe(true);
    expect(entries.find(entry => entry.id === 'hashbin:op/post_api_user_aliases_personal').billable).toBe('hashbin:price/personal_alias_month');
    expect(entries.find(entry => entry.id === 'hashbin:price/global_alias_year').microdollars).toBe(1000000);
    expect(head.origin).toBe('https://hashbin.org');
  });
  it('indexes entries and guide sections, with the sibling origins for federated search', async () => {
    const { files } = await buildDocs();
    const head = JSON.parse(files.get('frontend/docs/search-index.json'));
    expect(head.siblings).toContain('https://devicebasedauth.org');
    const records = (head.shards || []).flatMap(path => JSON.parse(files.get(`frontend${path}`)).records).concat(head.records || []);
    expect(records.find(record => record.id === 'hashbin:op/get_api_dba_summary').exact).toContain('GET /api/dba/summary');
    expect(records.some(record => record.kind === 'section' && record.id.startsWith('hashbin:guide/aliases#'))).toBe(true);
    for (const name of files.keys()) expect(Buffer.byteLength(files.get(name)), name).toBeLessThan(64 * 1024);
  });
  it('collects error codes with the status on the same line', () => {
    const path = join(ROOT, 'src/api/dba-summary.js');
    const codes = collectErrorCodes([path]);
    expect(codes.get('invalid_credentials')).toMatchObject({ status: 400 });
  });
  it('serves the manifest and index to the other sites', () => {
    const headers = readFileSync(join(ROOT, 'frontend/_headers'), 'utf8');
    expect(headers).toMatch(/\/docs\/manifest\*\n {2}Access-Control-Allow-Origin: \*/);
    expect(headers).toMatch(/\/docs\/search-index\*\n {2}Access-Control-Allow-Origin: \*/);
  });
});
