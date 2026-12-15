import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildDocs, driftProblems, ROOT } from './build-docs.mjs';
import { collectErrorCodes, buildDocsSite } from './docs-site.mjs';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { relative } from 'node:path';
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
  it('resolves dba:, cronly: and subetha: links through the manifest copies and fails on unknown ones (^docs-second)', async () => {
    const { files } = await buildDocs();
    expect(files.get('frontend/docs/concepts/living-document.html')).toContain('href="https://cronly.org/docs/concepts/job.html" data-ref="cronly:concept/job"');
    expect(files.get('frontend/docs/concepts/living-document.html')).toContain('https://subetha.us/docs/concepts/subscription.html');
    expect(files.get('frontend/docs/concepts/balance.html')).toContain('https://devicebasedauth.org/docs/concepts/microdollars.html');
    const root = mkdtempSync(join(tmpdir(), 'hashbin-docs-'));
    mkdirSync(join(root, 'docs/concepts'), { recursive: true });
    writeFileSync(join(root, 'docs/concepts/x.md'), '---\ntitle: X\nsummary: X.\nlinks:\n  see_also: [dba:concept/account]\n---\nSee [nothing](cronly:concept/no-such-thing) and [schedules](cronly:concept/schedule).\n');
    const built = await buildDocsSite({ root, site: 'hashbin', origin: 'https://hashbin.org', siblings: [], entries: [], conceptsDir: 'docs/concepts', siblingManifestsDir: relative(root, join(ROOT, 'docs/site-manifests')), layout: page => page.body });
    expect(built.problems).toEqual(['hashbin:concept/x body: link to cronly:concept/no-such-thing does not resolve']);
  });
  it('publishes the docs for agents as llms-docs.txt and its index, linked from llms.txt (^docs-second)', async () => {
    const { files } = await buildDocs();
    expect(files.get('frontend/llms-docs.txt')).toContain('(hashbin:concept/content-id)');
    expect(files.get('frontend/llms-docs-index.txt')).toContain('- hashbin:op/post_api_imports_vendor_run: POST /api/imports/{vendor}/run https://hashbin.org/docs/api/');
    const llms = readFileSync(join(ROOT, 'frontend/llms.txt'), 'utf8');
    expect(llms).toContain('https://hashbin.org/llms-docs.txt');
    expect(llms).toContain('https://hashbin.org/llms-docs-index.txt');
  });
  it('owns the hrefs of data-ref links in hand-written pages, so they follow the reference (^docs-second)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hashbin-guides-'));
    mkdirSync(join(root, 'pages'));
    writeFileSync(join(root, 'pages/a.html'), '<html><head><title>A</title></head><body><main><p><a href="/old.html" data-ref="dba:concept/account">account</a></p></main></body></html>');
    const built = await buildDocsSite({ root, site: 'hashbin', origin: 'https://hashbin.org', siblings: [], entries: [], guidesDir: 'pages', guideUrl: name => `/${name}`, siblingManifestsDir: relative(root, join(ROOT, 'docs/site-manifests')), layout: page => page.body });
    expect(built.files.get('pages/a.html')).toContain('<a href="https://devicebasedauth.org/docs/concepts/account.html" data-ref="dba:concept/account">');
    expect(readFileSync(join(ROOT, 'frontend/docs/api.html'), 'utf8')).toMatch(/<a href="\/docs\/api\/operations(-\d+)?\.html#post_api_content" data-ref="hashbin:op\/post_api_content"/);
  });
  it('publishes runnable examples: entry, page, bundle, index, search record and llms-docs (DBA DX7)', async () => {
    const { files, entries } = await buildDocs();
    const entry = entries.find(item => item.id === 'hashbin:example/upload-and-check');
    expect(entry).toMatchObject({ kind: 'example', url: '/docs/examples/upload-and-check.html' });
    expect(entries.find(item => item.id === 'hashbin:op/post_api_content').links.used_by).toContain(entry.id);
    expect(JSON.parse(files.get('frontend/docs/manifest-example.json')).entries.map(item => item.id)).toEqual([entry.id]);
    const page = files.get('frontend/docs/examples/upload-and-check.html');
    expect(page).toContain('data-bundle="/docs/examples/upload-and-check.json"');
    expect(page).toContain('<script type="module" src="/js/docs-example.js"></script>');
    expect(JSON.parse(files.get('frontend/docs/examples/upload-and-check.json'))).toMatchObject({ format: 'dba-docs-example/1', id: entry.id, cost: 20000 });
    expect(files.get('frontend/docs/examples/index.html')).toContain('upload-and-check.html');
    expect(JSON.parse(files.get('frontend/docs/kit-config.json')).runner).toBe(null);
    const head = JSON.parse(files.get('frontend/docs/search-index.json'));
    const records = (head.shards || []).flatMap(path => JSON.parse(files.get(`frontend${path}`)).records).concat(head.records || []);
    expect(records.some(record => record.id === entry.id)).toBe(true);
    expect(files.get('frontend/llms-docs.txt')).toContain('### Upload a text and read it back by its id (hashbin:example/upload-and-check)');
  });
});
