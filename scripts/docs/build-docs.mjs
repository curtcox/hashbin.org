/**
 * HashBin's docs manifest, search index and generated reference (devicebasedauth.org
 * todo/interactive_docs.md DX6; task ^docs-manifest). Sources: frontend/openapi.json (from
 * API_ROUTES), the SKUs in src/pricing/skus.js, the MCP catalog frontend/mcp/tools.json, error
 * codes collected from src/ and workers/, docs/concepts/*.md, and frontend/docs/*.html pages that
 * carry a dba-docs block. Run `node scripts/docs/build-docs.mjs` after changing any of them;
 * `--check` only reports drift (scripts/docs/build-docs.test.js fails on it). Links to the other
 * sites' ids (dba:, cronly:, subetha:) resolve through docs/site-manifests/; refresh those with
 * `node ../device-based-auth/scripts/sync-docs-manifests.mjs --site hashbin --out docs/site-manifests --root ..`.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDocsSite, collectErrorCodes } from './docs-site.mjs';
import { SKUS } from '../../src/pricing/skus.js';
import { escapeHtml } from '../../frontend/docs-kit/escape.js';
import { firstSentence } from '../../frontend/docs-kit/publish.js';
import { operationId } from './route-templates.mjs';
import { llmsDocs, llmsDocsIndex } from '../../frontend/docs-kit/node/llms.mjs';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SITE = 'hashbin';

/** The SKU each exactly-routed billable operation charges (src/api-routes.js `billable: true`). */
const OPERATION_PRICES = {
  post_api_user_aliases_personal: 'personal_alias_month',
  put_api_steps: 'publish_steps_setup',
  post_api_steps_finish: 'publish_steps_setup',
  post_api_living: 'living_setup',
  get_api_dba_summary: 'dba_summary',
  // Regex routes, by the operationIds of their templates (x-route-patterns in openapi.json).
  post_api_aliases_name_claim: 'global_alias_year', post_api_aliases_name_buy: 'global_alias_year', post_api_aliases_name_renew: 'global_alias_year',
  post_api_user_aliases_personal_name_renew: 'personal_alias_month', post_api_content_cid_steps: 'publish_step',
  put_api_imports_vendor: 'import_setup', post_api_imports_vendor_finish: 'import_setup', post_api_imports_vendor_run: 'import_run',
  post_api_imports_vendor_publish_back: 'publish_back', post_api_living_living_id_run: 'living_run', post_api_content_cid_provenance: 'provenance'
};

/** Concepts each operation uses, by path prefix (shown as "Related" and "Used by"). */
const OPERATION_CONCEPTS = [
  [/^\/api\/(user\/)?aliases/, 'alias'], [/^\/api\/steps/, 'publish-step'], [/^\/api\/living/, 'living-document'],
  [/^\/api\/imports/, 'import'], [/^\/api\/(download-budget|funded)/, 'funded-download'], [/^\/api\/disputes/, 'dispute']
];

/**
 * Every operation: the exact paths, then each regex route's templates (x-route-patterns), so the
 * reference covers every route in API_ROUTES.
 */
function operations(spec) {
  const exact = Object.entries(spec.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, op]) => [path, method, op]));
  const patterns = spec['x-route-patterns'].flatMap(route => route.templates.flatMap(path => [].concat(route.methods).map(method => [path, method.toLowerCase(),
    { operationId: operationId(method, path), summary: route.summary, 'x-access': route.access, ...(route.billable ? { 'x-billable': true } : {}) }])));
  return [...exact, ...patterns];
}

function operationEntries() {
  const spec = JSON.parse(readFileSync(join(ROOT, 'frontend/openapi.json'), 'utf8'));
  const entries = []; const seen = new Set();
  for (const [path, method, op] of operations(spec)) {
    if (seen.has(op.operationId)) throw new Error(`operationId ${op.operationId} (${method.toUpperCase()} ${path}) is used twice`);
    seen.add(op.operationId);
    const price = OPERATION_PRICES[op.operationId];
    const concepts = OPERATION_CONCEPTS.filter(([pattern]) => pattern.test(path)).map(([, slug]) => `${SITE}:concept/${slug}`);
    entries.push({
      id: `${SITE}:op/${op.operationId}`, kind: 'operation', site: SITE, title: `${method.toUpperCase()} ${path}`,
      summary: `${op.summary} (${op['x-access'] === 'public' ? 'public' : `access: ${[].concat(op['x-access']).join(' or ')}`}).`,
      url: `/docs/api/operations.html#${op.operationId}`, status: 'stable', method: method.toUpperCase(), path,
      access: [].concat(op['x-access']).join(' '), billable: price ? `${SITE}:price/${price}` : null,
      links: { ...(price || concepts.length ? { uses: [...(price ? [`${SITE}:price/${price}`] : []), ...concepts] } : {}) },
      facets: { runnable: true }, _render: { billable: Boolean(op['x-billable']) }
    });
  }
  return entries;
}

function priceEntries() {
  return Object.entries(SKUS).map(([sku, item]) => ({
    id: `${SITE}:price/${sku}`, kind: 'price', site: SITE, title: sku, summary: firstSentence(`${item.description}.`), url: `/docs/api/prices.html#${sku}`,
    status: 'stable', microdollars: item.price_microdollars, links: {}, _render: { unit: item.unit, detail: item.basis }
  }));
}

function toolEntries() {
  const catalog = JSON.parse(readFileSync(join(ROOT, 'frontend/mcp/tools.json'), 'utf8'));
  return catalog.tools.map(tool => ({
    id: `${SITE}:tool/${tool.name}`, kind: 'tool', site: SITE, title: tool.title || tool.name, summary: firstSentence(tool.description),
    url: `/docs/api/tools.html#${tool.name}`, status: 'stable', links: {}, _render: { annotations: tool.annotations }
  }));
}

const sourceFiles = dir => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return name === 'vendor' || name === 'node_modules' ? [] : sourceFiles(path);
  return /\.js$/.test(name) && !/\.test\.js$/.test(name) ? [path] : [];
});

function errorEntries() {
  const codes = collectErrorCodes([...sourceFiles(join(ROOT, 'src')), ...sourceFiles(join(ROOT, 'workers'))]);
  return [...codes.values()].map(({ code, status, message }) => ({
    id: `${SITE}:error/${code}`, kind: 'error', site: SITE, title: code, summary: message ? firstSentence(`For example: ${message}`) : `HTTP ${status} with code ${code}.`,
    url: `/docs/api/errors.html#${code}`, status: 'stable', http_status: status, links: {}
  }));
}

/** Pages in HashBin's look: the site's stylesheets, header and app script. */
function layout({ title, description, body, path }) {
  // Example pages load the kit's example UI (editors, Reset, Diff, Share; Run and Preview wait for a runner).
  const example = /^\/docs\/examples\/(?!index\.html)/.test(path) ? '<script type="module" src="/js/docs-example.js"></script>' : '';
  return `<!DOCTYPE html>
<html lang="en"><head>
  <meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="description" content="${escapeHtml(description)}">
  <title>${escapeHtml(title)} - HashBin.org</title><link rel="icon" href="/img/hashbin-logo.png">
  <link rel="stylesheet" href="/css/base.css"><link rel="stylesheet" href="/css/layout.css"><link rel="stylesheet" href="/css/components.css"><link rel="stylesheet" href="/docs-kit/kit.css">
</head><body><header class="nav-header"></header><main><div class="container docs-generated">
<!-- Generated by scripts/docs/build-docs.mjs; do not edit. -->
${body}
</div></main><script type="module" src="/js/app.js"></script><script type="module" src="/js/docs-search.js"></script>${example}</body></html>
`;
}

/**
 * The docs as plain text for agents (DBA DX10), from the kit's llms.mjs: every concept in full in
 * /llms-docs.txt, and the index of every entry in /llms-docs-index.txt (one file would outgrow the
 * prose size limit), both linked from /llms.txt.
 */
function addLlmsDocs(files, entries) {
  const origin = 'https://hashbin.org';
  const intro = 'HashBin is pay-to-publish, free-to-download content addressed by 256t hashes. The API summary is https://hashbin.org/llms.txt and the OpenAPI document https://hashbin.org/openapi.json.';
  files.set('frontend/llms-docs.txt', llmsDocs({ name: 'hashbin.org', origin, entries, intro, indexUrl: '/llms-docs-index.txt' }));
  files.set('frontend/llms-docs-index.txt', llmsDocsIndex({ name: 'hashbin.org', origin, entries }));
}

/** Build HashBin's docs in memory. */
export async function buildDocs() {
  const built = await buildDocsSite({
    root: ROOT, site: SITE, origin: 'https://hashbin.org',
    siblings: ['https://devicebasedauth.org', 'https://cronly.org', 'https://subetha.us'],
    synonyms: { cid: ['content id', 'hash'], hash: ['cid', 'content id'], pin: ['retention'], retention: ['pin', 'storage'], 'api key': ['token', 'scope'], money: ['balance', 'price', 'microdollars'], cost: ['price', 'microdollars'] },
    entries: [...operationEntries(), ...priceEntries(), ...toolEntries(), ...errorEntries()],
    conceptsDir: 'docs/concepts', examplesDir: 'docs/examples', sourceUrl: path => `https://github.com/curtcox/hashbin.org/blob/main/${path}`, siblingManifestsDir: 'docs/site-manifests', guidesDir: 'frontend/docs', guideUrl: name => `/docs/${name === 'index.html' ? '' : name}`, layout
  });
  addLlmsDocs(built.files, built.entries);
  return built;
}

/** Directories the build owns: a file in them it no longer makes is stale. */
const OWNED = ['frontend/docs/api', 'frontend/docs/concepts', 'frontend/docs/examples'];
const OWNED_FILES = /^frontend\/docs\/(manifest(-[a-z0-9-]+)?|search-index(-\d+)?|kit-config)\.json$/;

/** Differences between a build and the files on disk. */
export function driftProblems(files) {
  const problems = [];
  for (const [path, content] of files) if (!existsSync(join(ROOT, path)) || readFileSync(join(ROOT, path), 'utf8') !== content) problems.push(`${path} is out of date`);
  const onDisk = [...OWNED.flatMap(dir => existsSync(join(ROOT, dir)) ? readdirSync(join(ROOT, dir)).map(name => `${dir}/${name}`) : []), ...readdirSync(join(ROOT, 'frontend/docs')).map(name => `frontend/docs/${name}`).filter(path => OWNED_FILES.test(path))];
  for (const path of onDisk) if (!files.has(path)) problems.push(`${path} is no longer generated`);
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { files, problems } = await buildDocs();
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  if (process.argv.includes('--check')) {
    const drift = driftProblems(files);
    if (drift.length) { console.error(`${drift.join('\n')}\nRun node scripts/docs/build-docs.mjs`); process.exit(1); }
    console.log('docs are up to date');
  } else {
    for (const path of driftProblems(files).filter(problem => problem.endsWith('no longer generated')).map(problem => problem.split(' ')[0])) rmSync(join(ROOT, path));
    for (const [path, content] of files) { mkdirSync(dirname(join(ROOT, path)), { recursive: true }); writeFileSync(join(ROOT, path), content); }
    console.log(`wrote ${files.size} docs files`);
  }
}
