import { writeFileSync } from 'node:fs';
import { apiRoutes } from '../../src/api-routes.js';
import { operationId, routeTemplates, handlerSummary } from './route-templates.mjs';

const proofSchema = {
  type: 'object', required: ['format', 'hostname', 'account', 'challenge', 'expires_at'],
  properties: {
    format: { const: 'dba-domain-proof/1' },
    hostname: { type: 'string', description: 'Exact hostname of this deployment.' },
    account: { type: 'string' },
    challenge: { type: 'string' },
    expires_at: { type: 'integer', description: 'Unix seconds.' }
  }
};

function describeDomainProof(operation, path, method) {
  const publicRead = path.startsWith('/.well-known/');
  const content = { 'application/json': { schema: proofSchema } };
  operation.summary = publicRead ? 'Read public DBA domain proof' : { GET: 'Inspect DBA domain proof', PUT: 'Publish DBA domain proof', DELETE: 'Remove DBA domain proof' }[method];
  operation.description = 'Uses the exact configured origin. Proofs expire automatically. A publisher credential is required on the management path. Remove a proof using its current ETag.';
  operation.security = publicRead ? [] : [{ DomainProofPublisher: [] }];
  if (!publicRead) operation['x-access'] = 'operator publishing key';
  operation.responses = {
    404: { description: 'Proof missing, expired, or origin unavailable.' },
    ...(!publicRead ? { 401: { description: 'Publishing key missing or invalid.' } } : {})
  };
  delete operation.parameters;
  if (method === 'DELETE') {
    operation.parameters = [{ name: 'If-Match', in: 'header', required: true, schema: { type: 'string' }, description: 'ETag of the proof to remove.' }];
    operation.responses[204] = { description: 'Proof removed or already absent.' };
    operation.responses[412] = { description: 'A different proof is now published.' };
    operation.responses[428] = { description: 'A proof ETag is required.' };
  } else {
    operation.responses[200] = { description: 'The proof document.', headers: { ETag: { schema: { type: 'string' } } }, content };
  }
  if (method === 'PUT') {
    operation.requestBody = { required: true, content };
    operation.responses[400] = { description: 'Invalid, expired or wrong-host proof.' };
  }
}

const paths = {}; const patterns = [];
for (const route of apiRoutes()) {
  if (typeof route.path !== 'string') { patterns.push({ pattern: route.path.source, methods: route.method, access: route.access, handler: route.handler.name, summary: handlerSummary(route.handler), templates: routeTemplates(route.path), ...(route.billable ? { billable: true } : {}) }); continue; }
  for (const method of Array.isArray(route.method) ? route.method : [route.method]) {
    const access = route.access;
    const operation = { operationId: operationId(method, route.path), summary: handlerSummary(route.handler),
      'x-access': access, ...(route.billable ? { 'x-billable': true } : {}), security: access === 'public' ? [] : [{ AccountCredential: [] }], responses: { 200: { description: 'Success' }, 400: { description: 'Invalid request' }, 401: { description: 'Authentication required' }, 403: { description: 'Scope or policy refused' } } };
    if (['/api/dba/domain-proof', '/.well-known/devicebasedauth.json'].includes(route.path)) describeDomainProof(operation, route.path, method);
    (paths[route.path] ||= {})[method.toLowerCase()] = operation;
  }
}
const spec = { openapi: '3.1.0', info: { title: 'Hashbin API', version: '1.0.0', description: 'Exact string routes are listed in paths. x-route-patterns documents regex routes, each with the path templates it matches; see docs/API.md for their parameters. Existing money fields remain cents; the joined summary adds integer micro-dollars.' }, servers: [{ url: 'https://hashbin.org' }], paths, 'x-route-patterns': patterns,
  components: { securitySchemes: { DomainProofPublisher: { type: 'apiKey', in: 'header', name: 'X-DBA-Domain-Proof-Key' }, AccountCredential: { type: 'apiKey', in: 'header', name: 'Authorization', description: 'Account API key, scoped OAuth token, Clerk session, or DBA credential with a fresh method/URL-bound DPoP proof. POST /mcp also takes a devicebasedauth.org connector token (Bearer at+jwt; metadata at /.well-known/oauth-protected-resource/mcp). Each route declares its x-access requirement.' } } } };
// One line per path and per route pattern keeps the file under the data size limit and its diffs readable.
const lines = (items, open, close) => `${open}\n${items.join(',\n')}\n ${close}`;
const text = JSON.stringify({ ...spec, paths: '@PATHS@', 'x-route-patterns': '@PATTERNS@' }, null, 1)
  .replace('"@PATHS@"', () => lines(Object.entries(paths).map(([path, methods]) => `  ${JSON.stringify(path)}: ${JSON.stringify(methods)}`), '{', '}'))
  .replace('"@PATTERNS@"', () => lines(patterns.map(pattern => `  ${JSON.stringify(pattern)}`), '[', ']'));
writeFileSync('frontend/openapi.json', `${text}\n`);
