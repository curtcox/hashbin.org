/**
 * Alias routes of the API route table (src/api-routes.js spreads them into API_ROUTES; the same
 * access rules apply). Kept apart to hold api-routes.js under the source size limit.
 */
import { PUBLIC } from './auth/scopes.js';
import { handleUserAliases, handleResolveAlias, handleGlobalAlias } from './api/aliases.js';
import { handleGetSharedAlias, handleInviteToAlias, handleJoinAlias, handleRemoveAliasMember } from './api/shared-aliases.js';
import { handleGetAliasDisputes } from './api/disputes.js';

export const ALIAS_ROUTES = [
  { method: 'GET', path: /^\/api\/aliases\/([^/]+)\/disputes$/, access: PUBLIC, handler: handleGetAliasDisputes },
  { method: 'GET', path: /^\/api\/aliases\/([^/]+)$/, access: PUBLIC, handler: handleGlobalAlias },
  { method: 'POST', path: /^\/api\/aliases\/([^/]+)\/(claim|renew|buy)$/, access: 'aliases:purchase', handler: handleGlobalAlias, billable: true },
  { method: 'PUT', path: /^\/api\/aliases\/([^/]+)\/value$/, access: 'aliases:write', handler: handleGlobalAlias },
  { method: 'PATCH', path: /^\/api\/aliases\/([^/]+)$/, access: 'aliases:write', handler: handleGlobalAlias },
  { method: ['PUT', 'DELETE'], path: /^\/api\/aliases\/([^/]+)\/listing$/, access: 'aliases:sell', handler: handleGlobalAlias },
  { method: 'GET', path: /^\/api\/aliases\/([^/]+)\/offers$/, access: 'aliases:sell', handler: handleGlobalAlias },
  { method: 'POST', path: /^\/api\/aliases\/([^/]+)\/offers$/, access: 'aliases:purchase', handler: handleGlobalAlias, billable: true },
  { method: 'DELETE', path: /^\/api\/aliases\/([^/]+)\/offers\/([^/]+)$/, access: 'aliases:purchase', handler: handleGlobalAlias },
  { method: 'POST', path: /^\/api\/aliases\/([^/]+)\/offers\/([^/]+)\/(accept|decline)$/, access: 'aliases:sell', handler: handleGlobalAlias },
  { method: 'POST', path: /^\/api\/admin\/aliases\/([^/]+)\/(suspend|restore|reclaim|assign)$/, access: 'admin:takedown', handler: handleGlobalAlias },
  { method: 'GET', path: /^\/api\/aliases\/([^/]+)\/resolve$/, access: PUBLIC, handler: handleResolveAlias },
  { method: 'GET', path: '/api/user/aliases', access: 'aliases:read', handler: handleUserAliases },
  { method: 'POST', path: '/api/user/aliases/personal', access: 'aliases:purchase', handler: handleUserAliases, billable: true },
  { method: 'POST', path: /^\/api\/user\/aliases\/personal\/([^/]+)\/renew$/, access: 'aliases:purchase', handler: handleUserAliases, billable: true },
  { method: ['PUT', 'PATCH', 'DELETE'], path: /^\/api\/user\/aliases\/personal\/([^/]+)$/, access: 'aliases:write', handler: handleUserAliases },
  // Names shared between accounts (src/api/shared-aliases.js, docs/shared-aliases.md)
  { method: 'GET', path: /^\/api\/user\/aliases\/personal\/([^/]+)$/, access: 'aliases:read', handler: handleGetSharedAlias },
  { method: 'POST', path: /^\/api\/user\/aliases\/personal\/([^/]+)\/invites$/, access: 'aliases:share', handler: handleInviteToAlias },
  { method: 'DELETE', path: /^\/api\/user\/aliases\/personal\/([^/]+)\/members\/([^/]+)$/, access: 'aliases:share', handler: handleRemoveAliasMember },
  { method: 'POST', path: '/api/user/aliases/joined', access: 'aliases:share', handler: handleJoinAlias },
];
