/**
 * HashBin's MCP tools (devicebasedauth.org STATUS B17 VX8, hashbin B23). Each has a title and all
 * four annotation hints explicit, so AI clients ask the user before anything that is not
 * read-only. Every tool runs an ordinary API route in-process (src/api-routes.js
 * `invokeRoute`) as the caller already verified on /mcp, so it needs that route's own scope and
 * keeps its caveats, spend cap and price: a tool can do no more than the API.
 */
const object = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const CID = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,128}$', description: 'Content identifier' };
const ALIAS = { type: 'string', pattern: '^[A-Za-z0-9._-]{1,63}$', description: 'Personal alias name' };
const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/html', 'text/csv', 'application/json'];
const read = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
/** Largest text `publish` takes, in UTF-8 bytes; bigger files go through POST /api/content. */
export const MCP_PUBLISH_MAX_BYTES = 256 * 1024;
const MAX_MESSAGE_BYTES = 1024 * 1024;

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
  }
];

/** Every scope that reaches /mcp: `account:read` (balance's cross-site name) and each tool's. */
export const MCP_ACCESS = ['balance:read', 'account:read', ...new Set(MCP_TOOLS.map(t => t.scope).filter(s => s && s !== 'balance:read'))];

/** hashbin's tool catalog (dba-tools/1), copied into devicebasedauth.org's spec/tools/ for the gateway and plugins. */
export function toolCatalog() {
  return {
    format: 'dba-tools/1', site: 'hashbin.org', mcp_url: 'https://hashbin.org/mcp',
    tools: MCP_TOOLS.map(t => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations, securitySchemes: [{ type: 'oauth2', ...(t.scope ? { scopes: [t.scope] } : {}) }], third_party_content: t.thirdParty })),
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
    if (rule.type === 'integer' && !(Number.isSafeInteger(value) && value >= rule.minimum && value <= (rule.maximum ?? Infinity))) return `${key} must be an integer from ${rule.minimum}${rule.maximum ? ` to ${rule.maximum}` : ''}`;
    if (rule.type === 'string' && (typeof value !== 'string' || (rule.maxLength && value.length > rule.maxLength) || (rule.pattern && !new RegExp(rule.pattern).test(value)) || (rule.enum && !rule.enum.includes(value)))) return `${key} is not valid`;
  }
  return null;
}

/**
 * Stateless MCP, using the route's already-verified identity. `invoke(method, path, init)` runs an
 * API route in-process with that identity; money headers from paid tools are passed on.
 */
export async function handleMcp(request, _env, invoke) {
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
  const response = await tool.call(args, invoke);
  let body;
  try { body = await response.json(); } catch { body = { error: 'unexpected_response', status: response.status }; }
  if (tool.name === 'balance' && response.ok) body.balance_microdollars = Math.round(body.balance_cents * 10000);
  const headers = {};
  for (const name of ['X-Cost-Microdollars', 'X-Balance-Microdollars']) if (response.headers.has(name)) headers[name] = response.headers.get(name);
  return result({ content: [{ type: 'text', text: JSON.stringify(body) }], isError: !response.ok }, headers);
}
