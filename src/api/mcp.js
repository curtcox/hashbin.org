import { handleGetBalance } from './balance.js';

/**
 * The MCP tools, with a title and all four annotation hints explicit (devicebasedauth.org STATUS
 * B17 VX8): AI clients ask the user before anything that is not read-only.
 */
export const MCP_TOOLS = [
  { name: 'balance', title: 'Balance', description: 'Read your Hashbin balance in cents and integer micro-dollars. Requires balance:read.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, scope: 'balance:read', thirdParty: [] }
];

/** hashbin's tool catalog (dba-tools/1), copied into devicebasedauth.org's spec/tools/ for the gateway and plugins. */
export function toolCatalog() {
  return {
    format: 'dba-tools/1', site: 'hashbin.org', mcp_url: 'https://hashbin.org/mcp',
    tools: MCP_TOOLS.map(t => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations, securitySchemes: [{ type: 'oauth2', scopes: [t.scope] }], third_party_content: t.thirdParty })),
    removed: []
  };
}

/** Stateless MCP balance access, using the route's already-verified identity and scopes. */
export async function handleMcp(request, env) {
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > 8192) return Response.json({ error: 'Request too large', code: 'request_too_large' }, { status: 413 });
  let message;
  try { message = JSON.parse(raw); } catch { return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') return Response.json({ jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid Request' } });
  if (message.id === undefined) return new Response(null, { status: 202 });
  const result = value => Response.json({ jsonrpc: '2.0', id: message.id, result: value });
  if (message.method === 'initialize') return result({ protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'hashbin', version: '1.0.0' } });
  if (message.method === 'ping') return result({});
  if (message.method === 'tools/list') return result({ tools: MCP_TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations: { title, ...annotations } })) });
  if (message.method === 'tools/call' && message.params?.name === 'balance') {
    // No second DPoP proof is needed: this is the same scoped request, not a new HTTP request.
    const response = await handleGetBalance(request, env); const body = await response.json();
    if (response.ok) body.balance_microdollars = Math.round(body.balance_cents * 10000);
    return result({ content: [{ type: 'text', text: JSON.stringify(body) }], isError: !response.ok });
  }
  return Response.json({ jsonrpc: '2.0', id: message.id, error: { code: message.method === 'tools/call' ? -32602 : -32601, message: 'Unknown method or tool' } });
}
