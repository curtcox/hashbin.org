/** Shared pieces of the MCP tools' input schemas and hints (src/api/mcp.js, src/api/mcp-account-tools.js). */

export const object = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
export const CID = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,128}$', description: 'Content identifier' };
export const ALIAS = { type: 'string', pattern: '^[A-Za-z0-9._-]{1,63}$', description: 'Personal alias name' };
export const read = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
// Spends from the balance, and each call buys again
export const paid = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
export const INLINE_BYTES = 64;

/** A query string from the arguments given (absent ones are left out). */
export const query = args => new URLSearchParams(Object.entries(args).map(([key, value]) => [key, String(value)]));
