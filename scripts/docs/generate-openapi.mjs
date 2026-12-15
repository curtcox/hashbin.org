import { writeFileSync } from 'node:fs';
import { apiRoutes } from '../../src/api-routes.js';
import { operationId, routeTemplates, handlerSummary } from './route-templates.mjs';

const paths = {}; const patterns = [];
for (const route of apiRoutes()) {
  if (typeof route.path !== 'string') { patterns.push({ pattern: route.path.source, methods: route.method, access: route.access, handler: route.handler.name, summary: handlerSummary(route.handler), templates: routeTemplates(route.path), ...(route.billable ? { billable: true } : {}) }); continue; }
  for (const method of Array.isArray(route.method) ? route.method : [route.method]) {
    const access = route.access;
    (paths[route.path] ||= {})[method.toLowerCase()] = { operationId: operationId(method, route.path), summary: handlerSummary(route.handler),
      'x-access': access, ...(route.billable ? { 'x-billable': true } : {}), security: access === 'public' ? [] : [{ AccountCredential: [] }], responses: { 200: { description: 'Success' }, 400: { description: 'Invalid request' }, 401: { description: 'Authentication required' }, 403: { description: 'Scope or policy refused' } } };
  }
}
const spec = { openapi: '3.1.0', info: { title: 'Hashbin API', version: '1.0.0', description: 'Exact string routes are listed in paths. x-route-patterns documents regex routes, each with the path templates it matches; see docs/API.md for their parameters. Existing money fields remain cents; the joined summary adds integer micro-dollars.' }, servers: [{ url: 'https://hashbin.org' }], paths, 'x-route-patterns': patterns,
  components: { securitySchemes: { AccountCredential: { type: 'apiKey', in: 'header', name: 'Authorization', description: 'Account API key, scoped OAuth token, Clerk session, or DBA credential with a fresh method/URL-bound DPoP proof. POST /mcp also takes a devicebasedauth.org connector token (Bearer at+jwt; metadata at /.well-known/oauth-protected-resource/mcp). Each route declares its x-access requirement.' } } } };
// One line per path and per route pattern keeps the file under the data size limit and its diffs readable.
const lines = (items, open, close) => `${open}\n${items.join(',\n')}\n ${close}`;
const text = JSON.stringify({ ...spec, paths: '@PATHS@', 'x-route-patterns': '@PATTERNS@' }, null, 1)
  .replace('"@PATHS@"', () => lines(Object.entries(paths).map(([path, methods]) => `  ${JSON.stringify(path)}: ${JSON.stringify(methods)}`), '{', '}'))
  .replace('"@PATTERNS@"', () => lines(patterns.map(pattern => `  ${JSON.stringify(pattern)}`), '[', ']'));
writeFileSync('frontend/openapi.json', `${text}\n`);
