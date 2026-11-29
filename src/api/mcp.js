import { handleGetBalance } from './balance.js';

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
  if (message.method === 'tools/list') return result({ tools: [{ name: 'balance', description: 'Read your Hashbin balance in cents and integer micro-dollars. Requires balance:read.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } }] });
  if (message.method === 'tools/call' && message.params?.name === 'balance') {
    // No second DPoP proof is needed: this is the same scoped request, not a new HTTP request.
    const response = await handleGetBalance(request, env); const body = await response.json();
    if (response.ok) body.balance_microdollars = Math.round(body.balance_cents * 10000);
    return result({ content: [{ type: 'text', text: JSON.stringify(body) }], isError: !response.ok });
  }
  return Response.json({ jsonrpc: '2.0', id: message.id, error: { code: message.method === 'tools/call' ? -32602 : -32601, message: 'Unknown method or tool' } });
}
