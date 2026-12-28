/**
 * How an MCP client finds out how to authorize for /mcp: OAuth 2.0 Protected Resource Metadata
 * (RFC 9728) and the `WWW-Authenticate` challenge on a 401.
 *
 * devicebasedauth.org is listed first: an MCP client (Claude, ChatGPT, Claude Code) connects
 * through DBA and gets a connector token for hashbin.org (DBA spec/credential.md §6d, STATUS
 * B23 / devicebasedauth.org B17 VX6), which src/auth/dba-auth.js accepts on /mcp only. HashBin's
 * own OAuth server stays listed after it for registered developer apps.
 */

import { ALL_USER_SCOPES, EXPLICIT_GRANT_SCOPES } from '../auth/scopes.js';
import { DBA_ACTIONS, DBA_NAMESPACE, dbaIssuer } from '../auth/dba.js';

const PRODUCTION_ORIGIN = 'https://hashbin.org';
export const MCP_PATH = '/mcp';
const MCP_METADATA_PATH = `/.well-known/oauth-protected-resource${MCP_PATH}`;
// What /mcp's balance tool needs; the challenge asks for no more than that.
const MCP_CHALLENGE_SCOPE = 'balance:read';

/** This deployment's public origin: hashbin.org, or the local server's own origin. */
function siteOrigin(env, request) {
  return env?.ENVIRONMENT === 'local' ? new URL(request.url).origin : PRODUCTION_ORIGIN;
}

/** The URL of /mcp's protected resource metadata. */
function mcpMetadataUrl(env, request) {
  return `${siteOrigin(env, request)}${MCP_METADATA_PATH}`;
}

/**
 * /mcp's protected resource metadata. scopes_supported lists the hashbin actions DBA grants a
 * connector (every user scope but sign-in), then HashBin's own OAuth scope names.
 */
function mcpResourceMetadata(env, request) {
  const origin = siteOrigin(env, request);
  const dba = dbaIssuer(env);
  return {
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: [...(dba ? [dba] : []), origin],
    scopes_supported: [...DBA_ACTIONS.filter(action => action !== 'hashbin:session' && action !== 'hashbin:account'), ...[...EXPLICIT_GRANT_SCOPES].map(scope => `${DBA_NAMESPACE}:${scope}`), ...ALL_USER_SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'HashBin',
    resource_documentation: `${origin}/llms.txt`
  };
}

/** GET /.well-known/oauth-protected-resource[/mcp]: public, and cacheable for an hour. */
export function handleProtectedResourceMetadata(request, env) {
  return Response.json(mcpResourceMetadata(env, request), {
    headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=3600' }
  });
}

/** Add the RFC 9728 challenge to a 401 from /mcp, so a client can find where to authorize. */
export function withMcpChallenge(response, env, request) {
  if (response.status !== 401) return response;
  const challenged = new Response(response.body, response);
  challenged.headers.set('WWW-Authenticate', `Bearer resource_metadata="${mcpMetadataUrl(env, request)}", scope="${MCP_CHALLENGE_SCOPE}"`);
  return challenged;
}
