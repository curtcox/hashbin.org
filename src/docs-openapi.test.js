import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { apiRoutes } from './api-routes.js';

describe('generated agent reference (DBA J8)', () => {
  it('covers every route with its declared access (npm run docs:generate)', () => {
    const spec = JSON.parse(readFileSync('frontend/openapi.json', 'utf8'));
    for (const route of apiRoutes()) {
      if (typeof route.path !== 'string') {
        expect(spec['x-route-patterns']).toContainEqual(expect.objectContaining({ pattern: route.path.source, access: route.access }));
      } else for (const method of Array.isArray(route.method) ? route.method : [route.method]) {
        const operation = spec.paths[route.path]?.[method.toLowerCase()];
        if (route.path === '/api/dba/domain-proof') {
          expect(operation).toMatchObject({ 'x-access': 'operator publishing key', security: [{ DomainProofPublisher: [] }] });
        } else {
          expect(operation?.['x-access'], `${method} ${route.path}`).toEqual(route.access);
        }
      }
    }
    expect(JSON.parse(readFileSync('frontend/.well-known/dba-site.json', 'utf8')).mcp_url).toBe('https://hashbin.org/mcp');
  });
});
