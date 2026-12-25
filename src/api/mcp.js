/**
 * HashBin's MCP tools (devicebasedauth.org STATUS B17 VX8, hashbin B23). Each has a title and all
 * four annotation hints explicit, so AI clients ask the user before anything that is not
 * read-only. Every tool runs an ordinary API route in-process (src/api-routes.js
 * `invokeRoute`) as the caller already verified on /mcp, so it needs that route's own scope and
 * keeps its caveats, spend cap and price: a tool can do no more than the API. The one exception,
 * docs_search, reads only the public docs files (src/services/docs-mcp.js).
 */
import { calculateRetentionMicrodollars } from '../utils/pricing.js';
import { MICRO_PER_CENT, centsToMicrodollars } from '../utils/money.js';
import { docsSearchTool } from '../../frontend/docs-kit/docs-mcp.js';
import { docsSearch } from '../services/docs-mcp.js';
import { ACCOUNT_TOOLS } from './mcp-account-tools.js';
import { ALIAS, CID, INLINE_BYTES, object, read } from './mcp-schema.js';
import { KIB, MIB } from '../utils/units.js';

const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/html', 'text/csv', 'application/json'];
/** Largest text `publish` takes, in UTF-8 bytes; bigger files go through POST /api/content. */
export const MCP_PUBLISH_MAX_BYTES = 256 * KIB;
const MAX_MESSAGE_BYTES = MIB;
/**
 * devicebasedauth.org's J8 dry run over MCP (its spec/conventions.md): a tools/call with this
 * `_meta` key true is quoted, never run. Only tools with `dryRun` answer it (marked `dry_run` in
 * the catalog); any other tool refuses it, so a quote can never become a real call.
 */
const DRY_RUN_META = 'org.devicebasedauth/dry_run';

export const MCP_TOOLS = [
  { name: 'balance', title: 'Balance', description: 'Read your Hashbin balance in cents and integer micro-dollars. Requires balance:read.', inputSchema: object(), annotations: read, scope: 'balance:read', thirdParty: [], call: (a, invoke) => invoke('GET', '/api/balance') },
  {
    name: 'publish', title: 'Publish text', scope: 'content:write', thirdParty: [],
    description: 'Publish text (at most 256 KiB) as immutable content-addressed content, paid from your balance like any upload. Answers its cid, url and cost. Requires content:write.',
    inputSchema: object({ content: { type: 'string', description: 'The text to publish' }, content_type: { type: 'string', enum: TEXT_TYPES, default: 'text/plain' }, retention_months: { type: 'integer', minimum: 1, maximum: 120, default: 1 } }, ['content']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    call: (a, invoke) => {
      const bytes = new TextEncoder().encode(a.content);
      if (bytes.length > MCP_PUBLISH_MAX_BYTES) return Response.json({ error: 'content_too_large', message: `publish takes at most ${MCP_PUBLISH_MAX_BYTES} bytes; use POST /api/content` }, { status: 413 });
      return invoke('POST', `/api/content?retention_months=${a.retention_months ?? 1}`, { body: bytes, headers: { 'content-type': `${a.content_type ?? 'text/plain'}; charset=utf-8` } });
    },
    // The upload's price, as the upload route computes it; an app's retention cap can only lower it.
    dryRun: a => {
      const size = new TextEncoder().encode(a.content).length;
      if (size > MCP_PUBLISH_MAX_BYTES) return { error: 'content_too_large', message: `publish takes at most ${MCP_PUBLISH_MAX_BYTES} bytes; use POST /api/content` };
      return { operation: 'publish', price_microdollars: size <= INLINE_BYTES ? 0 : calculateRetentionMicrodollars(size, a.retention_months ?? 1) };
    }
  },
  {
    name: 'list_uploads', title: 'List uploads', scope: 'uploads:read', thirdParty: [], annotations: read,
    description: 'List the content you uploaded, newest first. Requires uploads:read.',
    inputSchema: object({ limit: { type: 'integer', minimum: 1, maximum: 100 }, cursor: { type: 'string', maxLength: 512 } }),
    call: (a, invoke) => invoke('GET', `/api/user/uploads?${new URLSearchParams(Object.entries(a).map(([k, v]) => [k, String(v)]))}`)
  },
  {
    name: 'get_content', title: 'Get content details', scope: null, thirdParty: [], annotations: read,
    description: 'Read one content item\'s public details: type, size, expiry and its URL. Free; the bytes are at the URL.',
    inputSchema: object({ cid: CID }, ['cid']),
    call: (a, invoke) => invoke('GET', `/api/content/${a.cid}`)
  },
  {
    name: 'list_aliases', title: 'List aliases', scope: 'aliases:read', thirdParty: [], annotations: read,
    description: 'List your personal aliases and the global aliases you own, with the cid each points at. Requires aliases:read.',
    inputSchema: object(),
    call: (a, invoke) => invoke('GET', '/api/user/aliases')
  },
  {
    name: 'set_alias', title: 'Point an alias', scope: 'aliases:write', thirdParty: [],
    description: 'Point one of your personal aliases at a cid, replacing what it showed before. Requires aliases:write.',
    inputSchema: object({ name: ALIAS, cid: CID }, ['name', 'cid']),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    call: (a, invoke) => invoke('PUT', `/api/user/aliases/personal/${a.name}`, { body: JSON.stringify({ cid: a.cid }), headers: { 'content-type': 'application/json' } })
  },
  {
    name: 'delete_content', title: 'Delete content', scope: 'content:delete', thirdParty: [],
    description: 'Delete content you uploaded. It stops being served and cannot be restored; prepaid retention is not refunded. Requires content:delete.',
    inputSchema: object({ cid: CID }, ['cid']),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    call: (a, invoke) => invoke('DELETE', `/api/content/${a.cid}`)
  },
  // B25 (todo/agent_app_registration.md): register apps on the origins the owner named
  {
    name: 'list_apps', title: 'List apps', scope: 'apps:read', thirdParty: [], annotations: read,
    description: 'List the apps (OAuth clients) you registered, with each client_id and its redirect URIs. Requires apps:read.',
    inputSchema: object(),
    call: (a, invoke) => invoke('GET', '/api/developers/apps')
  },
  {
    name: 'register_app', title: 'Register an app', scope: 'apps:register', thirdParty: [],
    description: 'Register a new app (OAuth client) and get its app_id, the public client ID that goes in the app\'s config so it can save to Hashbin. Every redirect URI must be on an origin the account owner allowed for this access. Asking again with the same name and redirect URIs returns the same app (existing: true). Cannot change or delete apps. Requires apps:register.',
    inputSchema: object({
      app_name: { type: 'string', minLength: 1, maxLength: 100, description: 'The name users see when the app asks for access' },
      redirect_uris: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'string', pattern: '^https://[^#]+$', maxLength: 2048 }, description: 'Where HashBin sends users back after they approve, such as https://you.github.io/todo/' }
    }, ['app_name', 'redirect_uris']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    call: (a, invoke) => invoke('POST', '/api/developers/apps', { body: JSON.stringify({ app_name: a.app_name, redirect_uris: a.redirect_uris }), headers: { 'content-type': 'application/json' } })
  },
  ...ACCOUNT_TOOLS,
  // The docs kit's tool (DBA DX10), answered from the published search index; no route, no price.
  { ...docsSearchTool('hashbin.org'), annotations: read, scope: null, thirdParty: [], call: (a, invoke, env) => docsSearch(env, a) }
];

/** Every scope that reaches /mcp: `account:read` (balance's cross-site name) and each tool's. */
export const MCP_ACCESS = ['balance:read', 'account:read', ...new Set(MCP_TOOLS.map(t => t.scope).filter(s => s && s !== 'balance:read'))];

/** hashbin's tool catalog (dba-tools/1), copied into devicebasedauth.org's spec/tools/ for the gateway and plugins. */
export function toolCatalog() {
  return {
    format: 'dba-tools/1', site: 'hashbin.org', mcp_url: 'https://hashbin.org/mcp',
    tools: MCP_TOOLS.map(t => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations, securitySchemes: [{ type: 'oauth2', ...(t.scope ? { scopes: [t.scope] } : {}) }], third_party_content: t.thirdParty, ...(t.dryRun ? { dry_run: true } : {}) })),
    removed: []
  };
}

/** What is wrong with a tool call's arguments against the tool's (flat) input schema, or null. */
function argumentProblem(schema, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return 'arguments must be an object';
  for (const key of Object.keys(args)) if (!Object.hasOwn(schema.properties, key)) return `unknown argument ${key}`;
  for (const key of schema.required) if (args[key] === undefined) return `missing ${key}`;
  for (const [key, value] of Object.entries(args)) {
    const rule = schema.properties[key];
    if (rule.type === 'array') {
      if (!Array.isArray(value) || value.length < (rule.minItems ?? 0) || value.length > (rule.maxItems ?? Infinity)) return `${key} must be a list of ${rule.minItems ?? 0} to ${rule.maxItems ?? 'any number of'} items`;
      if (value.some(item => !valueOk(rule.items, item))) return `${key} has an item that is not valid`;
    } else if (!valueOk(rule, value)) {
      return rule.type === 'integer' ? `${key} must be an integer from ${rule.minimum}${rule.maximum ? ` to ${rule.maximum}` : ''}` : `${key} is not valid`;
    }
  }
  return null;
}

/** One value against a string, integer or boolean rule. */
function valueOk(rule, value) {
  if (rule.type === 'boolean') return typeof value === 'boolean';
  if (rule.type === 'integer') return Number.isSafeInteger(value) && value >= rule.minimum && value <= (rule.maximum ?? Infinity);
  if (rule.type === 'string') {
    return typeof value === 'string' && value.length >= (rule.minLength ?? 0) && !(rule.maxLength && value.length > rule.maxLength) &&
      // eslint-disable-next-line security/detect-non-literal-regexp -- patterns come from this server's own tool schemas
      !(rule.pattern && !new RegExp(rule.pattern).test(value)) && !(rule.enum && !rule.enum.includes(value));
  }
  return false;
}

/**
 * Stateless MCP, using the route's already-verified identity. `invoke(method, path, init)` runs an
 * API route in-process with that identity; money headers from paid tools are passed on. `may(scope)`
 * says whether the caller holds a scope (for dry runs, which run no route).
 */
export async function handleMcp(request, env, invoke, may = () => false) {
  const raw = await request.arrayBuffer();
  if (raw.byteLength > MAX_MESSAGE_BYTES) return Response.json({ error: 'Request too large', code: 'request_too_large' }, { status: 413 });
  let message;
  try { message = JSON.parse(new TextDecoder().decode(raw)); } catch { return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') return Response.json({ jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid Request' } });
  if (message.id === undefined) return new Response(null, { status: 202 });
  const result = (value, headers) => Response.json({ jsonrpc: '2.0', id: message.id, result: value }, { headers });
  if (message.method === 'initialize') return result({ protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'hashbin', version: '1.1.0' } });
  if (message.method === 'ping') return result({});
  if (message.method === 'tools/list') return result({ tools: MCP_TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations: { title, ...annotations } })) });
  const tool = message.method === 'tools/call' && MCP_TOOLS.find(t => t.name === message.params?.name);
  if (!tool) return Response.json({ jsonrpc: '2.0', id: message.id, error: { code: message.method === 'tools/call' ? -32602 : -32601, message: 'Unknown method or tool' } });
  const args = message.params.arguments ?? {};
  const problem = argumentProblem(tool.inputSchema, args);
  if (problem) return result({ content: [{ type: 'text', text: JSON.stringify({ error: 'invalid_arguments', message: problem }) }], isError: true });
  if (message.params?._meta?.[DRY_RUN_META] === true) return result(await dryRun(tool, args, invoke, may));
  const response = await tool.call(args, invoke, env);
  let body;
  try { body = await response.json(); } catch { body = { error: 'unexpected_response', status: response.status }; }
  if (tool.name === 'balance' && response.ok) body.balance_microdollars = centsToMicrodollars(body.balance_cents);
  const headers = {};
  for (const name of ['X-Cost-Microdollars', 'X-Balance-Microdollars']) if (response.headers.has(name)) headers[name] = response.headers.get(name);
  return result({ content: [{ type: 'text', text: JSON.stringify(body) }], isError: !response.ok }, headers);
}

/** A dry run's tool result: the quote with the caller's balance when it may read it, or why not. */
async function dryRun(tool, args, invoke, may) {
  const refuse = (error, message) => ({ content: [{ type: 'text', text: JSON.stringify({ error, message }) }], isError: true });
  if (!tool.dryRun) return refuse('dry_run_unsupported', `${tool.name} cannot be quoted without running it`);
  if (tool.scope && !may(tool.scope)) return refuse('insufficient_scope', `${tool.name} requires ${tool.scope}`);
  const quote = await tool.dryRun(args, invoke);
  if (quote.error) return refuse(quote.error, quote.message);
  const answer = { dry_run: true, ...quote };
  if (may('balance:read')) {
    const response = await invoke('GET', '/api/balance');
    const body = response.ok ? await response.json().catch(() => null) : null;
    if (Number.isFinite(body?.balance_cents)) Object.assign(answer, { balance_microdollars: centsToMicrodollars(body.balance_cents), sufficient: body.balance_cents * MICRO_PER_CENT >= quote.price_microdollars });
  }
  return { content: [{ type: 'text', text: JSON.stringify(answer) }], structuredContent: answer, isError: false };
}
