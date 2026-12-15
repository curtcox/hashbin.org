import { writeFileSync } from 'node:fs';
import { apiRoutes } from '../../src/api-routes.js';

// operationId: method and path, as DBA names its own (the dba-docs/1 manifest ids hashbin:op/<operationId>).
const operationId = (method, path) => `${method.toLowerCase()}_${path.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`;
const paths = {}; const patterns = [];
for (const route of apiRoutes()) {
  if (typeof route.path !== 'string') { patterns.push({ pattern: route.path.source, methods: route.method, access: route.access, handler: route.handler.name }); continue; }
  for (const method of Array.isArray(route.method) ? route.method : [route.method]) {
    const access = route.access;
    (paths[route.path] ||= {})[method.toLowerCase()] = { operationId: operationId(method, route.path), summary: route.handler.name.replace(/^handle/, '').replace(/([a-z])([A-Z])/g, '$1 $2'),
      'x-access': access, ...(route.billable ? { 'x-billable': true } : {}), security: access === 'public' ? [] : [{ AccountCredential: [] }], responses: { 200: { description: 'Success' }, 400: { description: 'Invalid request' }, 401: { description: 'Authentication required' }, 403: { description: 'Scope or policy refused' } } };
  }
}
writeFileSync('frontend/openapi.json', JSON.stringify({ openapi: '3.1.0', info: { title: 'Hashbin API', version: '1.0.0', description: 'Exact string routes are listed in paths. x-route-patterns documents regex routes; see docs/API.md for their parameters. Existing money fields remain cents; the joined summary adds integer micro-dollars.' }, servers: [{ url: 'https://hashbin.org' }], paths, 'x-route-patterns': patterns,
  components: { securitySchemes: { AccountCredential: { type: 'apiKey', in: 'header', name: 'Authorization', description: 'Account API key, scoped OAuth token, Clerk session, or DBA credential with a fresh method/URL-bound DPoP proof. POST /mcp also takes a devicebasedauth.org connector token (Bearer at+jwt; metadata at /.well-known/oauth-protected-resource/mcp). Each route declares its x-access requirement.' } } } }, null, 1) + '\n');
